use laravel::model::create;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

use crate::models::RulePolicy;
use crate::probes::ssh::CollectorSnapshot;

#[derive(Debug, Clone)]
pub struct RuleEvaluation {
    pub rule_code: String,
    pub severity: String,
    pub title: String,
    pub resource_key: String,
    pub reason_code: String,
    pub violated: bool,
    pub recovered: bool,
    pub evidence: Value,
}

const MVP_POLICIES: &[(&str, &str, &str)] = &[
    ("HTTP_DOWN", "critical", "HTTP endpoint down"),
    ("HTTP_SLOW", "warning", "HTTP endpoint latency high"),
    ("TLS_INVALID", "critical", "TLS certificate invalid or expired"),
    ("SSH_UNREACHABLE", "critical", "SSH target unreachable"),
    ("HOST_KEY_CHANGED", "critical", "SSH host key changed"),
    ("DISK_CRITICAL", "critical", "Disk usage critical (>= 92%)"),
    ("DISK_HIGH", "warning", "Disk usage high (>= 85%)"),
    ("INODE_HIGH", "warning", "Inode usage high (>= 85%)"),
    ("OOM_EVENT", "critical", "Kernel OOM kill event detected"),
    ("SERVICE_DOWN", "critical", "Systemd service inactive"),
    ("FAIL2BAN_INACTIVE", "warning", "Fail2ban or sshd jail inactive"),
    ("DB_PUBLIC_ANYWHERE", "critical", "Database port exposed to public"),
    ("WEB_5XX_SPIKE", "critical", "Web 5xx spike on domain"),
    ("WEB_ERROR_LOG", "warning", "Repeated web error log on domain"),
    ("WEB_LOG_MISSING", "warning", "Web domain log missing or incomplete"),
    ("LOGIN_FAILED_BURST", "warning", "Failed login burst on domain"),
    ("APP_LOGIN_FAILED_BURST", "warning", "App login failed burst on domain"),
    ("APP_LOGIN_NEW_IP", "warning", "New login IP for user on domain"),
    ("APP_EXCEPTION_NEW", "warning", "New application exception on domain"),
    (
        "APP_EXCEPTION_SPIKE",
        "critical",
        "Application exception spike on domain",
    ),
    ("S3_DOWN", "critical", "S3 endpoint or bucket unreachable"),
    ("S3_AUTH_FAILED", "critical", "S3 authentication failed"),
    ("S3_BUCKET_MISSING", "critical", "S3 bucket not found"),
    ("S3_OBJECT_STALE", "critical", "S3 backup object is stale"),
    ("S3_EMPTY", "critical", "S3 prefix has no objects"),
    ("S3_TLS_ERROR", "critical", "S3 endpoint TLS invalid"),
    ("S3_SLOW", "warning", "S3 endpoint latency high"),
    (
        "S3_FRESHNESS_UNVERIFIED",
        "warning",
        "S3 freshness could not be verified",
    ),
    ("S3_WRONG_REGION", "warning", "S3 region mismatch"),
];

pub async fn seed_rule_policies() -> laravel::Result<()> {
    for (code, severity, title) in MVP_POLICIES {
        let existing = RulePolicy::query()
            .filter(RulePolicy::code.eq(*code) & RulePolicy::version.eq(1))
            .first()
            .await?;

        if existing.is_none() {
            create!(RulePolicy {
                code: (*code).to_owned(),
                version: 1,
                severity: (*severity).to_owned(),
                title: (*title).to_owned(),
                condition: json!({}),
                recovery_condition: json!({}),
                active: true,
            })
            .await?;
        }
    }

    Ok(())
}

pub fn compute_fingerprint(server_id: i64, rule_code: &str, resource_key: &str, policy_version: i32) -> String {
    let normalized = resource_key.trim().to_lowercase();
    let payload = format!("{server_id}:{rule_code}:{normalized}:{policy_version}");
    let digest = Sha256::digest(payload.as_bytes());
    hex::encode(digest)
}

pub fn evaluate_probe_result(
    probe_type: &str,
    status: &str,
    reason_code: Option<&str>,
    metrics: &Value,
) -> Vec<RuleEvaluation> {
    match probe_type {
        "http" => evaluate_http(status, reason_code, metrics),
        "tls" => evaluate_tls(status, reason_code),
        "ssh" => evaluate_ssh(status, reason_code, metrics),
        "s3" => evaluate_s3(status, reason_code, metrics),
        _ => Vec::new(),
    }
}

