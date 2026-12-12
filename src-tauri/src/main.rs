#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::ffi::OsStr;
use std::process::Command;
use tauri::Manager;

mod studio;
mod updates;
mod workspace;

use studio::{android, arduino, esp32s3, python, serial, tools};
use workspace::{external_files, oauth, source_control, sync, vault};

fn command_without_console(program: impl AsRef<OsStr>) -> Command {
    let mut command = Command::new(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    command
}

fn main() {
    #[cfg(target_os = "linux")]
    {
        if std::env::var("WEBKIT_DISABLE_DMABUF_RENDERER").is_err() {
            std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");
        }
    }

    let builder = tauri::Builder::default();
    #[cfg(any(windows, target_os = "linux", target_os = "macos"))]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            if let Err(error) = external_files::handle_second_launch(app, args, cwd).await {
                eprintln!("[Black Hole] Ouverture d’une autre instance : {error}");
            }
        });
    }));

    builder
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_dialog::init())
        .manage(python::RunningProcess::default())
        .manage(android::AndroidBuild::default())
        .manage(serial::SerialMonitor::default())
        .manage(esp32s3::Emulator::default())
        .manage(updates::DownloadedUpdate::default())
        .manage(external_files::ExternalFiles::default())
        .manage(oauth::CloudLogin::default())
        .setup(|app| {
            let startup_file = std::env::args_os()
                .nth(1)
                .filter(|arg| !arg.to_string_lossy().starts_with('-'));
            if let Some(path) = startup_file {
                external_files::open_quick_file(app.handle(), path.into())?;
            } else {
                external_files::create_main_window(app.handle())?;
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if matches!(event, tauri::WindowEvent::Destroyed) {
                if window.label() == "main" {
                    window.state::<esp32s3::Emulator>().stop(None);
                }
                window
                    .state::<external_files::ExternalFiles>()
                    .remove_window(window.label());
            }
        })
        .invoke_handler(tauri::generate_handler![
            external_files::choose_external_file,
            external_files::quick_file,
            external_files::open_quick_file_in_ide,
            external_files::take_ide_external_files,
            external_files::save_external_file,
            external_files::read_external_image,
            external_files::forget_external_file,
            vault::choose_vault_folder,
            source_control::git_status,
            source_control::git_apply,
            vault::get_default_vault,
            vault::scan_vault,
            vault::index_vault_search,
            vault::read_file,
            vault::read_editor_page,
            vault::read_web_files,
            vault::save_file,
            vault::create_web_project,
            vault::create_vault_directory,
            vault::delete_file,
            vault::list_graph_links,
            vault::set_graph_link,
            vault::rename_file,
            sync::sync_scan,
            sync::sync_read,
            sync::sync_apply,
            oauth::begin_cloud_login,
            oauth::complete_cloud_login,
            oauth::cancel_cloud_login,
            python::run_python,
            python::check_python_source,
            tools::inspect_tools,
            tools::install_tool,
            tools::install_python_package,
            python::stop_python,
            android::android_project,
            android::android_devices,
            android::android_build,
            android::android_compose_preview,
            android::android_capture,
            android::android_touch,
            android::android_logs,
            arduino::create_arduino_project,
            arduino::compile_arduino,
            arduino::upload_arduino,
            esp32s3::start_esp32,
            esp32s3::send_esp32,
            esp32s3::stop_esp32,
            arduino::read_arduino_schematic,
            arduino::save_arduino_schematic,
            serial::list_serial_ports,
            serial::serial_connect,
            serial::serial_send,
            serial::serial_disconnect,
            updates::app_release_info,
            updates::open_windows_defaults,
            updates::check_app_update,
            updates::download_app_update,
            updates::install_app_update
        ])
        .run(tauri::generate_context!())
        .expect("Erreur au lancement de Second Brain Black Hole");
}
