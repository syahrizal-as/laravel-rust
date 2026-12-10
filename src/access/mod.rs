use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};
use std::str::FromStr;
use std::time::Duration;

use laravel::prelude::*;
use serde::{Deserialize, Serialize};
use tokio::net::TcpStream;
use tokio::process::Command;

use crate::models::{CheckDefinition, Server, ServerCheck};
use crate::notifications::get_setting;
use crate::probes::ssh::resolve_secret_key_path;
use crate::sanitization::sanitize_probe_text;

pub const ALLOWED_PORTS: &[i32] = &[22, 3306, 3456];
pub const ACCESS_LOCKED_SETTING_KEY: &str = "access_control_locked";
const HELPER_TIMEOUT_SECS: u64 = 20;

/// Official Cloudflare IPv4 CIDR ranges (https://www.cloudflare.com/ips-v4/).
const CF_IPV4_CIDRS: &[(&str, u8)] = &[
    ("173.245.48.0", 20),
    ("103.21.244.0", 22),
    ("103.22.200.0", 22),
    ("103.31.4.0", 22),
    ("141.101.64.0", 18),
    ("108.162.192.0", 18),
    ("190.93.240.0", 20),
    ("188.114.96.0", 20),
    ("197.234.240.0", 22),
    ("198.41.128.0", 17),
    ("162.158.0.0", 15),
    ("104.16.0.0", 13),
    ("104.24.0.0", 14),
    ("172.64.0.0", 13),
    ("131.0.72.0", 22),
];

/// Official Cloudflare IPv6 CIDR ranges (https://www.cloudflare.com/ips-v6/).
const CF_IPV6_CIDRS: &[(&str, u8)] = &[
    ("2400:cb00::", 32),
    ("2606:4700::", 32),
    ("2803:f800::", 32),
    ("2405:b500::", 32),
    ("2405:8100::", 32),
    ("2a06:98c0::", 29),
    ("2c0f:f248::", 32),
];

#[derive(Debug, Clone, Serialize)]
pub struct DetectedClientIp {
    pub ip: String,
    pub source: String,
}

fn ipv4_in_cidr(ip: Ipv4Addr, net_str: &str, prefix: u8) -> bool {
    let Ok(net) = Ipv4Addr::from_str(net_str) else {
        return false;
    };
    let mask = if prefix == 0 { 0 } else { u32::MAX << (32 - prefix) };
    (u32::from(ip) & mask) == (u32::from(net) & mask)
}

fn ipv6_in_cidr(ip: Ipv6Addr, net_str: &str, prefix: u8) -> bool {
    let Ok(net) = Ipv6Addr::from_str(net_str) else {
        return false;
    };
    let mask = if prefix == 0 { 0 } else { u128::MAX << (128 - prefix) };
    (u128::from(ip) & mask) == (u128::from(net) & mask)
}

pub fn is_cloudflare_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => CF_IPV4_CIDRS.iter().any(|(net, p)| ipv4_in_cidr(v4, net, *p)),
        IpAddr::V6(v6) => CF_IPV6_CIDRS.iter().any(|(net, p)| ipv6_in_cidr(v6, net, *p)),
    }
}

/// Detect real client IP (supports both Caddy Opsi A and app-level Cloudflare header Opsi B).
pub fn detect_client_ip(request: &Request) -> DetectedClientIp {
    let peer_ip = request.ip();
    let peer_raw = peer_ip.to_string();
    let cf_header = request
        .header("cf-connecting-ip")
        .map(str::trim)
        .filter(|s| !s.is_empty());

    if let Some(cf_raw) = cf_header {
        if let Ok(cf_ip) = IpAddr::from_str(cf_raw) {
            if is_cloudflare_ip(peer_ip) || cf_ip == peer_ip {
                return DetectedClientIp {
                    ip: cf_ip.to_string(),
                    source: "cf".to_owned(),
                };
            }
        }
    }

    DetectedClientIp {
        ip: peer_raw,
        source: "socket".to_owned(),
    }
}