fn evaluate_s3(status: &str, reason_code: Option<&str>, metrics: &Value) -> Vec<RuleEvaluation> {
    if status == "collector_error" {
        return Vec::new();
    }

    let bucket = metrics
        .get("bucket")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("default");
    let prefix = metrics
        .get("prefix")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .unwrap_or("");

    let resource_key = if prefix.is_empty() {
        format!("s3:{bucket}")
    } else {
        format!("s3:{bucket}:{prefix}")
    };

    let reason = reason_code.unwrap_or(status);
    let bucket_reachable = metrics
        .get("bucket_reachable")
        .and_then(|v| v.as_bool())
        .unwrap_or(status == "success");
    let freshness_verified = metrics
        .get("freshness_verified")
        .and_then(|v| v.as_bool())
        .unwrap_or(status == "success");
    let has_http_response = metrics.get("http_status").is_some();
    let has_latency = metrics.get("latency_ms").is_some() || status == "success";

    let s3_down = status == "unreachable" || matches!(reason, "S3_TIMEOUT" | "S3_CONNECTION_ERROR" | "S3_ENDPOINT_5XX");
    let s3_auth = matches!(reason, "S3_AUTH_FAILED" | "S3_ACCESS_DENIED");
    let s3_missing = reason == "S3_BUCKET_NOT_FOUND";
    let s3_stale = reason == "S3_OBJECT_STALE";
    let s3_empty = reason == "S3_EMPTY";
    let s3_tls = reason == "S3_TLS_ERROR";
    let s3_slow = reason == "S3_SLOW";
    let s3_unverified = matches!(
        reason,
        "S3_LIST_DENIED" | "S3_RESPONSE_INVALID" | "S3_FRESHNESS_UNVERIFIED"
    );
    let s3_region = reason == "S3_WRONG_REGION";

    let rules: &[(&str, &str, &str, bool, bool)] = &[
        (
            "S3_DOWN",
            "critical",
            "S3 endpoint or bucket unreachable",
            s3_down,
            !s3_down && (bucket_reachable || has_http_response),
        ),
        (
            "S3_AUTH_FAILED",
            "critical",
            "S3 authentication failed",
            s3_auth,
            !s3_auth && bucket_reachable,
        ),
        (
            "S3_BUCKET_MISSING",
            "critical",
            "S3 bucket not found",
            s3_missing,
            !s3_missing && bucket_reachable,
        ),
        (
            "S3_OBJECT_STALE",
            "critical",
            "S3 backup object is stale",
            s3_stale,
            !s3_stale && freshness_verified,
        ),
        (
            "S3_EMPTY",
            "critical",
            "S3 prefix has no objects",
            s3_empty,
            !s3_empty && freshness_verified,
        ),
        (
            "S3_TLS_ERROR",
            "critical",
            "S3 endpoint TLS invalid",
            s3_tls,
            !s3_tls && (bucket_reachable || has_http_response),
        ),
        (
            "S3_SLOW",
            "warning",
            "S3 endpoint latency high",
            s3_slow,
            !s3_slow && has_latency && status != "unreachable",
        ),
        (
            "S3_FRESHNESS_UNVERIFIED",
            "warning",
            "S3 freshness could not be verified",
            s3_unverified,
            !s3_unverified && freshness_verified,
        ),
        (
            "S3_WRONG_REGION",
            "warning",
            "S3 region mismatch",
            s3_region,
            !s3_region && bucket_reachable,
        ),
    ];

    rules
        .iter()
        .map(|(code, severity, title, violated, recovered)| RuleEvaluation {
            rule_code: (*code).to_owned(),
            severity: (*severity).to_owned(),
            title: (*title).to_owned(),
            resource_key: resource_key.clone(),
            reason_code: reason.to_owned(),
            violated: *violated,
            recovered: *recovered,
            evidence: metrics.clone(),
        })
        .collect()
}

