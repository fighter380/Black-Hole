use super::vault::vault_file;
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::fs::{self, File};
use std::io::{self, Read, Write};
use std::path::Path;
use walkdir::WalkDir;

const LIMIT: u64 = 8 * 1024 * 1024;

fn sync_path(path: &str) -> bool {
    if path.is_empty() || path.len() > 768 {
        return false;
    }
    let mut parts = path.split('/').peekable();
    while let Some(part) = parts.next() {
        if part.is_empty()
            || part.ends_with(['.', ' '])
            || part
                .chars()
                .any(|c| c.is_control() || "<>:\"\\|?*".contains(c))
            || part.eq_ignore_ascii_case("node_modules")
            || part.eq_ignore_ascii_case("target")
            || part.eq_ignore_ascii_case("venv")
            || part.eq_ignore_ascii_case("__pycache__")
        {
            return false;
        }
        let base = part.split('.').next().unwrap_or("").to_ascii_uppercase();
        if matches!(base.as_str(), "CON" | "PRN" | "AUX" | "NUL")
            || (base.len() == 4
                && (base.starts_with("COM") || base.starts_with("LPT"))
                && base.as_bytes()[3].is_ascii_digit())
        {
            return false;
        }
        if part.starts_with('.') {
            return parts.peek().is_none()
                && (path == ".sbbh-links.json" || part == ".sbbh-schematic.json");
        }
        if parts.peek().is_none() {
            let ext = part
                .rsplit_once('.')
                .map(|(_, ext)| ext.to_ascii_lowercase());
            return matches!(
                ext.as_deref(),
                Some(
                    "md" | "txt"
                        | "py"
                        | "lua"
                        | "sh"
                        | "js"
                        | "ts"
                        | "jsx"
                        | "tsx"
                        | "rs"
                        | "toml"
                        | "json"
                        | "yaml"
                        | "yml"
                        | "html"
                        | "htm"
                        | "css"
                        | "ino"
                        | "c"
                        | "cpp"
                        | "h"
                        | "hpp"
                        | "png"
                        | "jpg"
                        | "jpeg"
                        | "webp"
                        | "gif"
                        | "svg"
                        | "ico"
                        | "bmp"
                        | "avif"
                )
            );
        }
    }
    false
}

fn read(path: &Path) -> Result<Option<Vec<u8>>, String> {
    let metadata = match fs::symlink_metadata(path) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error.to_string()),
    };
    if !metadata.is_file() || metadata.len() > LIMIT {
        return Err("Synchronisation limitée aux fichiers ordinaires de 8 Mio maximum.".into());
    }
    let mut bytes = Vec::with_capacity(metadata.len() as usize);
    File::open(path)
        .and_then(|file| file.take(LIMIT + 1).read_to_end(&mut bytes))
        .map_err(|error| error.to_string())?;
    if bytes.len() as u64 > LIMIT {
        return Err("Le fichier dépasse 8 Mio.".into());
    }
    Ok(Some(bytes))
}

