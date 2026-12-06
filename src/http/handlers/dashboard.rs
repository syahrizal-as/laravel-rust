use laravel::auth::Authenticated;
use laravel::inertia::{self, Page, props};
use laravel::prelude::*;
use serde::Serialize;

use crate::geoip;
use crate::models::{Alert, ProbeResult, RbacPolicy, Server, User};
use crate::probes::ssh::{DbProcessSnapshot, ProcessSnapshot, SshAttackerIp};

#[derive(Serialize)]
struct FleetServerCard {
    id: i64,
    label: String,
    hostname: String,
    provider: String,
    lifecycle_status: String,
    overall_status: String,
    open_critical: usize,
    open_warning: usize,
    cpu_load_1m: Option<f64>,
    ram_available_mb: Option<u64>,
    ram_total_mb: Option<u64>,
    disk_usage_pct: Option<f64>,
    fail2ban_active: Option<bool>,
    fail2ban_currently_banned: Option<u64>,
    fail2ban_total_banned: Option<u64>,
    fail2ban_banned_ips: Vec<String>,
    ssh_failed_recent: Option<u64>,
    ssh_failed_sources: Vec<SshAttackerIp>,
    ssh_accepted_sources: Vec<String>,
    top_processes: Vec<ProcessSnapshot>,
    db_processes: Vec<DbProcessSnapshot>,
    last_observed_at: Option<String>,
}

#[derive(Serialize)]
struct TelemetryPoint {
    observed_at: String,
    cpu_load_1m: Option<f64>,
    ram_used_pct: Option<f64>,
    ssh_failed_recent: Option<u64>,
    duration_ms: i32,
}