/// Validate a single IPv4/IPv6 address (allows /32 IPv4 or /128 IPv6, rejects other CIDRs and 0.0.0.0/::).
pub fn validate_single_ip(raw: &str) -> Result<IpAddr, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("IP address is required.".to_owned());
    }

    let normalized = if let Some((addr_part, prefix_part)) = trimmed.split_once('/') {
        let addr = IpAddr::from_str(addr_part).map_err(|_| "Format IP tidak valid.".to_owned())?;
        let prefix: u8 = prefix_part.parse().map_err(|_| "CIDR prefix tidak valid.".to_owned())?;
        match addr {
            IpAddr::V4(_) if prefix == 32 => addr_part,
            IpAddr::V6(_) if prefix == 128 => addr_part,
            _ => return Err("Hanya single IP (/32 atau /128) yang diizinkan, bukan subnet CIDR.".to_owned()),
        }
    } else {
        trimmed
    };

    let ip = IpAddr::from_str(normalized).map_err(|_| "Format IP tidak valid.".to_owned())?;
    if ip.is_unspecified() || ip.is_multicast() {
        return Err("IP unspecified (0.0.0.0 / ::) atau multicast tidak diizinkan.".to_owned());
    }

    Ok(ip)
}

pub fn ttl_seconds(ttl: &str) -> Option<(i64, &'static str)> {
    match ttl.trim() {
        "1h" => Some((3600, "1h")),
        "24h" => Some((86400, "24h")),
        "7d" => Some((7 * 86400, "7d")),
        _ => None,
    }
}

pub fn port_purpose(port: i32) -> &'static str {
    match port {
        22 => "ssh",
        3306 => "mysql",
        _ => "custom",
    }
}

pub fn requires_approval(target_ip: &str, requester_ip: &str, port: i32, ttl: &str) -> bool {
    target_ip != requester_ip || port == 3306 || ttl.trim() == "7d"
}