fn evaluate_http(status: &str, reason_code: Option<&str>, metrics: &Value) -> Vec<RuleEvaluation> {
    let mut out = Vec::new();
    let down = status == "critical" || status == "unreachable";

    out.push(RuleEvaluation {
        rule_code: "HTTP_DOWN".to_owned(),
        severity: "critical".to_owned(),
        title: "HTTP endpoint down".to_owned(),
        resource_key: "http:primary".to_owned(),
        reason_code: reason_code.unwrap_or("HTTP_DOWN").to_owned(),
        violated: down,
        recovered: status == "success",
        evidence: metrics.clone(),
    });

    if let Some(latency) = metrics.get("latency_ms").and_then(|v| v.as_i64())
        && status == "success"
    {
        out.push(RuleEvaluation {
            rule_code: "HTTP_SLOW".to_owned(),
            severity: "warning".to_owned(),
            title: "HTTP endpoint latency high".to_owned(),
            resource_key: "http:primary".to_owned(),
            reason_code: "HTTP_SLOW_LATENCY".to_owned(),
            violated: latency > 3000,
            recovered: latency < 2000,
            evidence: json!({ "latency_ms": latency }),
        });
    }

    out
}

fn evaluate_tls(status: &str, reason_code: Option<&str>) -> Vec<RuleEvaluation> {
    vec![RuleEvaluation {
        rule_code: "TLS_INVALID".to_owned(),
        severity: "critical".to_owned(),
        title: "TLS certificate invalid or expired".to_owned(),
        resource_key: "tls:primary".to_owned(),
        reason_code: reason_code.unwrap_or("TLS_CERTIFICATE_INVALID").to_owned(),
        violated: status == "critical",
        recovered: status == "success",
        evidence: json!({ "status": status }),
    }]
}

