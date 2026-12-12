//! ESP32-S3 emulation. Only the emulated UART is exposed to the editor.
mod tools;
pub(super) use tools::{install, version};

use super::{arduino, serial::SerialEvent};
use crate::command_without_console;
use std::io::{Read, Write};
use std::path::Path;
use std::process::{Child, Stdio};
use std::sync::mpsc::{self, SyncSender};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;
use tauri::ipc::Channel;

#[derive(Default, Clone)]
pub struct Emulator(Arc<Mutex<Option<Session>>>);

struct Session {
    id: String,
    child: Child,
    input: SyncSender<String>,
    _flash: tempfile::TempDir,
}

impl Drop for Session {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

fn copy_flash(source: &Path) -> Result<tempfile::TempDir, String> {
    let mut image = std::fs::File::open(source).map_err(|e| {
        format!(
            "Image .ino.merged.bin introuvable. Vérifie le cœur ESP32 d’Espressif dans Outils. {e}"
        )
    })?;
    let size = image.metadata().map_err(|e| e.to_string())?.len();
    if ![2, 4, 8, 16].iter().any(|mb| size == mb * 1024 * 1024u64) {
        return Err("QEMU attend une image de mémoire flash de 2, 4, 8 ou 16 Mio.".into());
    }
    // QEMU may write to the flash. Never modify the compiled upload artifacts.
    let tmp = tempfile::tempdir().map_err(|e| e.to_string())?;
    let mut flash =
        std::fs::File::create(tmp.path().join("flash.bin")).map_err(|e| e.to_string())?;
    std::io::copy(&mut image, &mut flash).map_err(|e| e.to_string())?;
    Ok(tmp)
}

impl Emulator {
    pub fn stop(&self, id: Option<&str>) {
        let mut active = self.0.lock().unwrap_or_else(|e| e.into_inner());
        if active
            .as_ref()
            .is_some_and(|s| id.is_none() || Some(s.id.as_str()) == id)
        {
            active.take();
        }
    }

    fn send(&self, id: &str, text: String) -> Result<(), String> {
        if text.len() > 4096 {
            return Err("Message série trop long.".into());
        }
        let active = self.0.lock().map_err(|e| e.to_string())?;
        let session = active
            .as_ref()
            .filter(|s| s.id == id)
            .ok_or("Émulation arrêtée.")?;
        session
            .input
            .try_send(text)
            .map_err(|_| "Port virtuel occupé ou fermé.".into())
    }

    fn start(
        &self,
        source: &Path,
        output: impl Fn(SerialEvent) -> bool + Send + 'static,
    ) -> Result<String, String> {
        let flash = copy_flash(source)?;
        let mut active = self.0.lock().map_err(|e| e.to_string())?;
        if active.is_some() {
            return Err("Une carte ESP32-S3 est déjà en cours d’émulation.".into());
        }
        let qemu =
            tools::executable().ok_or("Installe QEMU d’Espressif dans Outils et installations.")?;
        let mut child = command_without_console(qemu)
            .current_dir(flash.path())
            .args([
                "-machine",
                "esp32s3",
                "-display",
                "none",
                "-monitor",
                "none",
                "-serial",
                "stdio",
                "-nic",
                "none",
                "-drive",
                "file=flash.bin,if=mtd,format=raw",
            ])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| format!("Démarrage de QEMU impossible — {e}"))?;
        let mut stdin = child.stdin.take().unwrap();
        let mut stdout = child.stdout.take().unwrap();
        let stderr = child.stderr.take().unwrap();
        let (input, queue) = mpsc::sync_channel::<String>(16);
        let id = uuid::Uuid::new_v4().to_string();
        *active = Some(Session {
            id: id.clone(),
            child,
            input,
            _flash: flash,
        });
        let emulator = self.clone();
        let token = id.clone();
        thread::spawn(move || {
            for text in queue {
                if stdin.write_all(text.as_bytes()).is_err() {
                    break;
                }
            }
        });
        thread::spawn(move || {
            // Keep diagnostics separate from the UART drawing commands.
            let errors = thread::spawn(move || {
                let mut pipe = std::io::BufReader::new(stderr);
                let mut text = Vec::new();
                let _ = pipe.by_ref().take(16384).read_to_end(&mut text);
                let _ = std::io::copy(&mut pipe, &mut std::io::sink());
                String::from_utf8_lossy(&text).trim().to_owned()
            });
            let mut buf = [0; 8192];
            while let Ok(n) = stdout.read(&mut buf) {
                if n == 0
                    || !output(SerialEvent::Data {
                        bytes: buf[..n].to_vec(),
                    })
                {
                    break;
                }
                // QEMU can flush single bytes. Batch bursts and limit IPC traffic.
                thread::sleep(Duration::from_millis(10));
            }
            let stopped = {
                let mut session = emulator.0.lock().unwrap_or_else(|e| e.into_inner());
                if session.as_ref().is_some_and(|s| s.id == token) {
                    session.take();
                    false
                } else {
                    true
                }
            };
            let details = errors.join().unwrap_or_default();
            let error = (!stopped).then(|| format!("QEMU s’est arrêté. {details}"));
            output(SerialEvent::Closed { error });
        });
        Ok(id)
    }
}