#[laravel::auth::page(home)]
pub async fn show(Authenticated(user): Authenticated<User>) -> laravel::Result<Page> {
    user.authorize(RbacPolicy::view_dashboard, ()).await?;

    let servers = Server::query()
        .filter(Server::lifecycle_status.ne("retired"))
        .order_by(Server::label.asc())
        .get()
        .await?;

    let open_alerts = Alert::query()
        .filter(Alert::state.ne("resolved"))
        .order_by(Alert::last_seen_at.desc())
        .get()
        .await?;

    let recent_recoveries = Alert::query()
        .filter(Alert::state.eq("resolved"))
        .order_by(Alert::resolved_at.desc())
        .limit(5)
        .get()
        .await?;

    let mut fleet_cards = Vec::with_capacity(servers.len());
    let mut total_critical = 0usize;
    let mut total_warning = 0usize;
    let mut total_healthy = 0usize;
    let mut total_unreachable = 0usize;

    for server in servers {
        let server_alerts: Vec<&Alert> = open_alerts
            .iter()
            .filter(|a| a.server_id == server.id && a.state != "suppressed")
            .collect();

        let open_critical = server_alerts.iter().filter(|a| a.severity == "critical").count();
        let open_warning = server_alerts.iter().filter(|a| a.severity == "warning").count();

        let latest_probe = ProbeResult::query()
            .filter(ProbeResult::server_id.eq(server.id))
            .order_by(ProbeResult::observed_at.desc())
            .first()
            .await?;

        let latest_ssh = ProbeResult::query()
            .filter(ProbeResult::server_id.eq(server.id) & ProbeResult::status.eq("success"))
            .order_by(ProbeResult::observed_at.desc())
            .limit(10)
            .get()
            .await?
            .into_iter()
            .find(|p| p.metrics.get("memory").is_some() || p.metrics.get("load_avg").is_some());

        let cpu_load_1m = latest_ssh.as_ref().and_then(|p| p.metrics["load_avg"]["one"].as_f64());
        let ram_available_mb = latest_ssh
            .as_ref()
            .and_then(|p| p.metrics["memory"]["available_mb"].as_u64());
        let ram_total_mb = latest_ssh
            .as_ref()
            .and_then(|p| p.metrics["memory"]["total_mb"].as_u64());
        let disk_usage_pct = latest_ssh
            .as_ref()
            .and_then(|p| p.metrics["disks"].as_array())
            .and_then(|arr| arr.first())
            .and_then(|d| d["usage_percent"].as_f64());
        let fail2ban_active = latest_ssh
            .as_ref()
            .and_then(|p| p.metrics["fail2ban"]["active"].as_bool());
        let fail2ban_currently_banned = latest_ssh
            .as_ref()
            .and_then(|p| p.metrics["fail2ban"]["currently_banned"].as_u64());
        let fail2ban_total_banned = latest_ssh
            .as_ref()
            .and_then(|p| p.metrics["fail2ban"]["total_banned_since_start"].as_u64());
        let fail2ban_banned_ips: Vec<String> = latest_ssh
            .as_ref()
            .and_then(|p| serde_json::from_value(p.metrics["fail2ban"]["banned_ips"].clone()).ok())
            .unwrap_or_default();
        let ssh_failed_recent = latest_ssh
            .as_ref()
            .and_then(|p| p.metrics["ssh_auth_summary"]["failed_recent"].as_u64());
        let ssh_failed_sources: Vec<SshAttackerIp> = latest_ssh
            .as_ref()
            .and_then(|p| serde_json::from_value(p.metrics["ssh_auth_summary"]["failed_sources"].clone()).ok())
            .unwrap_or_default();
        let ssh_accepted_sources: Vec<String> = latest_ssh
            .as_ref()
            .and_then(|p| serde_json::from_value(p.metrics["ssh_auth_summary"]["accepted_sources"].clone()).ok())
            .unwrap_or_default();
        let top_processes: Vec<ProcessSnapshot> = latest_ssh
            .as_ref()
            .and_then(|p| serde_json::from_value(p.metrics["top_processes"].clone()).ok())
            .unwrap_or_default();
        let db_processes: Vec<DbProcessSnapshot> = latest_ssh
            .as_ref()
            .and_then(|p| serde_json::from_value(p.metrics["db_processes"].clone()).ok())
            .unwrap_or_default();

        let in_maintenance = server.lifecycle_status == "maintenance" || server.has_active_maintenance_window().await?;

        let overall_status = compute_overall_status(
            open_critical,
            open_warning,
            in_maintenance,
            latest_probe.as_ref().map(|p| p.status.as_str()),
        );

        match overall_status {
            "CRITICAL" => total_critical += 1,
            "UNREACHABLE" => total_unreachable += 1,
            "WARNING" => total_warning += 1,
            "HEALTHY" => total_healthy += 1,
            _ => {}
        }

        fleet_cards.push(FleetServerCard {
            id: server.id,
            label: server.label,
            hostname: server.hostname,
            provider: server.provider,
            lifecycle_status: server.lifecycle_status,
            overall_status: overall_status.to_owned(),
            open_critical,
            open_warning,
            cpu_load_1m,
            ram_available_mb,
            ram_total_mb,
            disk_usage_pct,
            fail2ban_active,
            fail2ban_currently_banned,
            fail2ban_total_banned,
            fail2ban_banned_ips,
            ssh_failed_recent,
            ssh_failed_sources,
            ssh_accepted_sources,
            top_processes,
            db_processes,
            last_observed_at: latest_probe.map(|p| p.observed_at.to_string()),
        });
    }

    let mut telemetry_history: Vec<TelemetryPoint> = ProbeResult::query()
        .filter(ProbeResult::status.eq("success"))
        .order_by(ProbeResult::observed_at.desc())
        .limit(24)
        .get()
        .await?
        .into_iter()
        .filter(|p| p.metrics.get("load_avg").is_some() || p.metrics.get("memory").is_some())
        .map(|p| {
            let total = p.metrics["memory"]["total_mb"].as_f64().unwrap_or(0.0);
            let avail = p.metrics["memory"]["available_mb"].as_f64().unwrap_or(0.0);
            let ram_used_pct = if total > 0.0 {
                Some(((total - avail) / total) * 100.0)
            } else {
                None
            };
            TelemetryPoint {
                observed_at: p.observed_at.to_string(),
                cpu_load_1m: p.metrics["load_avg"]["one"].as_f64(),
                ram_used_pct,
                ssh_failed_recent: p.metrics["ssh_auth_summary"]["failed_recent"].as_u64(),
                duration_ms: p.duration_ms,
            }
        })
        .collect();
    telemetry_history.reverse();

    let critical_alerts: Vec<&Alert> = open_alerts
        .iter()
        .filter(|a| a.severity == "critical" && a.state != "suppressed")
        .take(5)
        .collect();

    let mut all_ips: Vec<String> = Vec::new();
    for card in &fleet_cards {
        all_ips.extend(card.fail2ban_banned_ips.iter().cloned());
        all_ips.extend(card.ssh_accepted_sources.iter().cloned());
        all_ips.extend(card.ssh_failed_sources.iter().map(|s| s.ip.clone()));
    }
    let ip_geo = geoip::resolve_many(all_ips).await;

    Ok(inertia::render(
        "Dashboard",
        props! {
            fleetSummary => serde_json::json!({
                "total_servers": fleet_cards.len(),
                "critical": total_critical,
                "unreachable": total_unreachable,
                "warning": total_warning,
                "healthy": total_healthy,
                "open_alerts": open_alerts.len(),
            }),
            servers => fleet_cards,
            criticalAlerts => critical_alerts,
            recentRecoveries => recent_recoveries,
            telemetryHistory => telemetry_history,
            ipGeo => ip_geo,
        },
    ))
}

fn compute_overall_status(
    open_critical: usize,
    open_warning: usize,
    in_maintenance: bool,
    latest_probe_status: Option<&str>,
) -> &'static str {
    if open_critical > 0 {
        "CRITICAL"
    } else if matches!(latest_probe_status, Some("unreachable" | "auth_failed")) {
        "UNREACHABLE"
    } else if open_warning > 0 {
        "WARNING"
    } else if in_maintenance {
        "MAINTENANCE"
    } else if latest_probe_status == Some("success") {
        "HEALTHY"
    } else {
        "UNKNOWN"
    }
}
