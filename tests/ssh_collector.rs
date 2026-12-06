use app::probes::ssh::{
    MAX_COLLECTOR_OUTPUT_BYTES, classify_ssh_failure, parse_collector_output, resolve_secret_key_path,
};
use laravel::testing::prelude::*;

#[laravel::test]
async fn contract_healthy_snapshot_parses_structured_metrics() {
    let raw = r#"{
        "schema_version": "1.0",
        "hostname": "ciputat-prod",
        "uptime_seconds": 86400,
        "memory": { "total_mb": 4096, "available_mb": 1800 },
        "load_avg": { "one": 0.45, "five": 0.30, "fifteen": 0.25 },
        "disks": [{ "mount": "/", "usage_percent": 62.5, "inode_percent": 18.0 }],
        "services": [{ "name": "php8.3-fpm", "active": true, "sub_state": "running" }],
        "failed_units": [],
        "oom_events_recent": 0,
        "fail2ban": { "active": true, "sshd_jail_active": true, "currently_banned": 3, "total_banned_since_start": 120, "banned_ips": ["183.83.196.230", "136.55.16.224", "195.178.110.217"] },
        "ssh_auth_summary": { "failed_recent": 4, "failed_sources": [{ "ip": "183.83.196.230", "attempts": 3 }, { "ip": "92.118.39.64", "attempts": 1 }], "accepted_sources": ["203.0.113.10"] },
        "listeners": [{ "proto": "tcp", "bind_address": "127.0.0.1", "port": 5432, "process": "postgres" }],
        "firewall": { "active": true, "default_incoming": "deny", "exposed_db_ports": [] }
    }"#;

    let outcome = parse_collector_output(raw, 145);
    assert_eq!(outcome.status, "success");
    assert_eq!(outcome.reason_code, None);
    assert_eq!(outcome.metrics["hostname"], "ciputat-prod");
    assert_eq!(outcome.metrics["fail2ban"]["currently_banned"], 3);
    assert_eq!(outcome.metrics["fail2ban"]["banned_ips"][0], "183.83.196.230");
    assert_eq!(
        outcome.metrics["ssh_auth_summary"]["failed_sources"][0]["ip"],
        "183.83.196.230"
    );
    assert_eq!(outcome.metrics["ssh_auth_summary"]["failed_sources"][0]["attempts"], 3);
}

#[laravel::test]
async fn contract_partial_metrics_preserve_null_instead_of_zero() {
    let raw = r#"{
        "schema_version": "1.0",
        "hostname": "serpong-prod",
        "uptime_seconds": 3600,
        "memory": { "total_mb": 2048, "available_mb": 900 },
        "load_avg": { "one": 0.1, "five": 0.1, "fifteen": 0.1 },
        "fail2ban": null,
        "ssh_auth_summary": null,
        "firewall": null
    }"#;

    let outcome = parse_collector_output(raw, 90);
    assert_eq!(outcome.status, "success");
    assert!(outcome.metrics["fail2ban"].is_null());
    assert!(outcome.metrics["ssh_auth_summary"].is_null());
}

#[laravel::test]
async fn contract_malformed_and_oversized_outputs_fail_closed() {
    let malformed = parse_collector_output("{not-valid-json", 50);
    assert_eq!(malformed.status, "collector_error");
    assert_eq!(malformed.reason_code.as_deref(), Some("COLLECTOR_MALFORMED_OUTPUT"));
    assert_eq!(malformed.metrics, json!({}));

    let oversized_str = "x".repeat(MAX_COLLECTOR_OUTPUT_BYTES + 1);
    let oversized = parse_collector_output(&oversized_str, 50);
    assert_eq!(oversized.status, "collector_error");
    assert_eq!(oversized.reason_code.as_deref(), Some("COLLECTOR_OUTPUT_OVERSIZED"));
}

#[laravel::test]
async fn contract_ssh_failures_classify_host_key_change_auth_and_unreachable() {
    let host_key = classify_ssh_failure(
        "WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED!\nHost key verification failed.",
        Some(255),
        40,
    );
    assert_eq!(host_key.status, "critical");
    assert_eq!(host_key.reason_code.as_deref(), Some("HOST_KEY_CHANGED"));

    let auth = classify_ssh_failure("sentinel_ro@10.0.0.5: Permission denied (publickey).", Some(255), 35);
    assert_eq!(auth.status, "auth_failed");
    assert_eq!(auth.reason_code.as_deref(), Some("AUTH_FAILED"));

    let timeout = classify_ssh_failure(
        "ssh: connect to host 10.0.0.5 port 22: Operation timed out",
        Some(255),
        10000,
    );
    assert_eq!(timeout.status, "unreachable");
    assert_eq!(timeout.reason_code.as_deref(), Some("UNREACHABLE_NETWORK"));
}

#[laravel::test]
async fn contract_missing_or_invalid_secret_reference_fails_closed() {
    let missing = resolve_secret_key_path(None).unwrap_err();
    assert_eq!(missing.status, "collector_error");
    assert_eq!(missing.reason_code.as_deref(), Some("SECRET_REFERENCE_MISSING"));

    let invalid = resolve_secret_key_path(Some("raw-key-blob")).unwrap_err();
    assert_eq!(invalid.status, "collector_error");
    assert_eq!(invalid.reason_code.as_deref(), Some("SECRET_REFERENCE_INVALID"));

    let missing_file = resolve_secret_key_path(Some("file:///nonexistent/sentinel.key")).unwrap_err();
    assert_eq!(missing_file.status, "collector_error");
    assert_eq!(missing_file.reason_code.as_deref(), Some("SECRET_FILE_MISSING"));
}
