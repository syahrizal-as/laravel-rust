use laravel::auth::Authenticated;
use laravel::inertia::{self, Page, props};
use laravel::prelude::*;

use crate::models::{Alert, AlertAcknowledgement, AlertOccurrence, AlertPolicy, NotificationDelivery, Server, User};

#[laravel::query]
pub struct AlertFilters {
    pub state: Option<String>,
    pub severity: Option<String>,
    pub server_id: Option<i64>,
    pub rule_code: Option<String>,
}

pub async fn index(
    Authenticated(user): Authenticated<User>,
    Query(filters): Query<AlertFilters>,
) -> laravel::Result<Page> {
    user.authorize(AlertPolicy::view_any, ()).await?;

    let mut query = Alert::query().order_by(Alert::last_seen_at.desc());

    if let Some(state) = filters.state.as_deref().filter(|s| !s.is_empty()) {
        query = query.filter(Alert::state.eq(state));
    }
    if let Some(severity) = filters.severity.as_deref().filter(|s| !s.is_empty()) {
        query = query.filter(Alert::severity.eq(severity));
    }
    if let Some(server_id) = filters.server_id {
        query = query.filter(Alert::server_id.eq(server_id));
    }
    if let Some(rule_code) = filters.rule_code.as_deref().filter(|s| !s.is_empty()) {
        query = query.filter(Alert::rule_code.eq(rule_code));
    }

    let alerts = query.limit(100).get().await?;
    let servers = Server::query().order_by(Server::label.asc()).get().await?;

    Ok(inertia::render(
        "Alerts/Index",
        props! {
            alerts,
            servers,
            filters => serde_json::json!({
                "state": filters.state,
                "severity": filters.severity,
                "server_id": filters.server_id,
                "rule_code": filters.rule_code,
            }),
        },
    ))
}

pub async fn show(Authenticated(user): Authenticated<User>, alert: Alert) -> laravel::Result<Page> {
    user.authorize(AlertPolicy::view, &alert).await?;

    let server = Server::find(alert.server_id).await?;
    let occurrences = AlertOccurrence::query()
        .filter(AlertOccurrence::alert_id.eq(alert.id))
        .order_by(AlertOccurrence::observed_at.desc())
        .limit(25)
        .get()
        .await?;
    let acknowledgements = AlertAcknowledgement::query()
        .filter(AlertAcknowledgement::alert_id.eq(alert.id))
        .order_by(AlertAcknowledgement::acknowledged_at.desc())
        .get()
        .await?;
    let deliveries = NotificationDelivery::query()
        .filter(NotificationDelivery::alert_id.eq(alert.id))
        .order_by(NotificationDelivery::created_at.desc())
        .get()
        .await?;

    let can_acknowledge = user.has_permission("alerts.acknowledge").await?;
    let can_resolve = user.has_permission("alerts.resolve").await?;

    Ok(inertia::render(
        "Alerts/Show",
        props! {
            alert,
            server,
            occurrences,
            acknowledgements,
            deliveries,
            canAcknowledge => can_acknowledge,
            canResolve => can_resolve,
        },
    ))
}
