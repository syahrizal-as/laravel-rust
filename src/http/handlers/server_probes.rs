use laravel::auth::Authenticated;
use laravel::model::create;
use laravel::prelude::*;

use crate::actions::{dispatch_monitoring_run, seed_check_definitions};
use crate::models::{AuditLog, CheckDefinition, ProbeResult, Server, ServerCheck, ServerPolicy, User};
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

pub async fn ensure_default_checks_for_server(server: &Server) -> laravel::Result<()> {
    seed_check_definitions().await?;

    let existing = ServerCheck::query()
        .filter(ServerCheck::server_id.eq(server.id))
        .get()
        .await?;
    if !existing.is_empty() {
        return Ok(());
    }

    let codes: &[&str] = if server.collector_type == "ssh" {
        &["ssh_host_snapshot", "tcp_reachability"]
    } else {
        &["http_status", "tls_validity"]
    };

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
