use std::collections::HashMap;

use laravel::auth::Authenticated;
use laravel::inertia::{self, Page, props};
use laravel::prelude::*;
use serde::Serialize;

use crate::geoip;
use crate::models::{AuditLog, RbacPolicy, User};

#[derive(Serialize)]
struct ActorInfo {
    name: String,
    email: String,
}

#[laravel::query]
pub struct AuditLogFilters {
    pub action: Option<String>,
    pub target_type: Option<String>,
}

pub async fn index(
    Authenticated(user): Authenticated<User>,
    Query(filters): Query<AuditLogFilters>,
) -> laravel::Result<Page> {
    user.authorize(RbacPolicy::view_audit_logs, ()).await?;

    let mut query = AuditLog::query().order_by(AuditLog::created_at.desc());

    if let Some(action) = filters.action.as_deref().filter(|s| !s.trim().is_empty()) {
        query = query.filter(AuditLog::action.like(&format!("%{}%", action.trim())));
    }

    if let Some(target_type) = filters.target_type.as_deref().filter(|s| !s.trim().is_empty()) {
        query = query.filter(AuditLog::target_type.eq(target_type.trim()));
    }

    let logs = query.limit(100).get().await?;

    let users = User::query().get().await?;
    let actors: HashMap<String, ActorInfo> = users
        .into_iter()
        .map(|u| {
            (
                u.id.to_string(),
                ActorInfo {
                    name: u.name,
                    email: u.email,
                },
            )
        })
        .collect();

    let ips: Vec<String> = logs.iter().filter_map(|l| l.ip_address.clone()).collect();
    let ip_geo = geoip::resolve_many(ips).await;

    Ok(inertia::render(
        "AuditLogs/Index",
        props! {
            logs,
            actors,
            ipGeo => ip_geo,
            filters => serde_json::json!({
                "action": filters.action,
                "target_type": filters.target_type,
            }),
        },
    ))
}
