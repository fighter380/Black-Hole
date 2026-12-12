use crate::command_without_console;
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use std::process::Stdio;

// Espressif ESP-IDF tools/tools.json, qemu-xtensa esp_develop_9.2.2_20260417.
const FOLDER: &str = "qemu-xtensa-9.2.2-20260417";
const BASE: &str = "https://github.com/espressif/qemu/releases/download/esp-develop-9.2.2-20260417/qemu-xtensa-softmmu-esp_develop_9.2.2_20260417";

fn distribution() -> Result<(&'static str, &'static str), String> {
    match (std::env::consts::OS, std::env::consts::ARCH) {
        ("windows", "x86_64") => Ok((
            "x86_64-w64-mingw32",
            "3c483d77f5350a568df1faf4d8dbc82c95d6bc2b826d0d4be910485e0a68ca2a",
        )),
        ("linux", "x86_64") => Ok((
            "x86_64-linux-gnu",
            "0eecb2a34a5586c0e59110f77b9343b7b336e82fdb0e1a30e1dc1bab8a547e35",
        )),
        _ => Err("Installe qemu-xtensa avec ESP-IDF et ajoute son dossier bin au PATH.".into()),
    }
}

fn tools_dir() -> Option<PathBuf> {
    dirs::data_local_dir().map(|root| root.join("com.sbbh.codelab/tools"))
}

fn binary() -> &'static str {
    if cfg!(windows) {
        "qemu-system-xtensa.exe"
    } else {
        "qemu-system-xtensa"
    }
}

fn probe(path: &Path) -> bool {
    path.is_file()
        && command_without_console(path)
            .args(["-machine", "help"])
            .stdin(Stdio::null())
            .output()
            .is_ok_and(|out| {
                out.status.success()
                    && String::from_utf8_lossy(&out.stdout)
                        .lines()
                        .any(|line| line.split_whitespace().next() == Some("esp32s3"))
            })
}

pub(super) fn executable() -> Option<PathBuf> {
    let local = tools_dir().map(|root| root.join(FOLDER).join("bin").join(binary()));
    let paths = std::env::var_os("PATH").unwrap_or_default();
    local
        .into_iter()
        .chain(
            std::env::split_paths(&paths)
                .filter(|dir| dir.is_absolute())
                .map(|dir| dir.join(binary())),
        )
        .find(|path| probe(path))
}

pub(in crate::studio) fn version() -> Option<String> {
    let output = command_without_console(executable()?)
        .arg("--version")
        .output()
        .ok()?;
    String::from_utf8_lossy(&output.stdout)
        .lines()
        .next()
        .map(str::to_owned)
}

pub(in crate::studio) fn install() -> Result<String, String> {
    let (platform, expected) = distribution()?;
    let root = tools_dir().ok_or("Dossier d’installation de Black Hole introuvable.")?;
    std::fs::create_dir_all(&root).map_err(|e| e.to_string())?;
    let stage = tempfile::tempdir_in(&root).map_err(|e| e.to_string())?;
    let archive = stage.path().join("qemu.tar.xz");
    let url = format!("{BASE}-{platform}.tar.xz");
    let download = command_without_console("curl")
        .args([
            "-q",
            "-fsSL",
            "--proto",
            "=https",
            "--max-time",
            "300",
            "--retry",
            "1",
            "--output",
        ])
        .arg(&archive)
        .arg(url)
        .stdin(Stdio::null())
        .output()
        .map_err(|e| format!("Téléchargement de QEMU impossible avec curl — {e}"))?;
    if !download.status.success() {
        return Err(String::from_utf8_lossy(&download.stderr).into_owned());
    }
    let mut sha = Sha256::new();
    let mut file = std::fs::File::open(&archive).map_err(|e| e.to_string())?;
    std::io::copy(&mut file, &mut sha).map_err(|e| e.to_string())?;
    if format!("{:x}", sha.finalize()) != expected {
        return Err("L’empreinte SHA-256 de QEMU diffère de celle publiée par Espressif.".into());
    }
    let unpack = command_without_console("tar")
        .arg("-xf")
        .arg(&archive)
        .arg("-C")
        .arg(stage.path())
        .output()
        .map_err(|e| format!("Extraction de QEMU impossible avec tar — {e}"))?;
    if !unpack.status.success() {
        return Err(String::from_utf8_lossy(&unpack.stderr).into_owned());
    }
    let directory = stage.path().join("qemu");
    if !probe(&directory.join("bin").join(binary())) {
        return Err(
            "Impossible de lancer QEMU pour l’ESP32-S3. Vérifie les dépendances d’Espressif."
                .into(),
        );
    }
    std::fs::rename(directory, root.join(FOLDER)).map_err(|e| e.to_string())?;
    Ok("QEMU est prêt pour l’ESP32-S3.".into())
}
