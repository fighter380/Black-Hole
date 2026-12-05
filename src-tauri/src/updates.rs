use serde::Serialize;
use std::sync::Mutex;
use std::time::Duration;
use tauri::ipc::Channel;
use tauri_plugin_updater::{Update, UpdaterExt};

#[derive(Default)]
pub struct DownloadedUpdate(Mutex<Option<(Update, Vec<u8>)>>);

#[derive(Serialize)]
pub struct InstalledRelease {
    version: String,
    notes: Option<&'static str>,
    development_build: bool,
    windows_defaults_available: bool,
    auto_updates_available: bool,
}

#[derive(Serialize)]
pub struct DownloadProgress {
    received: usize,
    total: Option<u64>,
}

#[derive(Serialize)]
pub struct ReleaseCheck {
    state: &'static str,
    version: Option<String>,
    notes: Option<String>,
}

async fn latest(app: &tauri::AppHandle) -> tauri_plugin_updater::Result<Option<Update>> {
    app.updater_builder()
        .timeout(Duration::from_secs(15))
        .build()?
        .check()
        .await
}

#[tauri::command]
pub fn app_release_info(app: tauri::AppHandle) -> InstalledRelease {
    let notes = include_str!(concat!(env!("OUT_DIR"), "/release-notes.txt")).trim();
    InstalledRelease {
        version: app.package_info().version.to_string(),
        notes: (!notes.is_empty()).then_some(notes),
        development_build: cfg!(debug_assertions),
        windows_defaults_available: cfg!(windows),
        auto_updates_available: cfg!(all(windows, target_arch = "x86_64")),
    }
}

#[tauri::command]
pub fn open_windows_defaults() -> Result<(), String> {
    #[cfg(windows)]
    {
        use std::ffi::c_void;
        use std::ptr::null;

        #[link(name = "shell32")]
        extern "system" {
            fn ShellExecuteW(
                window: *mut c_void,
                operation: *const u16,
                file: *const u16,
                parameters: *const u16,
                directory: *const u16,
                show: i32,
            ) -> isize;
        }

        let uri: Vec<u16> = "ms-settings:defaultapps?registeredAppUser=Black%20Hole"
            .encode_utf16()
            .chain(std::iter::once(0))
            .collect();
        let result = unsafe {
            ShellExecuteW(
                std::ptr::null_mut(),
                null(),
                uri.as_ptr(),
                null(),
                null(),
                1,
            )
        };
        if result > 32 {
            Ok(())
        } else {
            Err("Impossible d’ouvrir les paramètres Windows.".into())
        }
    }
    #[cfg(not(windows))]
    Err("Cette option est disponible sous Windows.".into())
}

#[tauri::command]
pub async fn check_app_update(app: tauri::AppHandle) -> Result<ReleaseCheck, String> {
    let (state, version, notes) = match latest(&app).await {
        Ok(None) => ("current", None, None),
        Ok(Some(update)) => (
            "available",
            Some(update.version.clone()),
            update.body.clone(),
        ),
        Err(tauri_plugin_updater::Error::ReleaseNotFound) => ("unavailable", None, None),
        Err(error) => return Err(error.to_string()),
    };
    Ok(ReleaseCheck {
        state,
        version,
        notes,
    })
}

#[tauri::command]
pub async fn download_app_update(
    app: tauri::AppHandle,
    downloaded: tauri::State<'_, DownloadedUpdate>,
    expected_version: String,
    progress: Channel<DownloadProgress>,
) -> Result<(), String> {
    let mut update = latest(&app)
        .await
        .map_err(|error| error.to_string())?
        .ok_or("Aucune mise à jour disponible.")?;
    if update.version != expected_version {
        return Err("La version disponible a changé. Relance la vérification.".into());
    }
    // Allow a slower installer download than the manifest check.
    update.timeout = Some(Duration::from_secs(300));
    let mut received = 0;
    let bytes = update
        .download(
            |chunk, total| {
                received += chunk;
                let _ = progress.send(DownloadProgress { received, total });
            },
            || {},
        )
        .await
        .map_err(|error| error.to_string())?;
    *downloaded.0.lock().map_err(|error| error.to_string())? = Some((update, bytes));
    Ok(())
}

#[tauri::command]
pub async fn install_app_update(
    downloaded: tauri::State<'_, DownloadedUpdate>,
    expected_version: String,
) -> Result<(), String> {
    let (update, bytes) = downloaded
        .0
        .lock()
        .map_err(|error| error.to_string())?
        .take()
        .filter(|(update, _)| update.version == expected_version)
        .ok_or("Télécharge de nouveau la mise à jour.")?;
    update.install(bytes).map_err(|error| error.to_string())
}
