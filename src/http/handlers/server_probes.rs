use laravel::auth::Authenticated;
use laravel::model::{create, update};
use laravel::prelude::*;

use crate::actions::{dispatch_monitoring_run, seed_check_definitions};
use crate::models::{AuditLog, CheckDefinition, ProbeResult, Server, ServerCheck, ServerPolicy, User};
use crate::probes::s3::credentials as s3_credentials;
use crate::probes::ssh::resolve_secret_key_path;

pub async fn store(
    Authenticated(user): Authenticated<User>,
    server: Server,
    session: Session,
    request: Request,
) -> laravel::Result<Redirect> {
    user.authorize(ServerPolicy::update, &server).await?;

    ensure_default_checks_for_server(&server).await?;
    let run = dispatch_monitoring_run("manual", Some(server.id), laravel::now().into()).await?;

    if server.collector_type == "ssh"
        && let Err(outcome) = resolve_secret_key_path(server.secret_reference.as_deref())
    {
        let msg = outcome
            .evidence
            .get("message")
            .and_then(|v| v.as_str())
            .unwrap_or("Invalid secret_reference");
        session.flash(
            "status",
            format!(
                "Probe #{}: {} ({}) — update Secret Reference in Configuration tab (use file:///...).",
                run.id,
                outcome.reason_code.as_deref().unwrap_or("COLLECTOR_ERROR"),
                msg
            ),
        );
    } else if server.collector_type == "s3"
        && let Err(outcome) = s3_credentials::load(server.secret_reference.as_deref())
    {
        let msg = outcome
            .evidence
            .get("error")
            .and_then(|v| v.as_str())
            .unwrap_or("Invalid S3 secret_reference");
        session.flash(
            "status",
            format!(
                "Probe #{}: {} ({}) — update Secret Reference in Configuration tab (use file:///...).",
                run.id,
                outcome.reason_code.as_deref().unwrap_or("S3_COLLECTOR_ERROR"),
                msg
            ),
        );
    } else if let Some(latest) = ProbeResult::query()
        .filter(ProbeResult::monitoring_run_id.eq(run.id) & ProbeResult::server_id.eq(server.id))
        .order_by(ProbeResult::observed_at.desc())
        .first()
        .await?
    {
        session.flash(
            "status",
            format!(
                "Probe #{} finished: {}{}",
                run.id,
                latest.status.to_uppercase(),
                latest
                    .reason_code
                    .as_deref()
                    .map(|r| format!(" ({r})"))
                    .unwrap_or_default()
            ),
        );
    } else {
        session.flash(
            "status",
            format!(
                "Probe #{} dispatched ({} check(s) queued). Refresh in a few seconds if worker runs async.",
                run.id, run.expected_jobs
            ),
        );
    }

    AuditLog::record(
        Some(user.id),
        "server.probe_triggered",
        "server",
        Some(server.id.to_string()),
        Some(serde_json::json!({
            "monitoring_run_id": run.id,
            "expected_jobs": run.expected_jobs,
        })),
        Some(request.ip().to_string()),
    )
    .await?;

    Ok(Redirect::back())
}

const ALL_DEFAULT_CHECK_CODES: &[&str] = &[
    "http_status",
    "tls_validity",
    "tcp_reachability",
    "ssh_host_snapshot",
    "s3_bucket",
];

pub fn desired_default_checks(collector_type: &str) -> &'static [&'static str] {
    match collector_type {
        "ssh" => &["ssh_host_snapshot", "tcp_reachability"],
        "s3" => &["s3_bucket", "tls_validity"],
        _ => &["http_status", "tls_validity"],
    }
}

pub fn default_checks_to_disable(collector_type: &str) -> Vec<&'static str> {
    let desired = desired_default_checks(collector_type);
    ALL_DEFAULT_CHECK_CODES
        .iter()
        .copied()
        .filter(|code| !desired.contains(code))
        .collect()
}

pub async fn ensure_default_checks_for_server(server: &Server) -> laravel::Result<()> {
    seed_check_definitions().await?;

    let existing = ServerCheck::query()
        .filter(ServerCheck::server_id.eq(server.id))
        .get()
        .await?;
    if !existing.is_empty() {
        return Ok(());
    }

    let codes = desired_default_checks(server.collector_type.as_str());

    for code in codes {
        if let Some(def) = CheckDefinition::query()
            .filter(CheckDefinition::code.eq(*code))
            .first()
            .await?
        {
            create!(ServerCheck {
                server_id: server.id,
                check_definition_id: def.id,
                enabled: true,
                interval_seconds: def.default_interval_seconds,
                timeout_seconds: def.default_timeout_seconds,
                config: serde_json::json!({}),
            })
            .await?;
        }
    }

    Ok(())
}

pub async fn sync_default_checks_for_collector(server: &Server) -> laravel::Result<()> {
    seed_check_definitions().await?;

    let defs = CheckDefinition::query().get().await?;
    let def_id_by_code = |code: &str| -> Option<i64> { defs.iter().find(|d| d.code == code).map(|d| d.id) };

    let existing = ServerCheck::query()
        .filter(ServerCheck::server_id.eq(server.id))
        .get()
        .await?;

    let desired_codes = desired_default_checks(server.collector_type.as_str());

    for code in desired_codes {
        if let Some(def_id) = def_id_by_code(code) {
            if let Some(chk) = existing.iter().find(|c| c.check_definition_id == def_id) {
                if !chk.enabled {
                    let mut chk = chk.clone();
                    update!(chk { enabled: true }).await?;
                }
            } else if let Some(def) = defs.iter().find(|d| d.id == def_id) {
                create!(ServerCheck {
                    server_id: server.id,
                    check_definition_id: def.id,
                    enabled: true,
                    interval_seconds: def.default_interval_seconds,
                    timeout_seconds: def.default_timeout_seconds,
                    config: serde_json::json!({}),
                })
                .await?;
            }
        }
    }

    // Disable all known auto-created default checks that do not belong to the new collector type,
    // leaving any custom operator checks untouched.
    let disable_codes = default_checks_to_disable(server.collector_type.as_str());
    for code in disable_codes {
        if let Some(def_id) = def_id_by_code(code) {
            for chk in existing.iter().filter(|c| c.check_definition_id == def_id && c.enabled) {
                let mut chk = chk.clone();
                update!(chk { enabled: false }).await?;
            }
        }
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn collector_transition_disables_all_stale_default_checks() {
        let disable_for_s3 = default_checks_to_disable("s3");
        assert!(disable_for_s3.contains(&"ssh_host_snapshot"));
        assert!(disable_for_s3.contains(&"tcp_reachability"));
        assert!(disable_for_s3.contains(&"http_status"));
        assert!(!disable_for_s3.contains(&"s3_bucket"));
        assert!(!disable_for_s3.contains(&"tls_validity"));

        let disable_for_ssh = default_checks_to_disable("ssh");
        assert!(disable_for_ssh.contains(&"s3_bucket"));
        assert!(disable_for_ssh.contains(&"tls_validity"));
        assert!(disable_for_ssh.contains(&"http_status"));
        assert!(!disable_for_ssh.contains(&"ssh_host_snapshot"));
        assert!(!disable_for_ssh.contains(&"tcp_reachability"));
    }
}