fn evaluate_ssh(status: &str, reason_code: Option<&str>, metrics: &Value) -> Vec<RuleEvaluation> {
    let mut out = Vec::new();

    if reason_code == Some("HOST_KEY_CHANGED") {
        out.push(RuleEvaluation {
            rule_code: "HOST_KEY_CHANGED".to_owned(),
            severity: "critical".to_owned(),
            title: "SSH host key changed".to_owned(),
            resource_key: "ssh:host_key".to_owned(),
            reason_code: "HOST_KEY_CHANGED".to_owned(),
            violated: true,
            recovered: false,
            evidence: json!({ "reason": "HOST_KEY_CHANGED" }),
        });
        return out;
    }

    let ssh_down = status == "unreachable" || status == "auth_failed";
    out.push(RuleEvaluation {
        rule_code: "SSH_UNREACHABLE".to_owned(),
        severity: "critical".to_owned(),
        title: "SSH target unreachable".to_owned(),
        resource_key: "ssh:22".to_owned(),
        reason_code: reason_code.unwrap_or("SSH_UNREACHABLE").to_owned(),
        violated: ssh_down,
        recovered: status == "success",
        evidence: json!({ "status": status }),
    });

    if status != "success" {
        return out;
    }

    let Ok(snapshot) = serde_json::from_value::<CollectorSnapshot>(metrics.clone()) else {
        return out;
    };

    for disk in &snapshot.disks {
        let key = format!("disk:{}", disk.mount);
        out.push(RuleEvaluation {
            rule_code: "DISK_CRITICAL".to_owned(),
            severity: "critical".to_owned(),
            title: format!("Disk usage critical on {}", disk.mount),
            resource_key: key.clone(),
            reason_code: "DISK_USAGE_CRITICAL".to_owned(),
            violated: disk.usage_percent >= 92.0,
            recovered: disk.usage_percent < 88.0,
            evidence: json!({ "mount": disk.mount, "usage_percent": disk.usage_percent }),
        });

        out.push(RuleEvaluation {
            rule_code: "DISK_HIGH".to_owned(),
            severity: "warning".to_owned(),
            title: format!("Disk usage high on {}", disk.mount),
            resource_key: key.clone(),
            reason_code: "DISK_USAGE_HIGH".to_owned(),
            violated: disk.usage_percent >= 85.0 && disk.usage_percent < 92.0,
            recovered: disk.usage_percent < 80.0,
            evidence: json!({ "mount": disk.mount, "usage_percent": disk.usage_percent }),
        });

        out.push(RuleEvaluation {
            rule_code: "INODE_HIGH".to_owned(),
            severity: "warning".to_owned(),
            title: format!("Inode usage high on {}", disk.mount),
            resource_key: format!("inode:{}", disk.mount),
            reason_code: "INODE_USAGE_HIGH".to_owned(),
            violated: disk.inode_percent >= 85.0,
            recovered: disk.inode_percent < 80.0,
            evidence: json!({ "mount": disk.mount, "inode_percent": disk.inode_percent }),
        });
    }

    if snapshot.oom_events_recent > 0 {
        out.push(RuleEvaluation {
            rule_code: "OOM_EVENT".to_owned(),
            severity: "critical".to_owned(),
            title: "Kernel OOM kill event detected".to_owned(),
            resource_key: "kernel:oom".to_owned(),
            reason_code: "OOM_EVENT_DETECTED".to_owned(),
            violated: true,
            recovered: false,
            evidence: json!({ "oom_events_recent": snapshot.oom_events_recent }),
        });
    }

    for svc in &snapshot.services {
        out.push(RuleEvaluation {
            rule_code: "SERVICE_DOWN".to_owned(),
            severity: "critical".to_owned(),
            title: format!("Service {} is down", svc.name),
            resource_key: format!("service:{}", svc.name),
            reason_code: "SERVICE_INACTIVE".to_owned(),
            violated: !svc.active,
            recovered: svc.active,
            evidence: json!({ "service": svc.name, "sub_state": svc.sub_state }),
        });
    }

    if let Some(f2b) = &snapshot.fail2ban {
        let unhealthy = !f2b.active || !f2b.sshd_jail_active;
        out.push(RuleEvaluation {
            rule_code: "FAIL2BAN_INACTIVE".to_owned(),
            severity: "warning".to_owned(),
            title: "Fail2ban or sshd jail inactive".to_owned(),
            resource_key: "security:fail2ban".to_owned(),
            reason_code: "FAIL2BAN_INACTIVE".to_owned(),
            violated: unhealthy,
            recovered: !unhealthy,
            evidence: json!({
                "active": f2b.active,
                "sshd_jail_active": f2b.sshd_jail_active,
            }),
        });
    }

    if let Some(fw) = &snapshot.firewall {
        out.push(RuleEvaluation {
            rule_code: "DB_PUBLIC_ANYWHERE".to_owned(),
            severity: "critical".to_owned(),
            title: "Database port exposed to public".to_owned(),
            resource_key: "security:db_exposure".to_owned(),
            reason_code: "DB_PUBLIC_ANYWHERE".to_owned(),
            violated: !fw.exposed_db_ports.is_empty(),
            recovered: fw.exposed_db_ports.is_empty(),
            evidence: json!({ "exposed_db_ports": fw.exposed_db_ports }),
        });
    }

    for wd in &snapshot.web_domains {
        let ratio_5xx = if wd.requests > 0 {
            (wd.status_5xx as f64) / (wd.requests as f64)
        } else {
            0.0
        };
        let spike_5xx = wd.status_5xx >= 10 || (wd.requests >= 20 && ratio_5xx > 0.02);
        out.push(RuleEvaluation {
            rule_code: "WEB_5XX_SPIKE".to_owned(),
            severity: "critical".to_owned(),
            title: format!("Web 5xx spike on {}", wd.domain),
            resource_key: format!("domain:{}", wd.domain),
            reason_code: "WEB_5XX_SPIKE".to_owned(),
            violated: spike_5xx,
            recovered: !spike_5xx,
            evidence: json!({
                "domain": wd.domain,
                "requests": wd.requests,
                "status_5xx": wd.status_5xx,
                "ratio_5xx": ratio_5xx,
            }),
        });

        let repeated_error = wd.top_errors.iter().find(|e| e.count >= 3);
        out.push(RuleEvaluation {
            rule_code: "WEB_ERROR_LOG".to_owned(),
            severity: "warning".to_owned(),
            title: format!("Repeated web error on {}", wd.domain),
            resource_key: format!("domain:{}", wd.domain),
            reason_code: "WEB_ERROR_LOG".to_owned(),
            violated: repeated_error.is_some(),
            recovered: repeated_error.is_none(),
            evidence: json!({
                "domain": wd.domain,
                "top_error": repeated_error.map(|e| &e.message),
                "count": repeated_error.map(|e| e.count).unwrap_or(0),
            }),
        });

        // A single unparsable line is usually a transient/partial write; only
        // alert when parsing keeps failing across several lines.
        let missing_or_incomplete = wd.parse_errors >= 3;
        out.push(RuleEvaluation {
            rule_code: "WEB_LOG_MISSING".to_owned(),
            severity: "warning".to_owned(),
            title: format!("Web log incomplete on {}", wd.domain),
            resource_key: format!("domain:{}", wd.domain),
            reason_code: "WEB_LOG_MISSING".to_owned(),
            violated: missing_or_incomplete,
            recovered: !missing_or_incomplete,
            evidence: json!({
                "domain": wd.domain,
                "parse_errors": wd.parse_errors,
            }),
        });

        let failed_logins: i32 = wd.login_paths.iter().map(|lp| lp.failed).sum();
        let login_burst = failed_logins >= 20;
        out.push(RuleEvaluation {
            rule_code: "LOGIN_FAILED_BURST".to_owned(),
            severity: "warning".to_owned(),
            title: format!("Failed login burst on {}", wd.domain),
            resource_key: format!("domain:{}", wd.domain),
            reason_code: "LOGIN_FAILED_BURST".to_owned(),
            violated: login_burst,
            recovered: !login_burst,
            evidence: json!({
                "domain": wd.domain,
                "failed_logins": failed_logins,
            }),
        });
    }

    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn evaluate_s3_rules_and_resource_keys() {
        let stale = evaluate_probe_result(
            "s3",
            "critical",
            Some("S3_OBJECT_STALE"),
            &json!({
                "bucket": "serverekauto",
                "prefix": "ciputat/db/",
                "bucket_reachable": true,
                "freshness_verified": true,
                "http_status": 200,
                "latency_ms": 120
            }),
        );
        assert_eq!(stale.len(), 9);
        let stale_rule = stale.iter().find(|r| r.rule_code == "S3_OBJECT_STALE").unwrap();
        assert!(stale_rule.violated);
        assert!(!stale_rule.recovered);
        assert_eq!(stale_rule.resource_key, "s3:serverekauto:ciputat/db/");

        // Auth rule recovers when HEAD succeeded even though list is stale!
        let auth_rule = stale.iter().find(|r| r.rule_code == "S3_AUTH_FAILED").unwrap();
        assert!(!auth_rule.violated);
        assert!(auth_rule.recovered);

        let ok = evaluate_probe_result("s3", "success", None, &json!({ "bucket": "kencana", "prefix": "" }));
        assert!(ok.iter().all(|r| !r.violated && r.recovered));
        assert_eq!(ok[0].resource_key, "s3:kencana");

        let collector_err = evaluate_probe_result("s3", "collector_error", Some("S3_SECRET_PERMISSIONS"), &json!({}));
        assert!(collector_err.is_empty());
    }

    #[test]
    fn evaluate_s3_per_rule_lifecycle_auth_then_stale_then_success() {
        // 1. Auth failure on HEAD
        let step1 = evaluate_probe_result(
            "s3",
            "critical",
            Some("S3_AUTH_FAILED"),
            &json!({
                "bucket": "serverekauto",
                "prefix": "ciputat/db/",
                "http_status": 403,
                "bucket_reachable": false,
                "latency_ms": 80
            }),
        );
        let s1_auth = step1.iter().find(|r| r.rule_code == "S3_AUTH_FAILED").unwrap();
        assert!(s1_auth.violated);
        assert_eq!(s1_auth.resource_key, "s3:serverekauto:ciputat/db/");

        // 2. Auth fixed, HEAD 200, but list is stale
        let step2 = evaluate_probe_result(
            "s3",
            "critical",
            Some("S3_OBJECT_STALE"),
            &json!({
                "bucket": "serverekauto",
                "prefix": "ciputat/db/",
                "http_status": 200,
                "bucket_reachable": true,
                "freshness_verified": true,
                "latency_ms": 150
            }),
        );
        let s2_auth = step2.iter().find(|r| r.rule_code == "S3_AUTH_FAILED").unwrap();
        let s2_stale = step2.iter().find(|r| r.rule_code == "S3_OBJECT_STALE").unwrap();
        assert!(!s2_auth.violated && s2_auth.recovered);
        assert!(s2_stale.violated && !s2_stale.recovered);
        assert_eq!(s2_auth.resource_key, s1_auth.resource_key);

        // 3. Fresh backup arrives -> stale recovers
        let step3 = evaluate_probe_result(
            "s3",
            "success",
            None,
            &json!({
                "bucket": "serverekauto",
                "prefix": "ciputat/db/",
                "http_status": 200,
                "bucket_reachable": true,
                "freshness_verified": true,
                "latency_ms": 140
            }),
        );
        assert!(step3.iter().all(|r| !r.violated && r.recovered));
    }
}
