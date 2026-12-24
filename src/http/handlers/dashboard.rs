use std::collections::HashMap;

use laravel::auth::Authenticated;
use laravel::inertia::{self, Page, props};
use laravel::prelude::*;
use laravel::time::SignedDuration;
use serde::Serialize;

use crate::geoip;
use crate::models::{Alert, DomainLogSummary, ProbeResult, RbacPolicy, Server, User};
use crate::probes::s3::is_public_sentinel_server;
use crate::probes::ssh::{DbProcessSnapshot, ProcessSnapshot, SshAttackerIp};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DashboardDomainItem {
    server_id: i64,
    server_label: String,
    domain: String,
    source: String,
    requests: i32,
    status_4xx: i32,
    status_5xx: i32,
    login_ok: i32,
    login_failed: i32,
    parse_errors: i32,
    top_error: Option<String>,
    collected_at: laravel::time::Timestamp,
}

#[derive(Serialize)]
struct FleetServerCard {
    id: i64,
    label: String,
    hostname: String,
    provider: String,
    collector_type: String,
    is_public_s3: bool,
    s3_total_size_bytes: Option<u64>,
    s3_object_count: Option<u64>,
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

    let workspace_ids = user.filter_server_ids().await?;

    let mut servers = Server::query()
        .filter(Server::lifecycle_status.ne("retired"))
        .order_by(Server::label.asc())
        .get()
        .await?;
    if let Some(ref ids) = workspace_ids {
        servers.retain(|s| ids.contains(&s.id));
    }

    let mut open_alerts = Alert::query()
        .filter(Alert::state.ne("resolved"))
        .order_by(Alert::last_seen_at.desc())
        .get()
        .await?;
    if let Some(ref ids) = workspace_ids {
        open_alerts.retain(|a| ids.contains(&a.server_id));
    }

    let mut recent_recoveries = Alert::query()
        .filter(Alert::state.eq("resolved"))
        .order_by(Alert::resolved_at.desc())
        .limit(5)
        .get()
        .await?;
    if let Some(ref ids) = workspace_ids {
        recent_recoveries.retain(|a| ids.contains(&a.server_id));
    }

    let mut fleet_cards = Vec::with_capacity(servers.len());
    let mut total_critical = 0usize;
    let mut total_warning = 0usize;
    let mut total_healthy = 0usize;
    let mut total_unreachable = 0usize;
    let mut total_ssh = 0usize;
    let mut total_s3 = 0usize;
    let mut total_http_only = 0usize;
    let mut total_s3_public_bytes = 0u64;

    for server in servers {
        match server.collector_type.as_str() {
            "ssh" => total_ssh += 1,
            "s3" => total_s3 += 1,
            "http_only" => total_http_only += 1,
            _ => {}
        }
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

        let is_public_s3 = server.collector_type == "s3"
            && is_public_sentinel_server(
                &server.tags,
                server.s3_config.get("prefix").and_then(|v| v.as_str()).unwrap_or(""),
            );

        let (s3_total_size_bytes, s3_object_count) = if server.collector_type == "s3" {
            let latest_s3 = ProbeResult::query()
                .filter(ProbeResult::server_id.eq(server.id))
                .order_by(ProbeResult::observed_at.desc())
                .limit(5)
                .get()
                .await?
                .into_iter()
                .find(|p| p.metrics.get("bucket").is_some());

            if let Some(p) = latest_s3 {
                if is_public_s3 {
                    let has_manifest = p.metrics.get("manifest_key").and_then(|v| v.as_str()).is_some();
                    if has_manifest {
                        let bytes = p.metrics.get("total_size_bytes").and_then(|v| v.as_u64());
                        let count = p.metrics.get("object_count").and_then(|v| v.as_u64());
                        if let Some(b) = bytes {
                            total_s3_public_bytes = total_s3_public_bytes.saturating_add(b);
                        }
                        (bytes, count)
                    } else {
                        (None, None)
                    }
                } else {
                    let bytes = p
                        .metrics
                        .get("latest_size_bytes")
                        .or_else(|| p.metrics.get("total_size_bytes"))
                        .and_then(|v| v.as_u64());
                    let count = p.metrics.get("object_count").and_then(|v| v.as_u64());
                    (bytes, count)
                }
            } else {
                (None, None)
            }
        } else {
            (None, None)
        };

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
            collector_type: server.collector_type,
            is_public_s3,
            s3_total_size_bytes,
            s3_object_count,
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
        .filter(|p| {
            if let Some(ref ids) = workspace_ids
                && !ids.contains(&p.server_id)
            {
                return false;
            }
            p.metrics.get("load_avg").is_some() || p.metrics.get("memory").is_some()
        })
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

    let server_label_map: HashMap<i64, String> = fleet_cards.iter().map(|s| (s.id, s.label.clone())).collect();
    let cutoff_24h: laravel::time::Timestamp = (laravel::now() - SignedDuration::from_hours(24)).into();
    let domain_rows = DomainLogSummary::query()
        .filter(DomainLogSummary::collected_at.ge(cutoff_24h))
        .order_by(DomainLogSummary::collected_at.desc())
        .limit(500)
        .get()
        .await?;

    let mut seen_domains: HashMap<(i64, String), DashboardDomainItem> = HashMap::new();
    for row in domain_rows {
        let key = (row.server_id, row.domain.clone());
        if seen_domains.contains_key(&key) {
            continue;
        }
        let Some(server_label) = server_label_map.get(&row.server_id).cloned() else {
            continue;
        };
        let (mut login_ok, mut login_failed) = (0i32, 0i32);
        if let Some(arr) = row.login_paths.as_array() {
            for item in arr {
                login_ok += item.get("ok").and_then(|v| v.as_i64()).unwrap_or(0) as i32;
                login_failed += item.get("failed").and_then(|v| v.as_i64()).unwrap_or(0) as i32;
            }
        }
        let top_error = row
            .top_errors
            .as_array()
            .and_then(|arr| arr.first())
            .and_then(|e| e.get("message"))
            .and_then(|v| v.as_str())
            .map(ToOwned::to_owned);

        seen_domains.insert(
            key,
            DashboardDomainItem {
                server_id: row.server_id,
                server_label,
                domain: row.domain,
                source: row.source,
                requests: row.requests,
                status_4xx: row.status_4xx,
                status_5xx: row.status_5xx,
                login_ok,
                login_failed,
                parse_errors: row.parse_errors,
                top_error,
                collected_at: row.collected_at,
            },
        );
    }

    let mut domain_summaries: Vec<DashboardDomainItem> = seen_domains.into_values().collect();
    domain_summaries.sort_by(|a, b| {
        b.status_5xx
            .cmp(&a.status_5xx)
            .then_with(|| b.requests.cmp(&a.requests))
            .then_with(|| a.domain.cmp(&b.domain))
    });

    Ok(inertia::render(
        "Dashboard",
        props! {
            fleetSummary => serde_json::json!({
                "total_servers": fleet_cards.len(),
                "ssh_servers": total_ssh,
                "s3_servers": total_s3,
                "http_only_servers": total_http_only,
                "s3_public_total_bytes": total_s3_public_bytes,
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
            domainSummaries => domain_summaries,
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
