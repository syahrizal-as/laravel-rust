use laravel::auth::Authenticated;
use laravel::model::update;
use laravel::prelude::*;

use crate::models::{Alert, AlertPolicy, AuditLog, User};

pub async fn store(
    Authenticated(user): Authenticated<User>,
    mut alert: Alert,
    session: Session,
    request: Request,
) -> laravel::Result<Redirect> {
    user.authorize(AlertPolicy::resolve, &alert).await?;

    let ip = request.ip().to_string();
    let previous_state = alert.state.clone();

    if alert.state != "resolved" {
        let now = laravel::now();
        update!(alert {
            state: "resolved",
            resolved_at: Some(now.clone()),
            last_seen_at: now,
        })
        .await?;
    }

    AuditLog::record(
        Some(user.id),
        "alert.resolved",
        "alert",
        Some(alert.id.to_string()),
        Some(serde_json::json!({
            "rule_code": alert.rule_code,
            "previous_state": previous_state,
            "state": "resolved",
        })),
        Some(ip),
    )
    .await?;

    session.flash("status", "Alert berhasil ditandai resolved.");
    Ok(Redirect::back())
}
