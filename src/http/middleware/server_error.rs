use std::collections::HashMap;
use std::io::Write;
use std::path::Path;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use laravel::http::{Next, middleware};
use laravel::prelude::*;

use crate::access::detect_client_ip;
use crate::sanitization::sanitize_probe_text;

const DEDUP_WINDOW: Duration = Duration::from_secs(300);

static ERROR_DEDUP: OnceLock<Mutex<HashMap<String, Instant>>> = OnceLock::new();

pub fn append_app_error_log(line: &str) {
    let dir = Path::new("storage/logs");
    if std::fs::create_dir_all(dir).is_err() {
        return;
    }
    let path = dir.join("app-errors.log");
    if let Ok(mut file) = std::fs::OpenOptions::new().create(true).append(true).open(path) {
        let sanitized = sanitize_probe_text(line, 1024, 3);
        let _ = writeln!(file, "{sanitized}");
    }
}

fn should_notify(key: &str) -> bool {
    let map = ERROR_DEDUP.get_or_init(|| Mutex::new(HashMap::new()));
    let Ok(mut guard) = map.lock() else {
        return true;
    };
    let now = Instant::now();
    if let Some(last) = guard.get(key)
        && now.duration_since(*last) < DEDUP_WINDOW
    {
        return false;
    }
    if guard.len() > 1000 {
        guard.retain(|_, ts| now.duration_since(*ts) < DEDUP_WINDOW);
    }
    guard.insert(key.to_owned(), now);
    true
}

#[middleware]
pub async fn notify_server_error(request: Request, next: Next) -> Response {
    let method = request.method().to_string();
    let path = request.path().to_owned();
    let ip = detect_client_ip(&request).ip;

    let response = next.run(request).await;
    let status = response.status().as_u16();

    if status >= 500 && !path.starts_with("/health") && path != "/up" {
        let timestamp = laravel::now().to_string();
        let msg = format!("🚨 JagaServer error {status} — {method} {path} — IP {ip} — {timestamp}");
        append_app_error_log(&msg);
        let dedup_key = format!("{method}:{path}:{status}");
        if should_notify(&dedup_key) {
            laravel::task::spawn(async move {
                if let Err(err) = crate::notifications::send_test_message(&msg).await {
                    tracing::warn!(error = %err, "Failed to send 5xx Telegram notification");
                }
            });
        }
    }

    response
}
