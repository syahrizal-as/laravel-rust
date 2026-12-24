use std::collections::{BTreeSet, HashMap};

use laravel::auth::Authenticated;
use laravel::inertia::{self, Page, props};
use laravel::prelude::*;
use laravel::time::{SignedDuration, Timestamp};
use laravel::validation::{ValidRequest, invalid};
use serde::Serialize;

use crate::models::{AccessEvent, Alert, AuditLog, DomainEvent, ProbeResult, RbacPolicy, Server, ServerPolicy, User};
use crate::probes::security_scanner::{self, SecurityScanReport};

#[derive(Serialize)]
struct DiscoveredDomainOption {
    domain: String,
    server_label: String,
    source: String,
}

#[laravel::input]
#[validate(anyone)]
pub struct SecurityScanInput {
    #[validate(required, max_length(255))]
    pub domain: String,
    pub authorized: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ThreatKpiSummary {
    pub total_events: i64,
    pub critical_alerts: i64,
    pub auth_failures: i64,
    pub auth_success: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EvolutionBucket {
    pub label: String,
    pub critical: i64,
    pub warning: i64,
    pub info: i64,
    pub total: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BreakdownSlice {
    pub name: String,
    pub count: i64,
    pub color: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TopServerEvolutionRow {
    pub label: String,
    pub counts: Vec<i64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SecurityAlertRow {
    pub id: i64,
    pub server_id: i64,
    pub server_label: String,
    pub rule_code: String,
    pub category: String,
    pub title: String,
    pub reason_code: String,
    pub resource_key: String,
    pub evidence: serde_json::Value,
    pub severity: String,
    pub state: String,
    pub occurrence_count: i32,
    pub first_seen_at: Timestamp,
    pub last_seen_at: Timestamp,
    pub resolved_at: Option<Timestamp>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SecurityEventRow {
    pub id: String,
    pub source: String,
    pub kind: String,
    pub server_id: i64,
    pub server_label: String,
    pub domain: String,
    pub ip: Option<String>,
    pub path: Option<String>,
    pub user_ref: Option<String>,
    pub message: String,
    pub severity: String,
    pub occurred_at: Timestamp,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ThreatHuntingData {
    pub range: String,
    pub kpis: ThreatKpiSummary,
    pub bucket_labels: Vec<String>,
    pub evolution: Vec<EvolutionBucket>,
    pub category_breakdown: Vec<BreakdownSlice>,
    pub top_servers: Vec<BreakdownSlice>,
    pub top_server_evolution: Vec<TopServerEvolutionRow>,
    pub alerts: Vec<SecurityAlertRow>,
    pub events: Vec<SecurityEventRow>,
}

fn classify_rule_category(rule_code: &str) -> &'static str {
    match rule_code {
        "LOGIN_FAILED_BURST" | "SSH_BRUTEFORCE" | "FAIL2BAN_INACTIVE" => "SSH Brute Force",
        "APP_LOGIN_FAILED_BURST" | "APP_LOGIN_NEW_IP" => "App Auth & Login",
        "APP_EXCEPTION_NEW" | "APP_EXCEPTION_SPIKE" => "App Exceptions",
        "WEB_5XX_SPIKE" | "WEB_ERROR_LOG" | "WEB_LOG_MISSING" => "Web Logs & 5xx",
        "DB_PUBLIC_ANYWHERE" | "HOST_KEY_CHANGED" => "Security & Exposure",
        _ => "Infra & Availability",
    }
}

fn format_bucket_label_wib(unix_secs: i64, daily: bool) -> String {
    let wib_secs = unix_secs + 7 * 3600;
    let days_since_epoch = wib_secs.div_euclid(86400);
    let sec_of_day = wib_secs.rem_euclid(86400);
    if daily {
        // Civil date from days since 1970-01-01 (Howard Hinnant algorithm)
        let z = days_since_epoch + 719468;
        let era = z.div_euclid(146097);
        let doe = z - era * 146097;
        let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
        let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
        let mp = (5 * doy + 2) / 153;
        let d = doy - (153 * mp + 2) / 5 + 1;
        let m = if mp < 10 { mp + 3 } else { mp - 9 };
        format!("{d:02}/{m:02}")
    } else {
        let hour = sec_of_day / 3600;
        format!("{hour:02}:00")
    }
}

async fn build_threat_hunting_data(range: &str, workspace_ids: Option<&[i64]>) -> laravel::Result<ThreatHuntingData> {
    let (range_norm, total_hours, num_buckets, daily) = match range {
        "7d" => ("7d", 24_i64 * 7, 7_usize, true),
        "30d" => ("30d", 24_i64 * 30, 10_usize, true),
        _ => ("24h", 24_i64, 12_usize, false),
    };

    let now: Timestamp = laravel::now().into();
    let cutoff: Timestamp = (laravel::now() - SignedDuration::from_hours(total_hours)).into();
    let now_secs = now.as_second();
    let cutoff_secs = cutoff.as_second();
    let span_secs = (now_secs - cutoff_secs).max(1);
    let bucket_secs = (span_secs / num_buckets as i64).max(1);

    let mut servers = Server::query()
        .filter(Server::lifecycle_status.ne("retired"))
        .order_by(Server::label.asc())
        .get()
        .await?;
    if let Some(ids) = workspace_ids {
        servers.retain(|s| ids.contains(&s.id));
    }
    let server_map: HashMap<i64, String> = servers.iter().map(|s| (s.id, s.label.clone())).collect();

    let mut alerts_raw = Alert::query()
        .filter(Alert::last_seen_at.ge(cutoff.clone()))
        .order_by(Alert::last_seen_at.desc())
        .limit(150)
        .get()
        .await?;
    if let Some(ids) = workspace_ids {
        alerts_raw.retain(|a| ids.contains(&a.server_id));
    }

    let mut domain_events_raw = DomainEvent::query()
        .filter(DomainEvent::received_at.ge(cutoff.clone()))
        .order_by(DomainEvent::occurred_at.desc())
        .limit(300)
        .get()
        .await?;
    if let Some(ids) = workspace_ids {
        domain_events_raw.retain(|e| ids.contains(&e.server_id));
    }

    let mut access_events_raw = AccessEvent::query()
        .filter(AccessEvent::created_at.ge(cutoff.clone()))
        .order_by(AccessEvent::created_at.desc())
        .limit(150)
        .get()
        .await?;
    if let Some(ids) = workspace_ids {
        access_events_raw.retain(|e| ids.contains(&e.server_id));
    }

    // Pull SSH failed_recent from latest probes per active server
    let mut ssh_failed_recent: i64 = 0;
    for srv in &servers {
        if let Some(probe) = ProbeResult::query()
            .filter(ProbeResult::server_id.eq(srv.id) & ProbeResult::observed_at.ge(cutoff.clone()))
            .order_by(ProbeResult::observed_at.desc())
            .first()
            .await?
        {
            if let Some(failed) = probe
                .metrics
                .get("ssh_auth_summary")
                .and_then(|v| v.get("failed_recent"))
                .and_then(|v| v.as_i64())
            {
                ssh_failed_recent += failed;
            }
        }
    }

    let mut bucket_labels = Vec::with_capacity(num_buckets);
    let mut evolution: Vec<EvolutionBucket> = Vec::with_capacity(num_buckets);
    for i in 0..num_buckets {
        let b_start = cutoff_secs + (i as i64) * bucket_secs;
        let label = format_bucket_label_wib(b_start, daily);
        bucket_labels.push(label.clone());
        evolution.push(EvolutionBucket {
            label,
            critical: 0,
            warning: 0,
            info: 0,
            total: 0,
        });
    }

    let bucket_index = |ts_secs: i64| -> usize {
        let rel = (ts_secs - cutoff_secs).clamp(0, span_secs - 1);
        ((rel / bucket_secs) as usize).min(num_buckets - 1)
    };

    let mut cat_counts: HashMap<&'static str, i64> = HashMap::new();
    let mut server_counts: HashMap<i64, i64> = HashMap::new();
    let mut server_buckets: HashMap<i64, Vec<i64>> = HashMap::new();

    let mut critical_alerts = 0_i64;
    let mut alert_rows = Vec::with_capacity(alerts_raw.len());
    for a in &alerts_raw {
        if a.severity == "critical" && a.state == "open" {
            critical_alerts += 1;
        }
        let b = bucket_index(a.last_seen_at.as_second());
        match a.severity.as_str() {
            "critical" => evolution[b].critical += 1,
            "warning" => evolution[b].warning += 1,
            _ => evolution[b].info += 1,
        }
        evolution[b].total += 1;

        let cat = classify_rule_category(&a.rule_code);
        *cat_counts.entry(cat).or_insert(0) += 1;
        *server_counts.entry(a.server_id).or_insert(0) += 1;
        server_buckets
            .entry(a.server_id)
            .or_insert_with(|| vec![0; num_buckets])[b] += 1;

        alert_rows.push(SecurityAlertRow {
            id: a.id,
            server_id: a.server_id,
            server_label: server_map
                .get(&a.server_id)
                .cloned()
                .unwrap_or_else(|| format!("server#{}", a.server_id)),
            rule_code: a.rule_code.clone(),
            category: cat.to_owned(),
            title: a.title.clone(),
            reason_code: a.reason_code.clone(),
            resource_key: a.resource_key.clone(),
            evidence: a.evidence.clone(),
            severity: a.severity.clone(),
            state: a.state.clone(),
            occurrence_count: a.occurrence_count,
            first_seen_at: a.first_seen_at.clone(),
            last_seen_at: a.last_seen_at.clone(),
            resolved_at: a.resolved_at.clone(),
        });
    }

    let mut auth_failures = ssh_failed_recent;
    let mut auth_success = 0_i64;
    let mut event_rows: Vec<SecurityEventRow> = Vec::with_capacity(domain_events_raw.len() + access_events_raw.len());

    for ev in &domain_events_raw {
        let b = bucket_index(ev.occurred_at.as_second());
        let sev = ev.severity.as_deref().unwrap_or(match ev.kind.as_str() {
            "login_failed" => "warning",
            "exception" => "critical",
            _ => "info",
        });
        match sev {
            "critical" | "error" => evolution[b].critical += 1,
            "warning" | "warn" => evolution[b].warning += 1,
            _ => evolution[b].info += 1,
        }
        evolution[b].total += 1;

        let cat = match ev.kind.as_str() {
            "login_failed" => {
                auth_failures += 1;
                "App Auth & Login"
            }
            "login_success" => {
                auth_success += 1;
                "App Auth & Login"
            }
            "exception" => "App Exceptions",
            _ => "App Events",
        };
        *cat_counts.entry(cat).or_insert(0) += 1;
        *server_counts.entry(ev.server_id).or_insert(0) += 1;
        server_buckets
            .entry(ev.server_id)
            .or_insert_with(|| vec![0; num_buckets])[b] += 1;

        event_rows.push(SecurityEventRow {
            id: format!("dom-{}", ev.id),
            source: "app".to_owned(),
            kind: ev.kind.clone(),
            server_id: ev.server_id,
            server_label: server_map
                .get(&ev.server_id)
                .cloned()
                .unwrap_or_else(|| format!("server#{}", ev.server_id)),
            domain: ev.domain.clone(),
            ip: ev.ip.clone(),
            path: ev.path.clone(),
            user_ref: ev.user_ref.clone(),
            message: ev
                .message
                .clone()
                .or_else(|| ev.path.clone())
                .unwrap_or_else(|| ev.kind.clone()),
            severity: sev.to_owned(),
            occurred_at: ev.occurred_at.clone(),
        });
    }

    for ae in &access_events_raw {
        let b = bucket_index(ae.created_at.as_second());
        let sev = if ae.result == "failed" { "warning" } else { "info" };
        if sev == "warning" {
            evolution[b].warning += 1;
        } else {
            evolution[b].info += 1;
        }
        evolution[b].total += 1;
        *cat_counts.entry("UFW / Access Control").or_insert(0) += 1;
        *server_counts.entry(ae.server_id).or_insert(0) += 1;
        server_buckets
            .entry(ae.server_id)
            .or_insert_with(|| vec![0; num_buckets])[b] += 1;

        event_rows.push(SecurityEventRow {
            id: format!("acc-{}", ae.id),
            source: "access".to_owned(),
            kind: ae.action.clone(),
            server_id: ae.server_id,
            server_label: server_map
                .get(&ae.server_id)
                .cloned()
                .unwrap_or_else(|| format!("server#{}", ae.server_id)),
            domain: ae
                .port
                .map(|p| format!("port:{p}"))
                .unwrap_or_else(|| "firewall".to_owned()),
            ip: Some(ae.ip.clone()),
            path: None,
            user_ref: None,
            message: format!("{} {} ({})", ae.action, ae.ip, ae.result),
            severity: sev.to_owned(),
            occurred_at: ae.created_at.clone(),
        });
    }

    if ssh_failed_recent > 0 {
        *cat_counts.entry("SSH Brute Force").or_insert(0) += ssh_failed_recent;
    }

    event_rows.sort_by(|a, b| b.occurred_at.cmp(&a.occurred_at));
    event_rows.truncate(200);

    let palette = ["#0ea5e9", "#6366f1", "#f59e0b", "#10b981", "#f43f5e", "#8b5cf6"];
    let mut cat_vec: Vec<(&'static str, i64)> = cat_counts.into_iter().collect();
    cat_vec.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(b.0)));
    let category_breakdown = cat_vec
        .into_iter()
        .take(6)
        .enumerate()
        .map(|(idx, (name, count))| BreakdownSlice {
            name: name.to_owned(),
            count,
            color: palette[idx % palette.len()].to_owned(),
        })
        .collect();

    let mut srv_vec: Vec<(i64, i64)> = server_counts.into_iter().collect();
    srv_vec.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
    let top_5: Vec<(i64, i64)> = srv_vec.into_iter().take(5).collect();

    let top_servers = top_5
        .iter()
        .enumerate()
        .map(|(idx, (sid, count))| BreakdownSlice {
            name: server_map.get(sid).cloned().unwrap_or_else(|| format!("server#{sid}")),
            count: *count,
            color: palette[idx % palette.len()].to_owned(),
        })
        .collect();

    let top_server_evolution = top_5
        .iter()
        .map(|(sid, _)| TopServerEvolutionRow {
            label: server_map.get(sid).cloned().unwrap_or_else(|| format!("server#{sid}")),
            counts: server_buckets.get(sid).cloned().unwrap_or_else(|| vec![0; num_buckets]),
        })
        .collect();

    let total_events =
        (alerts_raw.len() + domain_events_raw.len() + access_events_raw.len()) as i64 + ssh_failed_recent;

    Ok(ThreatHuntingData {
        range: range_norm.to_owned(),
        kpis: ThreatKpiSummary {
            total_events,
            critical_alerts,
            auth_failures,
            auth_success,
        },
        bucket_labels,
        evolution,
        category_breakdown,
        top_servers,
        top_server_evolution,
        alerts: alert_rows,
        events: event_rows,
    })
}

#[laravel::query]
pub struct SecurityPostureQuery {
    pub range: Option<String>,
}

pub async fn show_public(Query(query): Query<SecurityPostureQuery>, request: Request) -> laravel::Result<Page> {
    let user: Option<User> = request.user().await?;
    if let Some(u) = user
        && u.authorize(RbacPolicy::view_dashboard, ()).await.is_ok()
    {
        let range = query.range.as_deref().unwrap_or("24h");
        let workspace_ids = u.filter_server_ids().await?;
        let threat_hunting = build_threat_hunting_data(range, workspace_ids.as_deref()).await?;
        return Ok(inertia::render(
            "SecurityPosture",
            props! {
                threatHunting => Some(threat_hunting),
            },
        ));
    }

    Ok(inertia::render("SecurityPosture", props! {}))
}

async fn collect_discovered_domains(workspace_ids: Option<&[i64]>) -> laravel::Result<Vec<DiscoveredDomainOption>> {
    let mut servers = Server::query()
        .filter(Server::lifecycle_status.ne("retired"))
        .order_by(Server::label.asc())
        .get()
        .await?;
    if let Some(ids) = workspace_ids {
        servers.retain(|s| ids.contains(&s.id));
    }

    let mut seen = BTreeSet::new();
    let mut options = Vec::new();

    for server in servers {
        if let Some(arr) = server.public_domains.as_array() {
            for val in arr {
                if let Some(d) = val.as_str().map(str::trim).filter(|s| !s.is_empty())
                    && seen.insert(d.to_lowercase())
                {
                    options.push(DiscoveredDomainOption {
                        domain: d.to_lowercase(),
                        server_label: server.label.clone(),
                        source: "configured".to_owned(),
                    });
                }
            }
        }

        let latest_ssh = ProbeResult::query()
            .filter(ProbeResult::server_id.eq(server.id) & ProbeResult::status.eq("success"))
            .order_by(ProbeResult::observed_at.desc())
            .limit(5)
            .get()
            .await?
            .into_iter()
            .find(|p| p.metrics.get("domains").is_some());

        if let Some(probe) = latest_ssh
            && let Some(arr) = probe.metrics["domains"].as_array()
        {
            for item in arr {
                let enabled = item["enabled"].as_bool().unwrap_or(true);
                if !enabled {
                    continue;
                }
                if let Some(d) = item["domain"].as_str().map(str::trim).filter(|s| !s.is_empty())
                    && seen.insert(d.to_lowercase())
                {
                    options.push(DiscoveredDomainOption {
                        domain: d.to_lowercase(),
                        server_label: server.label.clone(),
                        source: item["source"].as_str().unwrap_or("server").to_owned(),
                    });
                }
            }
        }
    }

    Ok(options)
}

pub async fn index(Authenticated(user): Authenticated<User>) -> laravel::Result<Page> {
    user.authorize(ServerPolicy::view_any, ()).await?;
    let workspace_ids = user.filter_server_ids().await?;
    let discovered_domains = collect_discovered_domains(workspace_ids.as_deref()).await?;

    Ok(inertia::render(
        "SecurityScanner/Index",
        props! {
            discoveredDomains => discovered_domains,
            scanResult => Option::<SecurityScanReport>::None,
        },
    ))
}

pub async fn scan(
    Authenticated(user): Authenticated<User>,
    input: ValidRequest<SecurityScanInput>,
) -> laravel::Result<Page> {
    user.authorize(ServerPolicy::view_any, ()).await?;

    if !input.authorized {
        invalid!(authorized => "Confirm that you own or are authorized to scan this domain.");
    }

    let domain = match security_scanner::normalize_and_validate_domain(&input.domain) {
        Ok(d) => d,
        Err(msg) => {
            invalid!(domain => msg);
        }
    };

    let ip = input.request().ip().to_string();
    let report = security_scanner::scan_domain(&domain).await;

    AuditLog::record(
        Some(user.id),
        "security_scanner.scanned",
        "domain",
        Some(domain.clone()),
        Some(serde_json::json!({
            "score": report.score,
            "band": report.band,
            "findings_count": report.findings.len(),
            "duration_ms": report.duration_ms,
        })),
        Some(ip),
    )
    .await?;

    let workspace_ids = user.filter_server_ids().await?;
    let discovered_domains = collect_discovered_domains(workspace_ids.as_deref()).await?;

    Ok(inertia::render(
        "SecurityScanner/Index",
        props! {
            discoveredDomains => discovered_domains,
            scanResult => Some(report),
        },
    ))
}
