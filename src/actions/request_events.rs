use std::net::IpAddr;

use laravel::db;
use laravel::model::row;
use laravel::time::{SignedDuration, Timestamp};
use serde::Deserialize;
use serde_json::Value;

use crate::geolite;
use crate::models::RawRequestEvent;
use crate::sanitization::sanitize_probe_text;

const MAX_REQUESTS_PER_SNAPSHOT: usize = 200;
const METHODS: [&str; 7] = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"];

#[derive(Debug)]
pub struct RecentRequest {
    domain: String,
    ip: IpAddr,
    path: String,
    method: String,
    status: i16,
    user_agent: Option<String>,
    occurred_at: Timestamp,
}

#[derive(Deserialize)]
struct ReportedRequest {
    ip: IpAddr,
    path: String,
    method: String,
    status: i16,
    user_agent: Option<String>,
    ts: i64,
}

/// Moves the individual requests out of a collector snapshot, so visitor IPs never
/// reach `probe_results`, which outlives the retention of `raw_request_events`.
pub fn take_recent_requests(metrics: &mut Value) -> Vec<RecentRequest> {
    let Some(domains) = metrics.get_mut("web_domains").and_then(Value::as_array_mut) else {
        return Vec::new();
    };

    let mut requests = Vec::new();
    for entry in domains {
        let Some(Value::Array(reported)) = entry
            .as_object_mut()
            .and_then(|fields| fields.remove("recent_requests"))
        else {
            continue;
        };
        let domain = clean_text(entry["domain"].as_str().unwrap_or_default(), 240);
        requests.extend(
            reported
                .into_iter()
                .filter_map(|request| parse_request(&domain, request)),
        );
    }
    requests.truncate(MAX_REQUESTS_PER_SNAPSHOT);
    requests
}

pub async fn record_recent_requests(server_id: i64, requests: Vec<RecentRequest>) -> laravel::Result<()> {
    if requests.is_empty() {
        return Ok(());
    }

    let databases = geolite::databases();
    let received_at: Timestamp = laravel::now().into();
    let rows = requests.into_iter().map(|request| {
        let origin = databases.origin_of(request.ip);
        row!(RawRequestEvent {
            server_id: server_id,
            domain: request.domain,
            ip: request.ip.to_string(),
            path: request.path,
            method: request.method,
            status: request.status,
            user_agent: request.user_agent,
            country_code: origin.country_code,
            asn_number: origin.asn_number,
            asn_org: origin.asn_org.map(|org| clean_text(&org, 240)),
            verdict: verdict_for(request.status),
            occurred_at: request.occurred_at,
            received_at: received_at,
        })
    });
    RawRequestEvent::insert(rows).await?;

    Ok(())
}

pub async fn prune_request_events(hours: i64) -> laravel::Result<u64> {
    let cutoff: Timestamp = (laravel::now() - SignedDuration::from_hours(hours)).into();

    db::query!("DELETE FROM raw_request_events WHERE received_at < {cutoff}")
        .delete()
        .await
}

fn parse_request(domain: &str, reported: Value) -> Option<RecentRequest> {
    let request: ReportedRequest = serde_json::from_value(reported).ok()?;
    let occurred_at = Timestamp::from_second(request.ts).ok()?;
    let now = laravel::now();
    let earliest: Timestamp = (now.clone() - SignedDuration::from_hours(24)).into();
    let latest: Timestamp = (now + SignedDuration::from_mins(5)).into();
    let path = clean_text(request.path.split('?').next().unwrap_or_default(), 240);

    let is_valid = METHODS.contains(&request.method.as_str())
        && (100..=599).contains(&request.status)
        && (earliest..=latest).contains(&occurred_at)
        && !domain.is_empty()
        && !path.is_empty();

    is_valid.then(|| RecentRequest {
        domain: domain.to_owned(),
        ip: request.ip.to_canonical(),
        path,
        method: request.method,
        status: request.status,
        user_agent: request
            .user_agent
            .map(|agent| clean_text(&agent, 200))
            .filter(|agent| !agent.is_empty()),
        occurred_at,
    })
}

/// "blocked" needs an active WAF, so status codes alone never produce it.
fn verdict_for(status: i16) -> &'static str {
    match status {
        403 | 429 => "checked",
        _ => "logged",
    }
}

fn clean_text(text: &str, max_bytes: usize) -> String {
    let printable: String = text.chars().filter(|c| !c.is_control()).collect();
    sanitize_probe_text(&printable, max_bytes, 1)
}