#[tauri::command]
pub async fn start_esp32(
    vault_path: String,
    sketch_path: String,
    output: Channel<SerialEvent>,
    state: tauri::State<'_, Emulator>,
) -> Result<String, String> {
    let emulator = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let source = arduino::esp_image(&vault_path, &sketch_path)?;
        emulator.start(&source, move |event| output.send(event).is_ok())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn send_esp32(
    id: String,
    text: String,
    state: tauri::State<'_, Emulator>,
) -> Result<(), String> {
    state.send(&id, text)
}

#[tauri::command]
pub fn stop_esp32(id: String, state: tauri::State<'_, Emulator>) {
    state.stop(Some(&id));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn emulator_uses_a_private_flash_copy() {
        let tmp = tempfile::tempdir().unwrap();
        let source = tmp.path().join("test.bin");
        let file = std::fs::File::create(&source).unwrap();
        assert!(copy_flash(&source).is_err());
        file.set_len(4 * 1024 * 1024).unwrap();
        let flash = copy_flash(&source).unwrap();
        std::fs::write(flash.path().join("flash.bin"), b"modified").unwrap();
        assert_eq!(file.metadata().unwrap().len(), 4 * 1024 * 1024);
    }

    #[test]
    #[ignore = "Requires Arduino CLI, esp32:esp32 and Espressif QEMU"]
    fn robot_runs_and_reacts_in_qemu() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().to_str().unwrap();
        let board = Some(arduino::Board::Esp32s3);
        let sketch = "ESP32-S3/Robot";
        arduino::create_arduino_project(root.into(), "Robot".into(), board).unwrap();
        let result = tauri::async_runtime::block_on(arduino::compile_arduino(
            root.into(),
            sketch.into(),
            None,
            None,
            board,
        ))
        .unwrap();
        let report = serde_json::to_value(result).unwrap();
        assert_eq!(report["exit_code"], 0, "{report}");
        let source = arduino::esp_image(root, sketch).unwrap();
        let emulator = Emulator::default();
        let (sender, receiver) = mpsc::channel();
        let id = emulator
            .start(&source, move |event| sender.send(event).is_ok())
            .unwrap();
        let deadline = std::time::Instant::now() + Duration::from_secs(15);
        let mut serial = String::new();
        let mut touched = false;
        while std::time::Instant::now() < deadline {
            let Ok(SerialEvent::Data { bytes }) = receiver.recv_timeout(Duration::from_secs(5))
            else {
                break;
            };
            serial.push_str(&String::from_utf8_lossy(&bytes));
            if !touched && serial.contains("@BH SHOW") {
                assert!(emulator.send("stale", "salut\n".into()).is_err());
                emulator.stop(Some("stale"));
                emulator.send(&id, "TOUCH 20 25\nsalut\n".into()).unwrap();
                touched = true;
            }
            if serial.contains("Salut !") {
                break;
            }
        }
        emulator.stop(Some(&id));
        assert!(emulator.send(&id, "salut\n".into()).is_err());
        assert!(
            serial.contains("Contact (20, 25)")
                && serial.contains("@BH RECT 132 101")
                && serial.contains("Salut !"),
            "{serial}"
        );
    }
}
