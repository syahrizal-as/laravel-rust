use std::collections::HashMap;
use std::process::Stdio;
use std::time::{Duration, Instant};

use laravel::model::create;
use laravel::time::Timestamp;
use serde::{Deserialize, Serialize};
use tokio::io::AsyncWriteExt;
use tokio::net::TcpStream;
use tokio::process::Command;

use crate::models::{OpsExecution, Server};
use crate::probes::ssh::{resolve_secret_key_path, resolve_ssh_target};
use crate::sanitization::sanitize_probe_text;

const OPS_HELPER_TIMEOUT_SECS: u64 = 125;
const OPS_CONNECT_TIMEOUT_SECS: u64 = 8;
const MAX_OUTPUT_BYTES: usize = 8192;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OpsAppInfo {
    pub id: String,
    pub path: String,
    #[serde(default = "default_branch")]
    pub branch: String,
    #[serde(default)]
    pub ops: Vec<String>,
}

fn default_branch() -> String {
    "main".to_owned()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OpsListResponse {
    pub ok: bool,
    #[serde(default)]
    pub apps: Vec<OpsAppInfo>,
    #[serde(default)]
    pub ops: Vec<String>,
    #[serde(default)]
    pub read_only_ops: Vec<String>,
    #[serde(default)]
    pub op_timeouts: HashMap<String, u64>,
    #[serde(default)]
    pub error: Option<String>,
}

pub fn resolve_op_timeout_secs(op_timeouts: &HashMap<String, u64>, op: &str) -> u64 {
    op_timeouts
        .get(op)
        .copied()
        .unwrap_or(120)
        .saturating_add(15)
        .max(OPS_HELPER_TIMEOUT_SECS)
}

pub fn is_write_op(read_only_ops: &[String], op: &str) -> bool {
    if read_only_ops.is_empty() {
        !matches!(op, "status" | "log")
    } else {
        !read_only_ops.iter().any(|r| r == op)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OpsRunResponse {
    pub ok: bool,
    #[serde(default)]
    pub exit_code: Option<i32>,
    #[serde(default)]
    pub stdout: String,
    #[serde(default)]
    pub stderr: String,
    #[serde(default)]
    pub error: Option<String>,
}

pub fn validate_ops_identifier(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty()
        || trimmed.len() > 64
        || !trimmed
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
    {
        return Err("Identifier ops hanya boleh berisi huruf, angka, '-' atau '_' (1–64 karakter).".to_owned());
    }
    Ok(trimmed.to_owned())
}

fn redact_token_prefix(input: &str, prefix: &str, replacement: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut rest = input;
    while let Some(idx) = rest.find(prefix) {
        out.push_str(&rest[..idx]);
        out.push_str(replacement);
        let after = &rest[idx + prefix.len()..];
        let consumed = after
            .bytes()
            .take_while(|b| b.is_ascii_alphanumeric() || *b == b'_')
            .count();
        rest = &after[consumed..];
    }
    out.push_str(rest);
    out
}

fn redact_key_value(input: &str, key: &str) -> String {
    let lower = input.to_ascii_lowercase();
    let needle = format!("{key}=");
    let mut out = String::with_capacity(input.len());
    let mut pos = 0;
    while let Some(rel) = lower[pos..].find(&needle) {
        let idx = pos + rel;
        out.push_str(&input[pos..idx + needle.len()]);
        out.push_str("[REDACTED]");
        let after_start = idx + needle.len();
        let consumed = input[after_start..]
            .bytes()
            .take_while(|b| !b.is_ascii_whitespace() && *b != b'&' && *b != b'"' && *b != b'\'')
            .count();
        pos = after_start + consumed;
    }
    out.push_str(&input[pos..]);
    out
}

pub fn sanitize_ops_output(raw: &str) -> String {
    let mut text = raw.to_owned();
    for prefix in ["ghp_", "github_pat_", "gho_", "ghu_", "ghs_", "ghr_"] {
        text = redact_token_prefix(&text, prefix, "[REDACTED_TOKEN]");
    }
    text = redact_token_prefix(&text, "Bearer ", "Bearer [REDACTED]");
    for key in ["password", "token", "secret"] {
        text = redact_key_value(&text, key);
    }

    if text.len() <= MAX_OUTPUT_BYTES {
        return text;
    }
    let mut cut = MAX_OUTPUT_BYTES;
    while cut > 0 && !text.is_char_boundary(cut) {
        cut -= 1;
    }
    format!("{}\n...truncated", &text[..cut])
}

pub async fn run_sentinel_ops_raw(server: &Server, gateway_cmd: &str) -> Result<String, String> {
    run_sentinel_ops_raw_with_timeout(server, gateway_cmd, OPS_HELPER_TIMEOUT_SECS).await
}

/// Sends `input` over stdin, so secrets never show up in a process list.
pub async fn run_sentinel_ops_raw_with_input(
    server: &Server,
    gateway_cmd: &str,
    input: &str,
) -> Result<String, String> {
    run_gateway_command(server, gateway_cmd, OPS_HELPER_TIMEOUT_SECS, input).await
}

pub async fn run_sentinel_ops_raw_with_timeout(
    server: &Server,
    gateway_cmd: &str,
    timeout_secs: u64,
) -> Result<String, String> {
    run_gateway_command(server, gateway_cmd, timeout_secs, "").await
}

async fn execute_ssh_command(
    server: &Server,
    remote_cmd: &str,
    timeout_secs: u64,
    input: &str,
) -> Result<(Option<i32>, String, String), String> {
    let key_path = resolve_secret_key_path(server.secret_reference.as_deref()).map_err(|outcome| {
        outcome
            .evidence
            .get("message")
            .and_then(|v| v.as_str())
            .unwrap_or("SSH secret_reference tidak valid atau tidak ditemukan.")
            .to_owned()
    })?;

    let (ssh_port, ssh_user) = resolve_ssh_target(server).await;
    let connect_timeout = Duration::from_secs(OPS_CONNECT_TIMEOUT_SECS);
    let effective_timeout = timeout_secs.max(OPS_HELPER_TIMEOUT_SECS);
    let exec_timeout = Duration::from_secs(effective_timeout);
    let addr = format!("{}:{ssh_port}", server.hostname);

    match tokio::time::timeout(connect_timeout, TcpStream::connect(&addr)).await {
        Ok(Ok(_)) => {}
        Ok(Err(err)) => return Err(format!("SSH target tidak dapat dijangkau ({addr}): {err}")),
        Err(_) => {
            return Err(format!("Koneksi TCP ke {addr} timeout ({OPS_CONNECT_TIMEOUT_SECS}s)."));
        }
    }

    let mut cmd = Command::new("ssh");
    cmd.arg("-o")
        .arg("BatchMode=yes")
        .arg("-o")
        .arg("StrictHostKeyChecking=yes")
        .arg("-o")
        .arg(format!("ConnectTimeout={OPS_CONNECT_TIMEOUT_SECS}"))
        .arg("-p")
        .arg(ssh_port.to_string())
        .arg("-i")
        .arg(&key_path)
        .arg(format!("{ssh_user}@{}", server.hostname))
        .arg(remote_cmd)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);

    let run = async {
        let mut child = cmd.spawn()?;
        if let Some(mut stdin) = child.stdin.take() {
            let _ = stdin.write_all(input.as_bytes()).await;
        }
        child.wait_with_output().await
    };
    let output = match tokio::time::timeout(exec_timeout, run).await {
        Ok(Ok(out)) => out,
        Ok(Err(err)) => return Err(format!("Gagal menjalankan proses SSH: {err}")),
        Err(_) => {
            return Err(format!("Eksekusi SSH timeout ({effective_timeout}s)."));
        }
    };

    let stdout = String::from_utf8_lossy(&output.stdout).trim_end().to_owned();
    let stderr = String::from_utf8_lossy(&output.stderr).trim_end().to_owned();

    if stdout.contains("Command not permitted by sentinel-gateway")
        || stderr.contains("Command not permitted by sentinel-gateway")
    {
        return Err("Host belum mendukung perintah ini (sentinel-gateway di host perlu diperbarui).".to_owned());
    }

    Ok((output.status.code(), stdout, stderr))
}

pub async fn run_readonly_shell(server: &Server, remote_cmd: &str) -> Result<String, String> {
    let (code, stdout, stderr) = execute_ssh_command(server, remote_cmd, 15, "").await?;
    if code == Some(0) {
        return Ok(stdout);
    }
    let combined = if !stderr.is_empty() { &stderr } else { &stdout };
    Err(format!(
        "Exit {:?}: {}",
        code,
        sanitize_probe_text(combined, 1024, 15)
    ))
}

async fn run_gateway_command(
    server: &Server,
    gateway_cmd: &str,
    timeout_secs: u64,
    input: &str,
) -> Result<String, String> {
    let (code, stdout_raw, stderr_raw) = execute_ssh_command(server, gateway_cmd, timeout_secs, input).await?;
    let stdout = stdout_raw.trim().to_owned();
    let stderr = stderr_raw.trim().to_owned();

    if !stdout.is_empty() && stdout.starts_with('{') {
        return Ok(stdout);
    }

    if code != Some(0) {
        let combined = if !stderr.is_empty() { &stderr } else { &stdout };
        return Err(format!(
            "SSH ops helper exit {:?}: {}",
            code,
            sanitize_probe_text(combined, 512, 5)
        ));
    }

    Err(format!(
        "Output sentinel-ops bukan JSON valid: {}",
        sanitize_probe_text(&stdout, 512, 5)
    ))
}

pub async fn list_ops(server: &Server) -> Result<OpsListResponse, String> {
    let raw = run_sentinel_ops_raw(server, "ops list").await?;
    let parsed: OpsListResponse = serde_json::from_str(&raw).map_err(|err| {
        format!(
            "Gagal parse JSON ops list: {err} ({})",
            sanitize_probe_text(&raw, 256, 3)
        )
    })?;
    if !parsed.ok {
        return Err(parsed
            .error
            .unwrap_or_else(|| "ops list mengembalikan ok=false.".to_owned()));
    }
    Ok(parsed)
}

#[allow(dead_code)]
pub async fn execute_ops_and_record(
    server: &Server,
    user_id: Option<i64>,
    app_id: &str,
    app_path: &str,
    op: &str,
    requested_at: Timestamp,
) -> laravel::Result<OpsExecution> {
    execute_ops_and_record_with_timeout(
        server,
        user_id,
        app_id,
        app_path,
        op,
        requested_at,
        OPS_HELPER_TIMEOUT_SECS,
    )
    .await
}

pub async fn execute_ops_and_record_with_timeout(
    server: &Server,
    user_id: Option<i64>,
    app_id: &str,
    app_path: &str,
    op: &str,
    requested_at: Timestamp,
    timeout_secs: u64,
) -> laravel::Result<OpsExecution> {
    let valid_app = validate_ops_identifier(app_id).map_err(laravel::Error::msg)?;
    let valid_op = validate_ops_identifier(op).map_err(laravel::Error::msg)?;
    let cmd = format!("ops run {valid_app} {valid_op}");

    let started = Instant::now();
    let raw_res = run_sentinel_ops_raw_with_timeout(server, &cmd, timeout_secs).await;
    let duration_ms = started.elapsed().as_millis().min(i32::MAX as u128) as i32;

    let (status, exit_code, stdout_tail, stderr_tail) = match raw_res {
        Ok(raw_json) => match serde_json::from_str::<OpsRunResponse>(&raw_json) {
            Ok(parsed) => {
                let st = if parsed.ok && parsed.exit_code.unwrap_or(1) == 0 {
                    "ok"
                } else {
                    "failed"
                };
                let out = sanitize_ops_output(&parsed.stdout);
                let mut err_text = parsed.stderr;
                if let Some(e) = parsed.error
                    && !e.is_empty()
                {
                    if !err_text.is_empty() {
                        err_text.push('\n');
                    }
                    err_text.push_str(&e);
                }
                let err = sanitize_ops_output(&err_text);
                (
                    st,
                    parsed.exit_code,
                    (!out.is_empty()).then_some(out),
                    (!err.is_empty()).then_some(err),
                )
            }
            Err(err) => (
                "failed",
                None,
                None,
                Some(sanitize_ops_output(&format!("Invalid JSON from sentinel-ops: {err}"))),
            ),
        },
        Err(err) => ("failed", None, None, Some(sanitize_ops_output(&err))),
    };

    let executed_at: Timestamp = laravel::now().into();
    create!(OpsExecution {
        server_id: server.id,
        user_id,
        app_id: valid_app,
        app_path: app_path.to_owned(),
        op: valid_op,
        status: status.to_owned(),
        exit_code,
        stdout_tail,
        stderr_tail,
        duration_ms: Some(duration_ms),
        requested_at,
        executed_at: Some(executed_at),
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_ops_identifiers_strictly() {
        assert!(validate_ops_identifier("syahrizaldev-jagaserver").is_ok());
        assert!(validate_ops_identifier("pull_ff").is_ok());
        assert!(validate_ops_identifier("").is_err());
        assert!(validate_ops_identifier("x; rm -rf /").is_err());
        assert!(validate_ops_identifier("../etc").is_err());
        assert!(validate_ops_identifier("pull extra").is_err());
    }

    #[test]
    fn redacts_tokens_and_truncates_output() {
        let raw = "Cloning ghp_1234567890abcdef and github_pat_abcXYZ123 password=mysecret Bearer abc.def.ghi";
        let clean = sanitize_ops_output(raw);
        assert!(!clean.contains("ghp_1234567890abcdef"));
        assert!(!clean.contains("github_pat_abcXYZ123"));
        assert!(!clean.contains("mysecret"));
        assert!(!clean.contains("abc.def.ghi"));
        assert!(clean.contains("[REDACTED_TOKEN]"));
        assert!(clean.contains("password=[REDACTED]"));
        assert!(clean.contains("Bearer [REDACTED]"));

        let long = "a".repeat(MAX_OUTPUT_BYTES + 200);
        let capped = sanitize_ops_output(&long);
        assert!(capped.ends_with("\n...truncated"));
        assert!(capped.len() <= MAX_OUTPUT_BYTES + 20);
    }

    #[test]
    fn resolves_per_op_timeout_and_write_ops() {
        let mut timeouts = HashMap::new();
        timeouts.insert("deploy".to_owned(), 600);
        assert_eq!(resolve_op_timeout_secs(&timeouts, "deploy"), 615);
        assert_eq!(resolve_op_timeout_secs(&timeouts, "status"), 135);

        let ro = vec!["status".to_owned(), "log".to_owned()];
        assert!(!is_write_op(&ro, "status"));
        assert!(!is_write_op(&ro, "log"));
        assert!(is_write_op(&ro, "pull"));
        assert!(is_write_op(&ro, "deploy"));
        assert!(is_write_op(&[], "deploy"));
        assert!(!is_write_op(&[], "status"));
    }
}
