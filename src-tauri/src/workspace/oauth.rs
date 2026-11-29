use std::io::{self, BufRead, BufReader, Read, Write};
use std::net::{Ipv4Addr, Shutdown, TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::Url;
use uuid::Uuid;

#[derive(Default)]
pub(crate) struct CloudLogin(Mutex<Option<Pending>>);

struct Pending {
    callback: Url,
    project: Url,
    listener: Option<TcpListener>,
    cancelled: Arc<AtomicBool>,
}

fn supabase_project(value: &str) -> Result<Url, String> {
    let url = Url::parse(value).map_err(|_| "URL Supabase invalide.")?;
    let valid_host = url
        .host_str()
        .and_then(|host| host.strip_suffix(".supabase.co"))
        .is_some_and(|reference| {
            !reference.is_empty()
                && reference
                    .bytes()
                    .all(|c| c.is_ascii_alphanumeric() || c == b'-')
        });
    if url.scheme() != "https"
        || !valid_host
        || url.port().is_some()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.path() != "/"
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err("Utilise l’URL HTTPS du projet supabase.co.".into());
    }
    Ok(url)
}

fn authorization_url(value: &str, pending: &Pending) -> Result<Url, String> {
    let url = Url::parse(value).map_err(|_| "Adresse de connexion invalide.")?;
    let exactly_one = |key, value: &str| {
        let mut values = url
            .query_pairs()
            .filter_map(|(name, value)| (name == key).then_some(value));
        values.next().as_deref() == Some(value) && values.next().is_none()
    };
    if url.origin() != pending.project.origin()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.path() != "/auth/v1/authorize"
        || url.fragment().is_some()
        || !exactly_one("provider", "github")
        || !exactly_one("redirect_to", pending.callback.as_str())
        || !exactly_one("code_challenge_method", "s256")
        || !url
            .query_pairs()
            .any(|(key, value)| key == "code_challenge" && !value.is_empty())
    {
        return Err("La demande de connexion GitHub ne correspond pas à cette session.".into());
    }
    Ok(url)
}

impl Pending {
    fn new(project: Url) -> Result<Self, String> {
        let listener =
            TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).map_err(|error| error.to_string())?;
        let port = listener
            .local_addr()
            .map_err(|error| error.to_string())?
            .port();
        listener
            .set_nonblocking(true)
            .map_err(|error| error.to_string())?;
        let callback = Url::parse(&format!(
            "http://127.0.0.1:{port}/auth/callback/{}",
            Uuid::new_v4()
        ))
        .map_err(|error| error.to_string())?;
        Ok(Self {
            callback,
            project,
            listener: Some(listener),
            cancelled: Arc::new(AtomicBool::new(false)),
        })
    }
}

#[tauri::command]
pub(crate) fn begin_cloud_login(
    state: tauri::State<'_, CloudLogin>,
    project_url: String,
) -> Result<String, String> {
    let pending = Pending::new(supabase_project(&project_url)?)?;
    let callback = pending.callback.to_string();
    let mut guard = state.0.lock().map_err(|error| error.to_string())?;
    if let Some(previous) = guard.replace(pending) {
        previous.cancelled.store(true, Ordering::Relaxed);
    }
    Ok(callback)
}

#[tauri::command]
pub(crate) fn cancel_cloud_login(state: tauri::State<'_, CloudLogin>, callback: String) {
    if let Ok(mut guard) = state.0.lock() {
        if guard
            .as_ref()
            .is_some_and(|pending| pending.callback.as_str() == callback)
        {
            if let Some(pending) = guard.take() {
                pending.cancelled.store(true, Ordering::Relaxed);
            }
        }
    }
}

#[tauri::command]
pub(crate) async fn complete_cloud_login(
    state: tauri::State<'_, CloudLogin>,
    callback: String,
    authorization: String,
) -> Result<String, String> {
    let (listener, path, cancelled, authorize) = {
        let mut guard = state.0.lock().map_err(|error| error.to_string())?;
        let pending = guard
            .as_mut()
            .filter(|pending| pending.callback.as_str() == callback)
            .ok_or("Cette connexion a été annulée.")?;
        let authorize = authorization_url(&authorization, pending)?;
        let listener = pending
            .listener
            .take()
            .ok_or("Une connexion est déjà en cours.")?;
        (
            listener,
            pending.callback.path().to_string(),
            pending.cancelled.clone(),
            authorize,
        )
    };
    let result = tauri::async_runtime::spawn_blocking(move || {
        if cancelled.load(Ordering::Relaxed) {
            return Err("Connexion annulée.".into());
        }
        open::that(authorize.as_str())
            .map_err(|error| format!("Impossible d’ouvrir le navigateur. {error}"))?;
        wait_for_callback(listener, &path, &cancelled, Duration::from_secs(300))
    })
    .await
    .map_err(|error| error.to_string())?;
    if let Ok(mut guard) = state.0.lock() {
        if guard
            .as_ref()
            .is_some_and(|pending| pending.callback.as_str() == callback)
        {
            guard.take();
        }
    }
    result
}

