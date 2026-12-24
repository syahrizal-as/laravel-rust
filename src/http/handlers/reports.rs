use laravel::auth::Authenticated;
use laravel::inertia::{self, Page, props};
use laravel::prelude::*;

use crate::actions::build_weekly_report;
use crate::geoip;
use crate::models::{RbacPolicy, User};

pub async fn weekly(Authenticated(user): Authenticated<User>) -> laravel::Result<Page> {
    user.authorize(RbacPolicy::view_reports, ()).await?;

    let mut report = build_weekly_report().await?;
    if let Some(workspace_ids) = user.filter_server_ids().await? {
        report.servers.retain(|row| workspace_ids.contains(&row.server_id));
    }
    let mut all_ips: Vec<String> = Vec::new();
    for row in &report.servers {
        all_ips.extend(row.fail2ban_banned_ips.iter().cloned());
        all_ips.extend(row.ssh_failed_sources.iter().map(|s| s.ip.clone()));
    }
    let ip_geo = geoip::resolve_many(all_ips).await;

    Ok(inertia::render(
        "Reports/Weekly",
        props! {
            report,
            ipGeo => ip_geo,
        },
    ))
}
