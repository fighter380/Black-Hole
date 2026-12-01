use crate::command_without_console;
use serde::{Deserialize, Serialize};
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex};
use std::{env, fs, thread};
use tauri::ipc::{Channel, Response};
use walkdir::WalkDir;

#[derive(Default)]
pub struct AndroidBuild(Arc<Mutex<()>>);

#[derive(Serialize)]
pub struct AndroidProject {
    wrapper: bool,
}

#[derive(Serialize)]
pub struct AndroidDevice {
    serial: String,
    state: String,
    model: String,
}

#[derive(Serialize)]
pub struct AndroidBuildResult {
    application_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ApkMetadata {
    application_id: String,
    variant_name: String,
    elements: Vec<ApkOutput>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ApkOutput {
    output_file: String,
    filters: Vec<serde_json::Value>,
}

fn project_root(project_path: &str) -> Result<PathBuf, String> {
    let path = PathBuf::from(project_path);
    if path.is_absolute()
        && (path.join("settings.gradle.kts").is_file() || path.join("settings.gradle").is_file())
    {
        Ok(path)
    } else {
        Err("Ouvre la racine du projet Android (le dossier qui contient settings.gradle).".into())
    }
}

fn wrapper_jar(root: &Path) -> PathBuf {
    root.join("gradle/wrapper/gradle-wrapper.jar")
}

fn executable(name: &str) -> String {
    if cfg!(windows) {
        format!("{name}.exe")
    } else {
        name.into()
    }
}

fn sdk_path(override_path: Option<&str>) -> Result<Option<PathBuf>, String> {
    let adb = executable("adb");
    let is_sdk =
        |path: &PathBuf| path.is_absolute() && path.join("platform-tools").join(&adb).is_file();
    if let Some(path) = override_path.map(PathBuf::from) {
        return is_sdk(&path)
            .then_some(Some(path))
            .ok_or_else(|| "Le dossier SDK choisi doit contenir platform-tools/adb.".into());
    }
    Ok(["ANDROID_HOME", "ANDROID_SDK_ROOT"]
        .into_iter()
        .filter_map(env::var_os)
        .map(PathBuf::from)
        .chain(env::var_os("LOCALAPPDATA").map(|path| PathBuf::from(path).join("Android/Sdk")))
        .chain(env::var_os("HOME").map(|path| PathBuf::from(path).join("Android/Sdk")))
        .chain([PathBuf::from("/opt/android-sdk")])
        .find(is_sdk))
}

fn adb_command(sdk: Option<&str>, serial: Option<&str>) -> Result<Command, String> {
    let binary = executable("adb");
    let path = sdk_path(sdk)?.map_or_else(
        || PathBuf::from(&binary),
        |root| root.join("platform-tools").join(&binary),
    );
    let mut command = command_without_console(path);
    if let Some(serial) = serial {
        if serial.is_empty() || serial.starts_with('-') || serial.chars().any(char::is_whitespace) {
            return Err("Identifiant d’appareil Android invalide.".into());
        }
        command.args(["-s", serial]);
    }
    Ok(command)
}

fn adb_output(command: &mut Command) -> Result<Vec<u8>, String> {
    let output = command.output().map_err(|error| {
        format!("ADB indisponible. Installe Android SDK Platform-Tools ou indique le chemin du SDK. {error}")
    })?;
    if !output.status.success() {
        let detail = String::from_utf8_lossy(&output.stderr);
        let fallback = String::from_utf8_lossy(&output.stdout);
        return Err(if detail.trim().is_empty() {
            fallback.trim()
        } else {
            detail.trim()
        }
        .to_string());
    }
    Ok(output.stdout)
}

fn android_identifier(value: &str) -> bool {
    value.split('.').all(|segment| {
        !segment.is_empty()
            && segment.as_bytes()[0].is_ascii_alphabetic()
            && segment
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || c == b'_')
    })
}

fn find_apk(module: &Path, variant: &str) -> Result<(String, PathBuf), String> {
    let outputs = module.join("build/outputs/apk");
    for entry in WalkDir::new(&outputs)
        .max_depth(5)
        .into_iter()
        .filter_map(Result::ok)
    {
        if entry.file_name() != "output-metadata.json" || !entry.file_type().is_file() {
            continue;
        }
        let contents = fs::read(entry.path()).map_err(|error| error.to_string())?;
        let metadata: ApkMetadata =
            serde_json::from_slice(&contents).map_err(|error| error.to_string())?;
        if metadata.variant_name != variant {
            continue;
        }
        if !android_identifier(&metadata.application_id) {
            return Err("Identifiant d’application invalide dans les métadonnées Gradle.".into());
        }
        let apk = metadata
            .elements
            .into_iter()
            .find(|element| element.filters.is_empty())
            .ok_or("La variante doit produire un APK universel ou un APK unique.")?;
        let name = Path::new(&apk.output_file);
        if name.file_name() != Some(name.as_os_str())
            || name.extension().is_none_or(|ext| ext != "apk")
        {
            return Err("Nom d’APK invalide dans les métadonnées Gradle.".into());
        }
        let path = entry.path().with_file_name(name);
        if !path.is_file() {
            return Err("APK introuvable après la compilation.".into());
        }
        return Ok((metadata.application_id, path));
    }
    Err(format!(
        "Aucun APK pour « {variant} » dans {}.",
        outputs.display()
    ))
}

fn stream_lines(pipe: impl std::io::Read, output: &Channel<String>) {
    for line in BufReader::new(pipe).split(b'\n').map_while(Result::ok) {
        let _ = output.send(
            String::from_utf8_lossy(&line)
                .trim_end_matches('\r')
                .to_string(),
        );
    }
}

fn java_home(jdk: Option<&str>) -> Option<PathBuf> {
    jdk.map(PathBuf::from)
        .or_else(|| env::var_os("JAVA_HOME").map(PathBuf::from))
        .or_else(|| {
            let bundled = PathBuf::from(if cfg!(windows) {
                r"C:\Program Files\Android\Android Studio\jbr"
            } else {
                "/opt/android-studio/jbr"
            });
            bundled
                .join("bin")
                .join(executable("java"))
                .is_file()
                .then_some(bundled)
        })
}

#[tauri::command]
pub fn android_project(project_path: String) -> Option<AndroidProject> {
    let root = project_root(&project_path).ok()?;
    Some(AndroidProject {
        wrapper: wrapper_jar(&root).is_file(),
    })
}

#[tauri::command]
pub async fn android_devices(sdk: Option<String>) -> Result<Vec<AndroidDevice>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let output = adb_output(adb_command(sdk.as_deref(), None)?.args(["devices", "-l"]))?;
        Ok(String::from_utf8_lossy(&output)
            .lines()
            .filter_map(|line| {
                let mut fields = line.split_whitespace();
                let serial = fields.next()?;
                if serial == "List" || serial.starts_with('*') {
                    return None;
                }
                let state = fields.next()?;
                let model = fields
                    .find_map(|field| field.strip_prefix("model:"))
                    .unwrap_or(serial)
                    .replace('_', " ");
                Some(AndroidDevice {
                    serial: serial.into(),
                    state: state.into(),
                    model,
                })
            })
            .collect())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn android_build(
    project_path: String,
    module: String,
    variant: String,
    serial: Option<String>,
    sdk: Option<String>,
    jdk: Option<String>,
    output: Channel<String>,
    state: tauri::State<'_, AndroidBuild>,
) -> Result<AndroidBuildResult, String> {
    let lock = Arc::clone(&state.0);
    tauri::async_runtime::spawn_blocking(move || {
        let _build = lock
            .try_lock()
            .map_err(|_| "Une compilation Android est déjà en cours.")?;
        let root = project_root(&project_path)?;
        let module = module.trim_start_matches(':');
        let valid_segment = |segment: &str| {
            !segment.is_empty()
                && segment
                    .bytes()
                    .all(|c| c.is_ascii_alphanumeric() || c == b'_' || c == b'-')
        };
        if !module.split(':').all(valid_segment)
            || variant.is_empty()
            || !variant.as_bytes()[0].is_ascii_alphabetic()
            || !variant.bytes().all(|c| c.is_ascii_alphanumeric())
        {
            return Err(
                "Indique un module Gradle (ex. app) et une variante (ex. debug ou standardDebug)."
                    .into(),
            );
        }
        let module_dir = module
            .split(':')
            .fold(root.clone(), |path, part| path.join(part));
        let wrapper = wrapper_jar(&root);
        if !wrapper.is_file() {
            return Err("Gradle Wrapper introuvable (gradle/wrapper/gradle-wrapper.jar).".into());
        }
        // Launch the Wrapper JAR directly so paths and arguments never go through a command shell.
        let java = executable("java");
        let home = java_home(jdk.as_deref());
        let binary = home
            .as_ref()
            .map_or_else(|| PathBuf::from(&java), |home| home.join("bin").join(&java));
        let mut command = command_without_console(binary);
        if let Some(home) = home {
            command.env("JAVA_HOME", home);
        }
        if let Some(path) = sdk_path(sdk.as_deref())? {
            command
                .env("ANDROID_HOME", &path)
                .env("ANDROID_SDK_ROOT", &path);
        }
        let mut task_variant = variant.clone();
        task_variant[..1].make_ascii_uppercase();
        let task = format!(":{module}:assemble{task_variant}");
        let _ = output.send(format!("Gradle · {task}"));
        let mut child = command
            .current_dir(&root)
            .arg("-classpath")
            .arg(&wrapper)
            .arg("org.gradle.wrapper.GradleWrapperMain")
            .args([&task, "--console=plain"])
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|error| {
                format!("Impossible de lancer Gradle. Vérifie le chemin du JDK. {error}")
            })?;
        let stdout = child.stdout.take().unwrap();
        let stderr = child.stderr.take().unwrap();
        let status = thread::scope(|threads| {
            threads.spawn(|| stream_lines(stdout, &output));
            threads.spawn(|| stream_lines(stderr, &output));
            child.wait()
        })
        .map_err(|error| error.to_string())?;
        if !status.success() {
            return Err(format!("Échec de compilation Gradle ({status})."));
        }
        let (application_id, apk) = find_apk(&module_dir, &variant)?;
        if let Some(serial) = serial.as_deref() {
            let mut adb = adb_command(sdk.as_deref(), Some(serial))?;
            let _ = output.send(format!("Installation de {application_id} sur {serial}…"));
            adb_output(adb.arg("install").arg("-r").arg(apk))?;
            let resolved = adb_output(adb_command(sdk.as_deref(), Some(serial))?.args([
                "shell",
                "cmd",
                "package",
                "resolve-activity",
                "--brief",
                "-a",
                "android.intent.action.MAIN",
                "-c",
                "android.intent.category.LAUNCHER",
                "-p",
                &application_id,
            ]))?;
            let resolved = String::from_utf8_lossy(&resolved);
            let component = resolved
                .lines()
                .rev()
                .map(str::trim)
                .find(|line| {
                    line.split_once('/').is_some_and(|(package, name)| {
                        package == application_id
                            && !name.is_empty()
                            && name.bytes().all(|c| {
                                c.is_ascii_alphanumeric() || matches!(c, b'.' | b'_' | b'$')
                            })
                    })
                })
                .ok_or("APK installé, mais aucune activité de lancement n’a été trouvée.")?;
            // ADB joins shell arguments into a command. Quote the validated component for class names containing '$'.
            let component = format!("'{component}'");
            let launch = adb_output(adb_command(sdk.as_deref(), Some(serial))?.args([
                "shell",
                "am",
                "start",
                "-S",
                "-a",
                "android.intent.action.MAIN",
                "-c",
                "android.intent.category.LAUNCHER",
                "-n",
                &component,
            ]))?;
            let details = String::from_utf8_lossy(&launch);
            if details.lines().any(|line| line.starts_with("Error:")) {
                return Err(details.into_owned());
            }
        } else {
            let _ = output.send(format!("APK · {}", apk.display()));
        }
        Ok(AndroidBuildResult { application_id })
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn android_capture(serial: String, sdk: Option<String>) -> Result<Response, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let bytes = adb_output(adb_command(sdk.as_deref(), Some(&serial))?.args([
            "exec-out",
            "screencap",
            "-p",
        ]))?;
        if !bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
            return Err("Capture Android indisponible.".into());
        }
        Ok(Response::new(bytes))
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn android_touch(
    serial: String,
    sdk: Option<String>,
    start: [u32; 2],
    end: Option<[u32; 2]>,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut adb = adb_command(sdk.as_deref(), Some(&serial))?;
        adb.args(["shell", "input"]);
        adb.arg(if end.is_some() { "swipe" } else { "tap" });
        for value in start.into_iter().chain(end.into_iter().flatten()) {
            adb.arg(value.to_string());
        }
        if end.is_some() {
            adb.arg("240");
        }
        adb_output(&mut adb).map(|_| ())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn android_logs(
    serial: String,
    sdk: Option<String>,
    application_id: String,
) -> Result<String, String> {
    if !android_identifier(&application_id) {
        return Err("Identifiant d’application Android invalide.".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let mut adb = adb_command(sdk.as_deref(), Some(&serial))?;
        let output = adb
            .args(["shell", "pidof", &application_id])
            .output()
            .map_err(|error| error.to_string())?;
        let pids = String::from_utf8_lossy(&output.stdout);
        let Some(pid) = pids
            .split_whitespace()
            .next()
            .and_then(|value| value.parse::<u32>().ok())
        else {
            return Ok("Aucun processus actif pour cette application.".into());
        };
        let logs = adb_output(adb_command(sdk.as_deref(), Some(&serial))?.args([
            "logcat",
            "--pid",
            &pid.to_string(),
            "-d",
            "-t",
            "150",
        ]))?;
        Ok(String::from_utf8_lossy(&logs).into_owned())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn selects_the_universal_apk_for_the_requested_variant() {
        let project = tempfile::tempdir().unwrap();
        let module = project.path().join("app");
        let variant = module.join("build/outputs/apk/standard/debug");
        fs::create_dir_all(&variant).unwrap();
        fs::write(variant.join("universal.apk"), b"").unwrap();
        fs::write(variant.join("x86_64.apk"), b"").unwrap();
        fs::write(
            variant.join("output-metadata.json"),
            r#"{
            "applicationId":"app.komikku.dev",
            "variantName":"standardDebug",
            "elements":[
                {"outputFile":"x86_64.apk","filters":[{"filterType":"ABI","value":"x86_64"}]},
                {"outputFile":"universal.apk","filters":[]}
            ]
        }"#,
        )
        .unwrap();
        assert_eq!(
            find_apk(&module, "standardDebug").unwrap(),
            ("app.komikku.dev".into(), variant.join("universal.apk"))
        );
        assert!(find_apk(&module, "debug").is_err());
    }
}