fn wait_for_callback(
    listener: TcpListener,
    path: &str,
    cancelled: &AtomicBool,
    timeout: Duration,
) -> Result<String, String> {
    let deadline = Instant::now() + timeout;
    while Instant::now() < deadline {
        if cancelled.load(Ordering::Relaxed) {
            return Err("Connexion annulée.".into());
        }
        match listener.accept() {
            Ok((mut stream, _)) => {
                if let Some(result) = read_callback(&mut stream, path) {
                    return result;
                }
            }
            Err(error) if error.kind() == io::ErrorKind::WouldBlock => {
                std::thread::sleep(Duration::from_millis(60))
            }
            Err(error) => return Err(error.to_string()),
        }
    }
    Err("La connexion a expiré. Ferme l’onglet du navigateur et réessaie.".into())
}

fn read_callback(stream: &mut TcpStream, path: &str) -> Option<Result<String, String>> {
    stream.set_nonblocking(false).ok()?;
    stream.set_read_timeout(Some(Duration::from_secs(1))).ok()?;
    stream
        .set_write_timeout(Some(Duration::from_secs(1)))
        .ok()?;
    let mut line = String::new();
    let mut request = BufReader::new((&mut *stream).take(16_384));
    request.read_line(&mut line).ok()?;
    let mut header = String::new();
    loop {
        header.clear();
        if request.read_line(&mut header).ok()? == 0 {
            return None;
        }
        if matches!(header.as_str(), "\r\n" | "\n") {
            break;
        }
    }
    drop(request);
    let mut fields = line.split_ascii_whitespace();
    let method = fields.next()?;
    let target = fields.next()?;
    if method != "GET" || !target.starts_with('/') || !line.ends_with('\n') {
        respond(stream, "400 Bad Request", "Requête invalide.");
        return None;
    }
    let url = Url::parse(&format!("http://127.0.0.1{target}")).ok()?;
    if url.path() != path {
        respond(
            stream,
            "404 Not Found",
            "Cette adresse ne correspond à aucune connexion.",
        );
        return None;
    }
    if url
        .query_pairs()
        .any(|(key, _)| key == "error" || key == "error_code")
    {
        respond(
            stream,
            "200 OK",
            "GitHub n’a pas autorisé la connexion. Retourne dans Black Hole.",
        );
        return Some(Err("GitHub n’a pas autorisé la connexion. Vérifie le fournisseur GitHub et l’URL de redirection dans Supabase.".into()));
    }
    let code = url.query_pairs().find_map(|(key, value)| {
        (key == "code" && !value.is_empty() && value.len() <= 512).then(|| value.into_owned())
    });
    if let Some(code) = code {
        respond(
            stream,
            "200 OK",
            "Retourne dans Black Hole pour terminer la connexion. Tu peux fermer cet onglet.",
        );
        return Some(Ok(code));
    }
    respond(
        stream,
        "400 Bad Request",
        "Code de connexion absent. Retourne dans Black Hole.",
    );
    Some(Err(
        "Le navigateur n’a pas renvoyé de code de connexion.".into()
    ))
}

fn respond(stream: &mut TcpStream, status: &str, message: &str) {
    let body = format!("<!doctype html><html lang=\"fr\"><meta charset=\"utf-8\"><title>Black Hole</title><h1>Black Hole</h1><p>{message}</p></html>");
    let _ = write!(stream, "HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nCache-Control: no-store\r\nReferrer-Policy: no-referrer\r\nConnection: close\r\n\r\n{body}", body.len());
    let _ = stream.shutdown(Shutdown::Write);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn authorization_is_bound_to_github_project_and_callback() {
        let project = supabase_project("https://example.supabase.co").unwrap();
        assert!(supabase_project("https://example.supabase.co.attacker.test").is_err());
        assert!(supabase_project("https://example.supabase.co:444").is_err());
        let pending = Pending::new(project).unwrap();
        let mut url = pending.project.join("auth/v1/authorize").unwrap();
        url.query_pairs_mut()
            .append_pair("provider", "github")
            .append_pair("redirect_to", pending.callback.as_str())
            .append_pair("code_challenge_method", "s256")
            .append_pair("code_challenge", "challenge");
        assert!(authorization_url(url.as_str(), &pending).is_ok());
        url.query_pairs_mut()
            .append_pair("redirect_to", "https://example.org");
        assert!(authorization_url(url.as_str(), &pending).is_err());
        url.set_host(Some("another.supabase.co")).unwrap();
        assert!(authorization_url(url.as_str(), &pending).is_err());
    }

    #[test]
    fn loopback_only_accepts_the_current_callback() {
        let mut pending =
            Pending::new(supabase_project("https://example.supabase.co").unwrap()).unwrap();
        let listener = pending.listener.take().unwrap();
        let address = listener.local_addr().unwrap();
        let path = pending.callback.path().to_string();
        let expected = path.clone();
        let task = std::thread::spawn(move || {
            wait_for_callback(
                listener,
                &expected,
                &AtomicBool::new(false),
                Duration::from_secs(3),
            )
        });

        let request = |target: &str| {
            let mut stream = TcpStream::connect(address).unwrap();
            stream
                .set_read_timeout(Some(Duration::from_secs(3)))
                .unwrap();
            write!(
                &mut stream,
                "GET {target} HTTP/1.1\r\nHost: {address}\r\n\r\n"
            )
            .unwrap();
            let mut response = String::new();
            stream.read_to_string(&mut response).unwrap();
            response
        };
        assert!(request("/auth/callback/wrong?code=wrong").starts_with("HTTP/1.1 404"));
        let response = request(&format!("{path}?code=temporary-code"));
        assert!(response.starts_with("HTTP/1.1 200"));
        assert!(!response.contains("temporary-code"));
        assert_eq!(task.join().unwrap().unwrap(), "temporary-code");
    }
}