fn hash(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

fn sync_target(root: &str, path: &str) -> Result<std::path::PathBuf, String> {
    if !sync_path(path) {
        return Err("Chemin non pris en charge pour la synchronisation.".into());
    }
    let target = vault_file(root, path)?;
    let mut current = fs::canonicalize(root).map_err(|error| error.to_string())?;
    for segment in path.split('/') {
        current.push(segment);
        if fs::symlink_metadata(&current).is_ok_and(|info| info.is_symlink()) {
            return Err("Les liens symboliques restent locaux.".into());
        }
    }
    Ok(target)
}

#[derive(Serialize)]
pub(crate) struct LocalFile {
    path: String,
    hash: Option<String>,
}

#[tauri::command]
pub(crate) async fn sync_scan(vault_path: String) -> Result<Vec<LocalFile>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let root = fs::canonicalize(vault_path).map_err(|error| error.to_string())?;
        if !root.is_dir() {
            return Err("Le coffre n’est pas accessible.".into());
        }
        let mut files = Vec::new();
        for entry in WalkDir::new(&root)
            .min_depth(1)
            .into_iter()
            .filter_entry(|entry| {
                !entry.file_type().is_dir()
                    || entry.file_name().to_str().is_some_and(|name| {
                        !name.starts_with('.')
                            && !["node_modules", "target", "venv", "__pycache__"]
                                .iter()
                                .any(|excluded| name.eq_ignore_ascii_case(excluded))
                    })
            })
        {
            let entry = entry.map_err(|error| error.to_string())?;
            if entry.file_type().is_dir() {
                continue;
            }
            let relative = entry
                .path()
                .strip_prefix(&root)
                .map_err(|error| error.to_string())?;
            let Some(path) = relative
                .iter()
                .map(|segment| segment.to_str())
                .collect::<Option<Vec<_>>>()
            else {
                continue;
            };
            let path = path.join("/");
            if sync_path(&path) {
                let digest = read(entry.path()).ok().flatten().as_deref().map(hash);
                files.push(LocalFile { path, hash: digest });
            }
        }
        Ok(files)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub(crate) async fn sync_read(
    vault_path: String,
    path: String,
    fingerprint: String,
) -> Result<tauri::ipc::Response, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let target = sync_target(&vault_path, &path)?;
        let bytes = read(&target)?.ok_or("Le fichier a été déplacé.")?;
        if hash(&bytes) != fingerprint {
            return Err("Le fichier a changé. Réessaie au prochain passage.".into());
        }
        Ok(tauri::ipc::Response::new(bytes))
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub(crate) async fn sync_apply(
    vault_path: String,
    path: String,
    previous: Option<String>,
    fingerprint: Option<String>,
    content: Option<String>,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        apply_file(
            &vault_path,
            &path,
            previous.as_deref(),
            fingerprint.as_deref(),
            content.as_deref(),
        )
    })
    .await
    .map_err(|error| error.to_string())?
}

fn apply_file(
    root: &str,
    path: &str,
    previous: Option<&str>,
    fingerprint: Option<&str>,
    content: Option<&str>,
) -> Result<(), String> {
    let target = sync_target(root, path)?;
    let current = read(&target)?.as_deref().map(hash);
    if current.as_deref() == fingerprint {
        return Ok(());
    }
    if current.as_deref() != previous {
        return Err("Une modification locale est intervenue pendant le transfert.".into());
    }
    if fingerprint.is_none() && content.is_none() {
        return fs::remove_file(&target).map_err(|error| error.to_string());
    }
    let encoded = content
        .filter(|data| data.len() as u64 <= LIMIT.div_ceil(3) * 4)
        .ok_or("Le fichier reçu dépasse 8 Mio ou son contenu est absent.")?;
    let bytes = STANDARD
        .decode(encoded)
        .map_err(|error| error.to_string())?;
    if bytes.len() as u64 > LIMIT || Some(hash(&bytes).as_str()) != fingerprint {
        return Err("Le contenu reçu ne correspond pas à la révision attendue.".into());
    }
    let parent = target.parent().ok_or("Dossier parent introuvable.")?;
    fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    let mut temporary =
        tempfile::NamedTempFile::new_in(parent).map_err(|error| error.to_string())?;
    temporary
        .write_all(&bytes)
        .map_err(|error| error.to_string())?;
    temporary
        .as_file()
        .sync_all()
        .map_err(|error| error.to_string())?;
    temporary
        .persist(target)
        .map_err(|error| error.to_string())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn apply_refuses_stale_and_invalid_revisions() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_str().unwrap();
        let one = "Première version".as_bytes();
        let digest = hash(one);
        let encoded = STANDARD.encode(one);
        assert!(apply_file(root, "../note.md", None, Some(&digest), Some(&encoded)).is_err());
        assert!(apply_file(root, ".env", None, Some(&digest), Some(&encoded)).is_err());
        assert!(apply_file(root, "note.md", None, Some("incorrect"), Some(&encoded)).is_err());
        apply_file(root, "note.md", None, Some(&digest), Some(&encoded)).unwrap();
        assert!(apply_file(root, "note.md", None, None, None).is_err());
        assert_eq!(fs::read(dir.path().join("note.md")).unwrap(), one);
        apply_file(root, "note.md", Some(&digest), None, None).unwrap();
        assert!(!dir.path().join("note.md").exists());
    }
}
