use std::collections::{HashMap, HashSet};
use std::net::IpAddr;
use std::sync::OnceLock;

use laravel::http::client;
use laravel::prelude::*;
use serde::{Deserialize, Serialize};
use tokio::sync::RwLock;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GeoIpInfo {
    pub country_code: String,
    pub country: String,
    pub isp: Option<String>,
}

static GEOIP_CACHE: OnceLock<RwLock<HashMap<String, GeoIpInfo>>> = OnceLock::new();

fn cache() -> &'static RwLock<HashMap<String, GeoIpInfo>> {
    GEOIP_CACHE.get_or_init(|| RwLock::new(HashMap::new()))
}

fn is_public_ip(ip_str: &str) -> bool {
    let Ok(ip) = ip_str.trim().parse::<IpAddr>() else {
        return false;
    };
    match ip {
        IpAddr::V4(v4) => {
            !v4.is_private()
                && !v4.is_loopback()
                && !v4.is_link_local()
                && !v4.is_broadcast()
                && !v4.is_documentation()
                && !v4.is_unspecified()
        }
        IpAddr::V6(v6) => {
            !v6.is_loopback() && !v6.is_unspecified() && !v6.is_unique_local() && !v6.is_unicast_link_local()
        }
    }
}

async fn fetch_geoip_batch(ips: &[String]) -> HashMap<String, GeoIpInfo> {
    let mut resolved = HashMap::new();
    if ips.is_empty() {
        return resolved;
    }

    let Ok(res) = client::post("http://ip-api.com/batch?fields=status,query,country,countryCode,isp")
        .json(serde_json::json!(ips))
        .timeout(5.seconds())
        .await
    else {
        return resolved;
    };

    if !res.status().is_success() {
        return resolved;
    }

    let Ok(items) = res.json::<Vec<serde_json::Value>>() else {
        return resolved;
    };

    for item in items {
        if item["status"].as_str() != Some("success") {
            continue;
        }
        let Some(query) = item["query"].as_str().map(str::trim).filter(|s| !s.is_empty()) else {
            continue;
        };
        let Some(country_code) = item["countryCode"].as_str().map(|s| s.trim().to_uppercase()) else {
            continue;
        };
        let Some(country) = item["country"].as_str().map(str::trim).filter(|s| !s.is_empty()) else {
            continue;
        };
        let isp = item["isp"]
            .as_str()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_owned);

        resolved.insert(
            query.to_owned(),
            GeoIpInfo {
                country_code,
                country: country.to_owned(),
                isp,
            },
        );
    }

    resolved
}

/// Resolves GeoIP metadata for a set of IP addresses using an in-memory cache
/// and single-request batch lookup via ip-api.com (up to 100 IPs per batch).
pub async fn resolve_many<I, S>(ips: I) -> HashMap<String, GeoIpInfo>
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    let unique: Vec<String> = ips
        .into_iter()
        .map(|s| s.as_ref().trim().to_owned())
        .filter(|s| !s.is_empty() && is_public_ip(s))
        .collect::<HashSet<_>>()
        .into_iter()
        .collect();

    if unique.is_empty() {
        return HashMap::new();
    }

    let mut result = HashMap::new();
    let mut missing = Vec::new();

    {
        let guard = cache().read().await;
        for ip in &unique {
            if let Some(info) = guard.get(ip) {
                result.insert(ip.clone(), info.clone());
            } else {
                missing.push(ip.clone());
            }
        }
    }

    if missing.is_empty() {
        return result;
    }

    missing.truncate(100);
    let fetched = fetch_geoip_batch(&missing).await;

    if !fetched.is_empty() {
        let mut guard = cache().write().await;
        for (ip, info) in fetched {
            result.insert(ip.clone(), info.clone());
            guard.insert(ip, info);
        }
    }

    result
}
