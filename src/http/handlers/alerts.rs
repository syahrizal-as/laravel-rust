use std::path::Path;
use std::time::Duration;

use laravel::auth::Authenticated;
use laravel::inertia::{self, Page, props};
use laravel::prelude::*;
use serde::Serialize;
use tokio::process::Command;

use crate::models::{Alert, AlertAcknowledgement, AlertOccurrence, AlertPolicy, NotificationDelivery, Server, User};
use crate::sanitization::sanitize_probe_text;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppLogsPayload {
    pub can_view_logs: bool,
    pub error_file_lines: Vec<String>,
    pub journal_lines: Vec<String>,
}

fn read_storage_error_logs() -> Vec<String> {
    let dir = Path::new("storage/logs");
    let Ok(entries) = std::fs::read_dir(dir) else {
        return Vec::new();
    };

    let mut lines = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if path.extension().and_then(|e| e.to_str()) == Some("log")
            && let Ok(content) = std::fs::read_to_string(&path)
        {
            for line in content.lines() {
                let trimmed = line.trim();
                if !trimmed.is_empty() {
                    lines.push(sanitize_probe_text(trimmed, 512, 2));
                }
            }
        }
    }
    lines.reverse();
    lines.truncate(150);
    lines
}

async fn read_journal_logs() -> Vec<String> {
    let mut cmd = Command::new("journalctl");
    cmd.arg("-u")
        .arg("jagaserver")
        .arg("-n")
        .arg("150")
        .arg("--no-pager")
        .arg("--output=short-iso")
        .kill_on_drop(true);

    let Ok(Ok(output)) = tokio::time::timeout(Duration::from_secs(2), cmd.output()).await else {
        return Vec::new();
    };
    if !output.status.success() {
        return Vec::new();
    }

    let stdout = String::from_utf8_lossy(&output.stdout);
    let mut lines: Vec<String> = stdout
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .map(|l| sanitize_probe_text(l, 512, 2))
        .collect();
    lines.reverse();
    lines
}

#[laravel::query]
pub struct AlertFilters {
    pub state: Option<String>,
    pub severity: Option<String>,
    pub server_id: Option<i64>,
    pub rule_code: Option<String>,
}

pub async fn index(
    Authenticated(user): Authenticated<User>,
    Query(filters): Query<AlertFilters>,
) -> laravel::Result<Page> {
    user.authorize(AlertPolicy::view_any, ()).await?;

    let mut query = Alert::query().order_by(Alert::last_seen_at.desc());

    if let Some(state) = filters.state.as_deref().filter(|s| !s.is_empty()) {
        query = query.filter(Alert::state.eq(state));
    }
    if let Some(severity) = filters.severity.as_deref().filter(|s| !s.is_empty()) {
        query = query.filter(Alert::severity.eq(severity));
    }
    if let Some(server_id) = filters.server_id {
        query = query.filter(Alert::server_id.eq(server_id));
    }
    if let Some(rule_code) = filters.rule_code.as_deref().filter(|s| !s.is_empty()) {
        query = query.filter(Alert::rule_code.eq(rule_code));
    }

    let workspace_ids = user.filter_server_ids().await?;

    let mut alerts = query.limit(100).get().await?;
    let mut servers = Server::query().order_by(Server::label.asc()).get().await?;
    if let Some(ref ids) = workspace_ids {
        alerts.retain(|a| ids.contains(&a.server_id));
        servers.retain(|s| ids.contains(&s.id));
    }

    let can_view_logs = user.has_role("owner").await? || user.has_role("operator").await?;
    let app_logs = if can_view_logs {
        AppLogsPayload {
            can_view_logs: true,
            error_file_lines: read_storage_error_logs(),
            journal_lines: read_journal_logs().await,
        }
    } else {
        AppLogsPayload {
            can_view_logs: false,
            error_file_lines: Vec::new(),
            journal_lines: Vec::new(),
        }
    };

    let can_resolve = user.has_permission("alerts.resolve").await?;

    Ok(inertia::render(
        "Alerts/Index",
        props! {
            alerts,
            servers,
            appLogs => app_logs,
            canResolve => can_resolve,
            filters => serde_json::json!({
                "state": filters.state,
                "severity": filters.severity,
                "server_id": filters.server_id,
                "rule_code": filters.rule_code,
            }),
        },
    ))
}

pub async fn show(Authenticated(user): Authenticated<User>, alert: Alert) -> laravel::Result<Page> {
    user.authorize(AlertPolicy::view, &alert).await?;
    user.ensure_server_access(alert.server_id).await?;

    let server = Server::find(alert.server_id).await?;
    let occurrences = AlertOccurrence::query()
        .filter(AlertOccurrence::alert_id.eq(alert.id))
        .order_by(AlertOccurrence::observed_at.desc())
        .limit(25)
        .get()
        .await?;
    let acknowledgements = AlertAcknowledgement::query()
        .filter(AlertAcknowledgement::alert_id.eq(alert.id))
        .order_by(AlertAcknowledgement::acknowledged_at.desc())
        .get()
        .await?;
    let deliveries = NotificationDelivery::query()
        .filter(NotificationDelivery::alert_id.eq(alert.id))
        .order_by(NotificationDelivery::created_at.desc())
        .get()
        .await?;

    let can_acknowledge = user.has_permission("alerts.acknowledge").await?;
    let can_resolve = user.has_permission("alerts.resolve").await?;

    Ok(inertia::render(
        "Alerts/Show",
        props! {
            alert,
            server,
            occurrences,
            acknowledgements,
            deliveries,
            canAcknowledge => can_acknowledge,
            canResolve => can_resolve,
        },
    ))
}
