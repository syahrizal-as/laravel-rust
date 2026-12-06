use std::collections::BTreeSet;

use laravel::auth::Authenticated;
use laravel::inertia::{self, Page, props};
use laravel::prelude::*;
use laravel::validation::{ValidRequest, invalid};
use serde::Serialize;

use crate::models::{AuditLog, ProbeResult, Server, ServerPolicy, User};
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

pub async fn show_public() -> laravel::Result<Page> {
    Ok(inertia::render("SecurityPosture", props! {}))
}

async fn collect_discovered_domains() -> laravel::Result<Vec<DiscoveredDomainOption>> {
    let servers = Server::query()
        .filter(Server::lifecycle_status.ne("retired"))
        .order_by(Server::label.asc())
        .get()
        .await?;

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
    let discovered_domains = collect_discovered_domains().await?;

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

    let discovered_domains = collect_discovered_domains().await?;

    Ok(inertia::render(
        "SecurityScanner/Index",
        props! {
            discoveredDomains => discovered_domains,
            scanResult => Some(report),
        },
    ))
}