pub async fn is_access_locked() -> bool {
    match get_setting(ACCESS_LOCKED_SETTING_KEY).await.as_deref() {
        Some("1") | Some("true") => true,
        _ => false,
    }
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
pub struct UfwRule {
    pub number: i64,
    pub port: i32,
    pub proto: String,
    pub source: String,
    #[serde(default)]
    pub comment: String,
    #[serde(default)]
    pub v6: bool,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct AccessHelperResponse {
    pub ok: bool,
    #[serde(default)]
    pub action: Option<String>,
    #[serde(default)]
    pub status: Option<String>,
    #[serde(default)]
    pub message: Option<String>,
    #[serde(default)]
    pub error: Option<String>,
    #[serde(default)]
    pub banned_ips: Option<Vec<String>>,
    #[serde(default)]
    pub rules: Option<Vec<UfwRule>>,
    #[serde(default)]
    pub deleted: Option<i64>,
    #[serde(default)]
    pub backup: Option<String>,
    #[serde(skip)]
    pub raw: String,
}

/// Parse `ufw status numbered` output and return only `ALLOW IN` rules (IPv4 and v6).
pub fn parse_ufw_allow_in_lines(output: &str) -> Vec<UfwRule> {
    let mut rules = Vec::new();
    for raw_line in output.lines() {
        let line = raw_line.trim();
        if !line.starts_with('[') {
            continue;
        }
        let Some(close_bracket) = line.find(']') else {
            continue;
        };
        let Ok(number) = line[1..close_bracket].trim().parse::<i64>() else {
            continue;
        };
        let after_num = line[close_bracket + 1..].trim();
        let Some((left, right)) = after_num.split_once("ALLOW IN") else {
            continue;
        };

        let left_trimmed = left.trim();
        let mut v6 = left_trimmed.contains("(v6)");
        let port_proto = left_trimmed.replace("(v6)", "");
        let Some((port_str, proto_str)) = port_proto.trim().split_once('/') else {
            continue;
        };
        let Ok(port) = port_str.trim().parse::<i32>() else {
            continue;
        };
        let proto = proto_str.trim().to_ascii_lowercase();
        if proto != "tcp" && proto != "udp" {
            continue;
        }

        let (src_raw, comment) = match right.split_once('#') {
            Some((s, c)) => (s.trim(), c.trim().to_owned()),
            None => (right.trim(), String::new()),
        };
        let mut src_clean = src_raw;
        if let Some(stripped) = src_clean.strip_suffix("(v6)") {
            v6 = true;
            src_clean = stripped.trim();
        }
        let source = src_clean.split_whitespace().next().unwrap_or("").to_owned();
        if source.is_empty() {
            continue;
        }

        rules.push(UfwRule {
            number,
            port,
            proto,
            source,
            comment,
            v6,
        });
    }
    rules
}

pub fn parse_ssh_target(config: &serde_json::Value) -> (u16, String) {
    let port = config
        .get("ssh_port")
        .and_then(|v| v.as_u64())
        .filter(|&p| (1..=65535).contains(&p))
        .map(|p| p as u16)
        .unwrap_or(22);
    let user = config
        .get("ssh_user")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("sentinel_ro")
        .to_owned();
    (port, user)
}

pub async fn resolve_ssh_target_params(server: &Server) -> (u16, String) {
    if let Ok(Some(ssh_def)) = CheckDefinition::query()
        .filter(CheckDefinition::code.eq("ssh_host_snapshot"))
        .first()
        .await
    {
        if let Ok(Some(sc)) = ServerCheck::query()
            .filter(ServerCheck::server_id.eq(server.id) & ServerCheck::check_definition_id.eq(ssh_def.id))
            .first()
            .await
        {
            return parse_ssh_target(&sc.config);
        }
    }

    if let Ok(checks) = ServerCheck::query()
        .filter(ServerCheck::server_id.eq(server.id))
        .get()
        .await
    {
        for sc in checks {
            if sc
                .config
                .get("ssh_port")
                .and_then(|v| v.as_u64())
                .is_some_and(|p| (1..=65535).contains(&p))
            {
                return parse_ssh_target(&sc.config);
            }
        }
    }

    (22, "sentinel_ro".to_owned())
}

pub async fn run_sentinel_access(server: &Server, subcommand: &str) -> Result<AccessHelperResponse, String> {
    let key_path = resolve_secret_key_path(server.secret_reference.as_deref()).map_err(|outcome| {
        outcome
            .evidence
            .get("message")
            .and_then(|v| v.as_str())
            .unwrap_or("SSH secret_reference tidak valid atau tidak ditemukan.")
            .to_owned()
    })?;

    let (ssh_port, ssh_user) = resolve_ssh_target_params(server).await;
    let timeout = Duration::from_secs(HELPER_TIMEOUT_SECS);
    let addr = format!("{}:{ssh_port}", server.hostname);

    match tokio::time::timeout(timeout, TcpStream::connect(&addr)).await {
        Ok(Ok(_)) => {}
        Ok(Err(err)) => return Err(format!("SSH target tidak dapat dijangkau ({addr}): {err}")),
        Err(_) => return Err(format!("Koneksi TCP ke {addr} timeout ({HELPER_TIMEOUT_SECS}s).")),
    }

    let remote_cmd = format!("access {subcommand}");
    let mut cmd = Command::new("ssh");
    cmd.arg("-o")
        .arg("BatchMode=yes")
        .arg("-o")
        .arg("StrictHostKeyChecking=yes")
        .arg("-o")
        .arg(format!("ConnectTimeout={HELPER_TIMEOUT_SECS}"))
        .arg("-p")
        .arg(ssh_port.to_string())
        .arg("-i")
        .arg(&key_path)
        .arg(format!("{ssh_user}@{}", server.hostname))
        .arg(&remote_cmd)
        .kill_on_drop(true);

    let output = match tokio::time::timeout(timeout, cmd.output()).await {
        Ok(Ok(out)) => out,
        Ok(Err(err)) => return Err(format!("Gagal menjalankan proses SSH: {err}")),
        Err(_) => return Err(format!("Eksekusi sentinel-access timeout ({HELPER_TIMEOUT_SECS}s).")),
    };

    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_owned();
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_owned();

    if let Ok(mut parsed) = serde_json::from_str::<AccessHelperResponse>(&stdout) {
        parsed.raw = sanitize_probe_text(&stdout, 1024, 5);
        if output.status.success() && parsed.ok {
            return Ok(parsed);
        }
        let reason = parsed
            .error
            .clone()
            .or_else(|| parsed.message.clone())
            .unwrap_or_else(|| format!("Helper gagal: {}", parsed.raw));
        return Err(reason);
    }

    if !output.status.success() {
        let combined = if !stderr.is_empty() { &stderr } else { &stdout };
        return Err(format!(
            "SSH helper exit {:?}: {}",
            output.status.code(),
            sanitize_probe_text(combined, 512, 5)
        ));
    }

    Err(format!(
        "Output sentinel-access bukan JSON valid: {}",
        sanitize_probe_text(&stdout, 512, 5)
    ))
}

pub async fn list_all_rules(server: &Server) -> Result<Vec<UfwRule>, String> {
    let resp = run_sentinel_access(server, "list-all").await?;
    Ok(resp.rules.unwrap_or_default())
}

pub async fn revoke_ufw_rule(
    server: &Server,
    number: i64,
    port: i32,
    ip: &str,
) -> Result<AccessHelperResponse, String> {
    if port != 3306 {
        return Err("Hanya port 3306 yang boleh dihapus dari whitelist.".to_owned());
    }
    if number <= 0 {
        return Err("Nomor rule UFW tidak valid.".to_owned());
    }
    let normalized_ip = validate_single_ip(ip)?.to_string();
    let subcommand = format!("revoke-rule {number} {port} {normalized_ip}");
    run_sentinel_access(server, &subcommand).await
}

pub async fn revoke_all_ufw_rules(server: &Server, port: i32) -> Result<AccessHelperResponse, String> {
    if port != 3306 {
        return Err("Hanya port 3306 yang boleh dihapus melalui revoke-all.".to_owned());
    }
    let subcommand = format!("revoke-all {port}");
    run_sentinel_access(server, &subcommand).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_single_ips_and_rejects_subnets_and_unspecified() {
        assert_eq!(validate_single_ip("36.70.1.10").unwrap().to_string(), "36.70.1.10");
        assert_eq!(validate_single_ip("36.70.1.10/32").unwrap().to_string(), "36.70.1.10");
        assert_eq!(
            validate_single_ip("2001:db8::1/128").unwrap().to_string(),
            "2001:db8::1"
        );

        assert!(validate_single_ip("").is_err());
        assert!(validate_single_ip("0.0.0.0").is_err());
        assert!(validate_single_ip("0.0.0.0/0").is_err());
        assert!(validate_single_ip("::").is_err());
        assert!(validate_single_ip("10.0.0.0/24").is_err());
        assert!(validate_single_ip("2001:db8::/64").is_err());
        assert!(validate_single_ip("not-an-ip").is_err());
    }

    #[test]
    fn validates_port_whitelist_and_ttl() {
        assert!(ALLOWED_PORTS.contains(&22));
        assert!(ALLOWED_PORTS.contains(&3306));
        assert!(ALLOWED_PORTS.contains(&3456));
        assert!(!ALLOWED_PORTS.contains(&80));
        assert!(!ALLOWED_PORTS.contains(&443));

        assert_eq!(ttl_seconds("1h"), Some((3600, "1h")));
        assert_eq!(ttl_seconds("24h"), Some((86400, "24h")));
        assert_eq!(ttl_seconds("7d"), Some((7 * 86400, "7d")));
        assert_eq!(ttl_seconds("permanent"), None);
        assert_eq!(ttl_seconds("30d"), None);
    }

    #[test]
    fn detects_cloudflare_edge_ips() {
        assert!(is_cloudflare_ip("172.69.89.184".parse().unwrap()));
        assert!(is_cloudflare_ip("104.16.1.1".parse().unwrap()));
        assert!(!is_cloudflare_ip("36.70.1.10".parse().unwrap()));
    }

    #[test]
    fn approval_matrix_matches_phase2_rules() {
        assert!(!requires_approval("36.70.1.10", "36.70.1.10", 22, "1h"));
        assert!(!requires_approval("36.70.1.10", "36.70.1.10", 3456, "24h"));
        assert!(requires_approval("36.70.1.11", "36.70.1.10", 22, "1h"));
        assert!(requires_approval("36.70.1.10", "36.70.1.10", 3306, "1h"));
        assert!(requires_approval("36.70.1.10", "36.70.1.10", 22, "7d"));
    }

    #[test]
    fn parses_ufw_allow_in_ipv4_ipv6_comments_duplicates_and_ignores_non_allow() {
        let sample = "\
Status: active

     To                         Action      From
     --                         ------      ----
[ 1] 22/tcp                     ALLOW IN    Anywhere
[ 2] 80/tcp                     DENY IN     203.0.113.50
[ 3] 3306/tcp                   ALLOW IN    125.162.164.198            # jagaserver:rule-5
[ 4] 3306/tcp                   ALLOW IN    203.0.113.7                # Bos Mac MySQL
[ 5] 3306/tcp                   ALLOW IN    203.0.113.7
[ 6] 3306/tcp                   ALLOW OUT   198.51.100.1
[ 7] 3306/tcp (v6)              ALLOW IN    2001:db8::1 (v6)           # ipv6 rule
";
        let rules = parse_ufw_allow_in_lines(sample);
        assert_eq!(rules.len(), 5);
        assert_eq!(rules[0].number, 1);
        assert_eq!(rules[0].port, 22);
        assert_eq!(rules[0].source, "Anywhere");
        assert_eq!(rules[0].comment, "");
        assert!(!rules[0].v6);

        assert_eq!(rules[1].number, 3);
        assert_eq!(rules[1].port, 3306);
        assert_eq!(rules[1].source, "125.162.164.198");
        assert_eq!(rules[1].comment, "jagaserver:rule-5");

        assert_eq!(rules[2].number, 4);
        assert_eq!(rules[2].comment, "Bos Mac MySQL");

        assert_eq!(rules[3].number, 5);
        assert_eq!(rules[3].source, "203.0.113.7");
        assert_eq!(rules[3].comment, "");

        assert_eq!(rules[4].number, 7);
        assert_eq!(rules[4].source, "2001:db8::1");
        assert_eq!(rules[4].comment, "ipv6 rule");
        assert!(rules[4].v6);
    }

    #[test]
    fn parses_ssh_target_port_and_user_with_validation() {
        assert_eq!(
            parse_ssh_target(&serde_json::json!({"ssh_port": 3456})),
            (3456, "sentinel_ro".to_owned())
        );
        assert_eq!(
            parse_ssh_target(&serde_json::json!({"ssh_port": 22, "ssh_user": "deploy"})),
            (22, "deploy".to_owned())
        );
        assert_eq!(parse_ssh_target(&serde_json::json!({})), (22, "sentinel_ro".to_owned()));
        assert_eq!(
            parse_ssh_target(&serde_json::json!({"ssh_port": 0})),
            (22, "sentinel_ro".to_owned())
        );
        assert_eq!(
            parse_ssh_target(&serde_json::json!({"ssh_port": 70000})),
            (22, "sentinel_ro".to_owned())
        );
        assert_eq!(
            parse_ssh_target(&serde_json::json!({"ssh_port": "3456"})),
            (22, "sentinel_ro".to_owned())
        );
        assert_eq!(
            parse_ssh_target(&serde_json::json!({"ssh_port": 3456, "ssh_user": "   "})),
            (3456, "sentinel_ro".to_owned())
        );
    }
}
