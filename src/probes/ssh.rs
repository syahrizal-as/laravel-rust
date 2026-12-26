use std::path::Path;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::json;
use tokio::net::TcpStream;
use tokio::process::Command;

use crate::models::{CheckDefinition, Server, ServerCheck};
use crate::probes::ProbeOutcome;
use crate::sanitization::{sanitize_evidence_json, sanitize_probe_text};

pub const MAX_COLLECTOR_OUTPUT_BYTES: usize = 256 * 1024;
const ALLOWED_COLLECTOR_COMMAND: &str = "/usr/local/sbin/sentinel-collector snapshot";
pub const DEFAULT_SSH_PORT: u16 = 22;
pub const DEFAULT_SSH_USER: &str = "sentinel_ro";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CollectorSnapshot {
    pub schema_version: String,
    pub hostname: String,
    pub uptime_seconds: u64,
    pub memory: MemorySnapshot,
    pub load_avg: LoadAvgSnapshot,
    #[serde(default)]
    pub disks: Vec<DiskSnapshot>,
    #[serde(default)]
    pub services: Vec<ServiceSnapshot>,
    #[serde(default)]
    pub failed_units: Vec<String>,
    #[serde(default)]
    pub oom_events_recent: u32,
    pub fail2ban: Option<Fail2banSnapshot>,
    pub ssh_auth_summary: Option<SshAuthSnapshot>,
    #[serde(default)]
    pub listeners: Vec<ListenerSnapshot>,
    pub firewall: Option<FirewallSnapshot>,
    #[serde(default)]
    pub domains: Vec<DomainSnapshot>,
    #[serde(default)]
    pub web_domains: Vec<WebDomainSnapshot>,
    #[serde(default)]
    pub top_processes: Vec<ProcessSnapshot>,
    #[serde(default)]
    pub db_processes: Vec<DbProcessSnapshot>,
    #[serde(default, skip_serializing)]
    pub mysql_processlist: Vec<MysqlProcessItem>,
    #[serde(default, skip_serializing)]
    pub failed_sources: Vec<SshAttackerIp>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MemorySnapshot {
    pub total_mb: u64,
    pub available_mb: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LoadAvgSnapshot {
    pub one: f64,
    pub five: f64,
    pub fifteen: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DiskSnapshot {
    pub mount: String,
    pub usage_percent: f64,
    pub inode_percent: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ServiceSnapshot {
    pub name: String,
    pub active: bool,
    pub sub_state: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Fail2banSnapshot {
    pub active: bool,
    pub sshd_jail_active: bool,
    pub currently_banned: u32,
    pub total_banned_since_start: u64,
    #[serde(default)]
    pub banned_ips: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SshAttackerIp {
    pub ip: String,
    pub attempts: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SshAuthSnapshot {
    pub failed_recent: u32,
    #[serde(default)]
    pub failed_sources: Vec<SshAttackerIp>,
    #[serde(default)]
    pub accepted_sources: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ListenerSnapshot {
    pub proto: String,
    pub bind_address: String,
    pub port: u16,
    pub process: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FirewallSnapshot {
    pub active: bool,
    pub default_incoming: String,
    #[serde(default)]
    pub exposed_db_ports: Vec<u16>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DomainSnapshot {
    pub domain: String,
    pub enabled: bool,
    pub source: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LoginPathStat {
    pub path: String,
    #[serde(default)]
    pub total: i32,
    #[serde(default)]
    pub ok: i32,
    #[serde(default)]
    pub failed: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DomainTopError {
    pub message: String,
    #[serde(default)]
    pub count: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DomainTopPath {
    pub path: String,
    #[serde(default)]
    pub count: i32,
    #[serde(default)]
    pub status_4xx: i32,
    #[serde(default)]
    pub status_5xx: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WebDomainSnapshot {
    pub domain: String,
    pub source: String,
    #[serde(default = "default_window_seconds")]
    pub window_seconds: i32,
    #[serde(default)]
    pub requests: i32,
    #[serde(default)]
    pub status_2xx: i32,
    #[serde(default)]
    pub status_3xx: i32,
    #[serde(default)]
    pub status_4xx: i32,
    #[serde(default)]
    pub status_5xx: i32,
    #[serde(default)]
    pub login_paths: Vec<LoginPathStat>,
    #[serde(default)]
    pub top_paths: Vec<DomainTopPath>,
    #[serde(default)]
    pub top_errors: Vec<DomainTopError>,
    #[serde(default)]
    pub parse_errors: i32,
    // Untyped so that one malformed request cannot reject the whole snapshot...
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub recent_requests: Vec<serde_json::Value>,
}

fn default_window_seconds() -> i32 {
    900
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProcessSnapshot {
    pub pid: u32,
    pub user: String,
    pub command: String,
    pub cpu_percent: f64,
    pub mem_percent: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DbProcessSnapshot {
    pub id: u64,
    pub db_type: String,
    pub user: String,
    pub db: Option<String>,
    pub command: String,
    pub time_seconds: u64,
    pub state: Option<String>,
    pub info: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MysqlProcessItem {
    pub id: u64,
    pub user: String,
    pub db: Option<String>,
    pub command: String,
    pub time: u64,
    pub state: Option<String>,
    pub info: Option<String>,
}

fn mask_sql_literals(info: Option<String>) -> Option<String> {
    let raw = info?;
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let mut out = String::with_capacity(trimmed.len());
    let mut in_quote = false;
    let mut prev_escape = false;
    for ch in trimmed.chars() {
        if prev_escape {
            prev_escape = false;
            if !in_quote {
                out.push(ch);
            }
            continue;
        }
        if ch == '\\' {
            prev_escape = true;
            if !in_quote {
                out.push(ch);
            }
            continue;
        }
        if ch == '\'' {
            if !in_quote {
                in_quote = true;
                out.push_str("'***'");
            } else {
                in_quote = false;
            }
            continue;
        }
        if !in_quote {
            out.push(ch);
        }
    }
    Some(out)
}

/// Reads `ssh_port` / `ssh_user` from a check config, falling back to the defaults for missing or invalid values.
pub fn ssh_target_from_config(config: &serde_json::Value) -> (u16, String) {
    let port = config
        .get("ssh_port")
        .and_then(|v| v.as_u64())
        .filter(|&p| (1..=65535).contains(&p))
        .map(|p| p as u16)
        .unwrap_or(DEFAULT_SSH_PORT);
    let user = config
        .get("ssh_user")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(DEFAULT_SSH_USER)
        .to_owned();
    (port, user)
}

pub async fn resolve_ssh_target(server: &Server) -> (u16, String) {
    if let Ok(Some(ssh_def)) = CheckDefinition::query()
        .filter(CheckDefinition::code.eq("ssh_host_snapshot"))
        .first()
        .await
        && let Ok(Some(sc)) = ServerCheck::query()
            .filter(ServerCheck::server_id.eq(server.id) & ServerCheck::check_definition_id.eq(ssh_def.id))
            .first()
            .await
    {
        return ssh_target_from_config(&sc.config);
    }

    if let Ok(checks) = ServerCheck::query()
        .filter(ServerCheck::server_id.eq(server.id))
        .get()
        .await
        && let Some(sc) = checks.iter().find(|sc| {
            sc.config
                .get("ssh_port")
                .and_then(|v| v.as_u64())
                .is_some_and(|p| (1..=65535).contains(&p))
        })
    {
        return ssh_target_from_config(&sc.config);
    }

    (DEFAULT_SSH_PORT, DEFAULT_SSH_USER.to_owned())
}

#[expect(clippy::result_large_err, reason = "built once per probe, so boxing gains nothing")]
pub fn resolve_secret_key_path(secret_reference: Option<&str>) -> Result<String, ProbeOutcome> {
    let Some(reference) = secret_reference.map(str::trim).filter(|s| !s.is_empty()) else {
        return Err(collector_failure(
            "collector_error",
            "SECRET_REFERENCE_MISSING",
            0,
            "No secret_reference configured for SSH collector",
        ));
    };

    let Some(path) = reference.strip_prefix("file://") else {
        return Err(collector_failure(
            "collector_error",
            "SECRET_REFERENCE_INVALID",
            0,
            "secret_reference must use file:// scheme",
        ));
    };

    if !Path::new(path).exists() {
        return Err(collector_failure(
            "collector_error",
            "SECRET_FILE_MISSING",
            0,
            "Referenced SSH key file does not exist on worker",
        ));
    }

    Ok(path.to_owned())
}

pub fn parse_collector_output(raw_stdout: &str, duration_ms: i32) -> ProbeOutcome {
    if raw_stdout.len() > MAX_COLLECTOR_OUTPUT_BYTES {
        return collector_failure(
            "collector_error",
            "COLLECTOR_OUTPUT_OVERSIZED",
            duration_ms,
            "Collector output exceeded maximum allowed byte limit",
        );
    }

    let mut snapshot: CollectorSnapshot = match serde_json::from_str(raw_stdout) {
        Ok(parsed) => parsed,
        Err(err) => {
            return collector_failure(
                "collector_error",
                "COLLECTOR_MALFORMED_OUTPUT",
                duration_ms,
                &format!("Invalid collector JSON: {err}"),
            );
        }
    };

    if let Some(ref mut auth) = snapshot.ssh_auth_summary
        && auth.failed_sources.is_empty()
        && !snapshot.failed_sources.is_empty()
    {
        auth.failed_sources = snapshot.failed_sources.clone();
    }

    if snapshot.db_processes.is_empty() && !snapshot.mysql_processlist.is_empty() {
        snapshot.db_processes = snapshot
            .mysql_processlist
            .iter()
            .map(|item| DbProcessSnapshot {
                id: item.id,
                db_type: "mysql".to_owned(),
                user: item.user.clone(),
                db: item.db.clone(),
                command: item.command.clone(),
                time_seconds: item.time,
                state: item.state.clone(),
                info: mask_sql_literals(item.info.clone()),
            })
            .collect();
    }

    if snapshot.web_domains.len() > 50 {
        snapshot.web_domains.truncate(50);
    }
    for wd in &mut snapshot.web_domains {
        wd.domain = sanitize_probe_text(&wd.domain, 255, 1);
        wd.source = sanitize_probe_text(&wd.source, 20, 1);
        wd.window_seconds = wd.window_seconds.max(60);
        for lp in &mut wd.login_paths {
            let clean_path = lp.path.split('?').next().unwrap_or(&lp.path);
            lp.path = sanitize_probe_text(clean_path, 255, 1);
        }
        if wd.top_paths.len() > 5 {
            wd.top_paths.truncate(5);
        }
        for tp in &mut wd.top_paths {
            let clean_path = tp.path.split('?').next().unwrap_or(&tp.path);
            tp.path = sanitize_probe_text(clean_path, 255, 1);
        }
        if wd.top_errors.len() > 3 {
            wd.top_errors.truncate(3);
        }
        for err in &mut wd.top_errors {
            err.message = sanitize_probe_text(&err.message, 200, 1);
        }
    }

    let metrics = serde_json::to_value(&snapshot).unwrap_or_else(|_| json!({}));

    ProbeOutcome {
        status: "success".to_owned(),
        reason_code: None,
        duration_ms,
        metrics,
        evidence: sanitize_evidence_json(json!({
            "schema_version": snapshot.schema_version,
            "hostname": snapshot.hostname,
            "uptime_seconds": snapshot.uptime_seconds,
            "oom_events_recent": snapshot.oom_events_recent,
            "failed_units_count": snapshot.failed_units.len(),
        })),
    }
}

pub fn classify_ssh_failure(stderr: &str, exit_code: Option<i32>, duration_ms: i32) -> ProbeOutcome {
    let lower = stderr.to_lowercase();

    if lower.contains("remote host identification has changed") || lower.contains("host key verification failed") {
        return collector_failure(
            "critical",
            "HOST_KEY_CHANGED",
            duration_ms,
            "SSH host key verification failed or changed",
        );
    }

    if lower.contains("permission denied") || lower.contains("authentication failed") {
        return collector_failure(
            "auth_failed",
            "AUTH_FAILED",
            duration_ms,
            "SSH key authentication rejected by target",
        );
    }

    if lower.contains("timed out") || lower.contains("connection refused") {
        return collector_failure(
            "unreachable",
            "UNREACHABLE_NETWORK",
            duration_ms,
            "SSH target unreachable",
        );
    }

    collector_failure(
        "collector_error",
        "COLLECTOR_ERROR",
        duration_ms,
        &format!(
            "SSH collector exited with code {:?}: {}",
            exit_code,
            sanitize_probe_text(stderr, 512, 10)
        ),
    )
}

pub async fn run(
    host: &str,
    port: u16,
    username: &str,
    secret_reference: Option<&str>,
    timeout_seconds: u64,
) -> ProbeOutcome {
    let started = Instant::now();
    let key_path = match resolve_secret_key_path(secret_reference) {
        Ok(path) => path,
        Err(outcome) => return outcome,
    };

    let timeout = Duration::from_secs(timeout_seconds.max(1));
    let addr = format!("{host}:{port}");
    match tokio::time::timeout(timeout, TcpStream::connect(&addr)).await {
        Ok(Ok(_stream)) => {}
        Ok(Err(_)) | Err(_) => {
            let duration_ms = started.elapsed().as_millis().min(i32::MAX as u128) as i32;
            return collector_failure(
                "unreachable",
                "UNREACHABLE_NETWORK",
                duration_ms,
                "TCP port unreachable before SSH handshake",
            );
        }
    }

    let mut cmd = Command::new("ssh");
    cmd.arg("-o")
        .arg("BatchMode=yes")
        .arg("-o")
        .arg("StrictHostKeyChecking=yes")
        .arg("-o")
        .arg(format!("ConnectTimeout={}", timeout_seconds.max(1)))
        .arg("-p")
        .arg(port.to_string())
        .arg("-i")
        .arg(&key_path)
        .arg(format!("{username}@{host}"))
        .arg(ALLOWED_COLLECTOR_COMMAND)
        .kill_on_drop(true);

    let output = match tokio::time::timeout(timeout, cmd.output()).await {
        Ok(Ok(out)) => out,
        Ok(Err(err)) => {
            let duration_ms = started.elapsed().as_millis().min(i32::MAX as u128) as i32;
            return collector_failure("collector_error", "SSH_SPAWN_ERROR", duration_ms, &err.to_string());
        }
        Err(_) => {
            let duration_ms = started.elapsed().as_millis().min(i32::MAX as u128) as i32;
            return collector_failure("unreachable", "SSH_TIMEOUT", duration_ms, "SSH collector timed out");
        }
    };

    let duration_ms = started.elapsed().as_millis().min(i32::MAX as u128) as i32;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return classify_ssh_failure(&stderr, output.status.code(), duration_ms);
    }

    let stdout = String::from_utf8_lossy(&output.stdout);
    parse_collector_output(&stdout, duration_ms)
}

fn collector_failure(status: &str, reason_code: &str, duration_ms: i32, message: &str) -> ProbeOutcome {
    ProbeOutcome {
        status: status.to_owned(),
        reason_code: Some(reason_code.to_owned()),
        duration_ms,
        metrics: json!({}),
        evidence: sanitize_evidence_json(json!({
            "reason": reason_code,
            "message": message,
        })),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ssh_target_from_config_validates_port_and_user() {
        assert_eq!(
            ssh_target_from_config(&serde_json::json!({"ssh_port": 3456})),
            (3456, "sentinel_ro".to_owned())
        );
        assert_eq!(
            ssh_target_from_config(&serde_json::json!({"ssh_port": 22, "ssh_user": "deploy"})),
            (22, "deploy".to_owned())
        );
        assert_eq!(
            ssh_target_from_config(&serde_json::json!({})),
            (22, "sentinel_ro".to_owned())
        );
        assert_eq!(
            ssh_target_from_config(&serde_json::json!({"ssh_port": 0})),
            (22, "sentinel_ro".to_owned())
        );
        assert_eq!(
            ssh_target_from_config(&serde_json::json!({"ssh_port": 70000})),
            (22, "sentinel_ro".to_owned())
        );
        assert_eq!(
            ssh_target_from_config(&serde_json::json!({"ssh_port": "3456"})),
            (22, "sentinel_ro".to_owned())
        );
        assert_eq!(
            ssh_target_from_config(&serde_json::json!({"ssh_port": 3456, "ssh_user": "   "})),
            (3456, "sentinel_ro".to_owned())
        );
    }
}
