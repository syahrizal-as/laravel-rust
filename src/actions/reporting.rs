use laravel::db;
use serde::Serialize;

use crate::models::{Alert, ProbeResult, Server};
use crate::probes::cloudflare::{self, CloudflareSummary};
use crate::probes::ssh::SshAttackerIp;

#[derive(Debug, Clone, Serialize)]
pub struct WeeklyServerReportRow {
    pub server_id: i64,
    pub label: String,
    pub hostname: String,
    pub lifecycle_status: String,
    pub probes_7d: usize,
    pub probes_success_7d: usize,
    pub probes_failed_7d: usize,
    pub coverage_percent_7d: Option<f64>,
    pub avg_cpu_load_1m: Option<f64>,
    pub avg_ram_used_pct: Option<f64>,
    pub latest_disk_pct: Option<f64>,
    pub alerts_opened_7d: usize,
    pub alerts_resolved_7d: usize,
    pub fail2ban_snapshot: String,
    pub fail2ban_cumulative_since_start: Option<u64>,
    pub fail2ban_banned_ips: Vec<String>,
    pub ssh_failed_sources: Vec<SshAttackerIp>,
}

#[derive(Debug, Clone, Serialize)]
pub struct WeeklyReportPayload {
    pub window_days: i64,
    pub generated_at: String,
    pub servers: Vec<WeeklyServerReportRow>,
    pub cloudflare: Option<CloudflareSummary>,
}

pub async fn build_weekly_report() -> laravel::Result<WeeklyReportPayload> {
    let now: laravel::time::Timestamp = laravel::now().into();
    let window_start: laravel::time::Timestamp =
        (laravel::now() - laravel::time::SignedDuration::from_hours(24 * 7)).into();

    // S3 buckets have no host metrics (RAM/disk/fail2ban), so they don't belong in the per-host weekly report.
    let servers = Server::query()
        .filter(Server::collector_type.ne("s3"))
        .order_by(Server::label.asc())
        .get()
        .await?;
    let mut rows = Vec::with_capacity(servers.len());

    for server in servers {
        let probes_7d = ProbeResult::query()
            .filter(ProbeResult::server_id.eq(server.id) & ProbeResult::observed_at.ge(window_start))
            .get()
            .await?;

        let probes_count = probes_7d.len();
        let probes_success = probes_7d.iter().filter(|p| p.status == "success").count();
        let probes_failed = probes_count.saturating_sub(probes_success);
        let coverage_percent_7d = if server.is_retired() || probes_count == 0 {
            None
        } else {
            Some(((probes_success as f64) / (probes_count as f64)) * 100.0)
        };

        let cpu_samples: Vec<f64> = probes_7d
            .iter()
            .filter_map(|p| p.metrics["load_avg"]["one"].as_f64())
            .collect();
        let avg_cpu_load_1m = if cpu_samples.is_empty() {
            None
        } else {
            Some(cpu_samples.iter().sum::<f64>() / (cpu_samples.len() as f64))
        };

        let ram_samples: Vec<f64> = probes_7d
            .iter()
            .filter_map(|p| {
                let total = p.metrics["memory"]["total_mb"].as_f64()?;
                let avail = p.metrics["memory"]["available_mb"].as_f64()?;
                if total > 0.0 {
                    Some(((total - avail) / total) * 100.0)
                } else {
                    None
                }
            })
            .collect();
        let avg_ram_used_pct = if ram_samples.is_empty() {
            None
        } else {
            Some(ram_samples.iter().sum::<f64>() / (ram_samples.len() as f64))
        };

        let alerts_7d = Alert::query()
            .filter(Alert::server_id.eq(server.id) & Alert::first_seen_at.ge(window_start))
            .get()
            .await?;
        let alerts_opened_7d = alerts_7d.len();
        let alerts_resolved_7d = alerts_7d.iter().filter(|a| a.state == "resolved").count();

        let latest_ssh = probes_7d
            .iter()
            .filter(|p| p.status == "success" && p.metrics.get("fail2ban").is_some())
            .max_by_key(|p| p.observed_at);

        let latest_disk_pct = latest_ssh
            .and_then(|p| p.metrics["disks"].as_array())
            .and_then(|arr| arr.first())
            .and_then(|d| d["usage_percent"].as_f64());

        let (fail2ban_snapshot, fail2ban_cumulative_since_start, fail2ban_banned_ips) = match latest_ssh {
            Some(probe) if !probe.metrics["fail2ban"].is_null() => {
                let active = probe.metrics["fail2ban"]["active"].as_bool().unwrap_or(false);
                let total = probe.metrics["fail2ban"]["total_banned_since_start"].as_u64();
                let banned_ips = serde_json::from_value::<Vec<String>>(probe.metrics["fail2ban"]["banned_ips"].clone())
                    .unwrap_or_default();
                (if active { "active" } else { "inactive" }.to_owned(), total, banned_ips)
            }
            _ => ("unavailable".to_owned(), None, Vec::new()),
        };

        let ssh_failed_sources = latest_ssh
            .and_then(|probe| {
                serde_json::from_value::<Vec<SshAttackerIp>>(
                    probe.metrics["ssh_auth_summary"]["failed_sources"].clone(),
                )
                .ok()
            })
            .unwrap_or_default();

        rows.push(WeeklyServerReportRow {
            server_id: server.id,
            label: server.label,
            hostname: server.hostname,
            lifecycle_status: server.lifecycle_status,
            probes_7d: probes_count,
            probes_success_7d: probes_success,
            probes_failed_7d: probes_failed,
            coverage_percent_7d,
            avg_cpu_load_1m,
            avg_ram_used_pct,
            latest_disk_pct,
            alerts_opened_7d,
            alerts_resolved_7d,
            fail2ban_snapshot,
            fail2ban_cumulative_since_start,
            fail2ban_banned_ips,
            ssh_failed_sources,
        });
    }

    let cf_zone = std::env::var("CLOUDFLARE_ZONE_ID").unwrap_or_default();
    let cf_token = std::env::var("CLOUDFLARE_API_TOKEN").ok();
    let cloudflare = if cf_zone.trim().is_empty() {
        None
    } else {
        Some(cloudflare::fetch_zone_summary(cf_zone.trim(), cf_token.as_deref()).await)
    };

    Ok(WeeklyReportPayload {
        window_days: 7,
        generated_at: now.to_string(),
        servers: rows,
        cloudflare,
    })
}

pub async fn prune_old_probe_results(days: i64) -> laravel::Result<u64> {
    let cutoff = laravel::now() - laravel::time::SignedDuration::from_hours(24 * days);
    let deleted = db::query!("DELETE FROM probe_results WHERE observed_at < {cutoff}")
        .delete()
        .await?;

    Ok(deleted)
}
