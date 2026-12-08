use laravel::auth::Authenticated;
use laravel::model::update;
use laravel::prelude::*;
use laravel::validation::ValidRequest;

use crate::models::{Alert, AuditLog, RbacPolicy, User};

#[laravel::input]
#[validate(anyone)]
pub struct BulkResolveAlertsInput {
    #[validate(required)]
    pub alert_ids: Vec<i64>,
}

pub async fn store(
    Authenticated(user): Authenticated<User>,
    session: Session,
    input: ValidRequest<BulkResolveAlertsInput>,
) -> laravel::Result<Redirect> {
    user.authorize(RbacPolicy::resolve_alerts, ()).await?;

    let ip = input.request().ip().to_string();
    let now: laravel::time::Timestamp = laravel::now().into();
    let mut resolved_ids = Vec::new();

    for alert_id in &input.alert_ids {
        if let Some(mut alert) = Alert::find(*alert_id).await?
            && alert.state != "resolved"
        {
            update!(alert {
                state: "resolved",
                resolved_at: Some(now),
                last_seen_at: now,
            })
            .await?;
            resolved_ids.push(alert.id);
        }
    }

    if !resolved_ids.is_empty() {
        AuditLog::record(
            Some(user.id),
            "alert.bulk_resolved",
            "alert",
            None,
            Some(serde_json::json!({
                "count": resolved_ids.len(),
                "alert_ids": resolved_ids,
            })),
            Some(ip),
        )
        .await?;
    }

    session.flash("status", format!("{} alert berhasil di-resolve.", resolved_ids.len()));

    Ok(Redirect::back())
}
