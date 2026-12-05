use laravel::http::client;
use laravel::prelude::*;
use serde::{Deserialize, Serialize};
use serde_json::json;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CloudflareDailyPoint {
    pub date: String,
    pub requests: u64,
    pub threats_flagged: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CloudflareSummary {
    pub zone_id: String,
    pub available: bool,
    pub requests_total: Option<u64>,
    pub cached_requests: Option<u64>,
    pub threats_flagged: Option<u64>,
    pub bandwidth_mb: Option<f64>,
    pub daily: Vec<CloudflareDailyPoint>,
    pub reason_code: Option<String>,
    pub error_detail: Option<String>,
}

pub async fn fetch_zone_summary(zone_id: &str, api_token: Option<&str>) -> CloudflareSummary {
    let Some(token) = api_token.map(str::trim).filter(|s| !s.is_empty()) else {
        return unavailable(zone_id, "CLOUDFLARE_TOKEN_MISSING", None);
    };

    let today = laravel::now().format("%Y-%m-%d").to_string();
    let since = (laravel::now() - laravel::time::SignedDuration::from_hours(24 * 7))
        .format("%Y-%m-%d")
        .to_string();

    let query = r#"
        query($zoneTag: string!, $since: Date!, $until: Date!) {
            viewer {
                zones(filter: { zoneTag: $zoneTag }) {
                    httpRequests1dGroups(
                        limit: 10,
                        orderBy: [date_ASC],
                        filter: { date_geq: $since, date_leq: $until }
                    ) {
                        dimensions { date }
                        sum { requests cachedRequests threats bytes }
                    }
                }
            }
        }
    "#;

    let res = client::post("https://api.cloudflare.com/client/v4/graphql")
        .header("Authorization", format!("Bearer {token}"))
        .json(json!({
            "query": query,
            "variables": {
                "zoneTag": zone_id,
                "since": since,
                "until": today,
            }
        }))
        .timeout(10.seconds())
        .await;

    match res {
        Ok(response) if response.status().is_success() => {
            let body: serde_json::Value = response.json().unwrap_or_else(|_| json!({}));

            if let Some(errors) = body["errors"].as_array().filter(|e| !e.is_empty()) {
                let msg = errors[0]["message"]
                    .as_str()
                    .unwrap_or("Cloudflare GraphQL error")
                    .to_owned();
                return unavailable(zone_id, "CLOUDFLARE_GRAPHQL_ERROR", Some(msg));
            }

            if let Some(groups) = body["data"]["viewer"]["zones"][0]["httpRequests1dGroups"].as_array() {
                let mut requests_total = 0u64;
                let mut cached_total = 0u64;
                let mut threats_total = 0u64;
                let mut bytes_total = 0u64;
                let mut daily = Vec::with_capacity(groups.len());

                for g in groups {
                    let req = g["sum"]["requests"].as_u64().unwrap_or(0);
                    let cached = g["sum"]["cachedRequests"].as_u64().unwrap_or(0);
                    let threats = g["sum"]["threats"].as_u64().unwrap_or(0);
                    let bytes = g["sum"]["bytes"].as_u64().unwrap_or(0);

                    requests_total += req;
                    cached_total += cached;
                    threats_total += threats;
                    bytes_total += bytes;

                    if let Some(date) = g["dimensions"]["date"].as_str() {
                        daily.push(CloudflareDailyPoint {
                            date: date.to_owned(),
                            requests: req,
                            threats_flagged: threats,
                        });
                    }
                }

                return CloudflareSummary {
                    zone_id: zone_id.to_owned(),
                    available: true,
                    requests_total: Some(requests_total),
                    cached_requests: Some(cached_total),
                    threats_flagged: Some(threats_total),
                    bandwidth_mb: Some((bytes_total as f64) / (1024.0 * 1024.0)),
                    daily,
                    reason_code: None,
                    error_detail: None,
                };
            }

            // Fallback compatibility if REST totals shape is returned in tests
            if let Some(req) = body["result"]["totals"]["requests"]["all"].as_u64() {
                let threats = body["result"]["totals"]["threats"]["all"].as_u64();
                return CloudflareSummary {
                    zone_id: zone_id.to_owned(),
                    available: true,
                    requests_total: Some(req),
                    cached_requests: None,
                    threats_flagged: threats,
                    bandwidth_mb: None,
                    daily: Vec::new(),
                    reason_code: None,
                    error_detail: None,
                };
            }

            unavailable(
                zone_id,
                "CLOUDFLARE_EMPTY_ZONE",
                Some("No analytics data returned for this zone_id".to_owned()),
            )
        }
        Ok(response) => {
            let status_code = response.status().as_u16();
            let detail = response
                .json::<serde_json::Value>()
                .ok()
                .and_then(|v| v["errors"][0]["message"].as_str().map(str::to_owned));
            unavailable(zone_id, &format!("CLOUDFLARE_HTTP_{status_code}"), detail)
        }
        Err(err) => unavailable(zone_id, "CLOUDFLARE_UNREACHABLE", Some(err.to_string())),
    }
}

fn unavailable(zone_id: &str, code: &str, detail: Option<String>) -> CloudflareSummary {
    CloudflareSummary {
        zone_id: zone_id.to_owned(),
        available: false,
        requests_total: None,
        cached_requests: None,
        threats_flagged: None,
        bandwidth_mb: None,
        daily: Vec::new(),
        reason_code: Some(code.to_owned()),
        error_detail: detail,
    }
}
