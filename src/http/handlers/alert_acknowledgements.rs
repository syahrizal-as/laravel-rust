use laravel::auth::Authenticated;
use laravel::model::{create, update};
use laravel::prelude::*;
use laravel::validation::ValidRequest;

use crate::models::{Alert, AlertAcknowledgement, AlertPolicy, AuditLog, User};

#[laravel::input]
#[validate(anyone)]
pub struct AcknowledgeAlertInput {
    #[validate(required, max_length(1000))]
    pub note: String,
}

pub async fn store(
    Authenticated(user): Authenticated<User>,
    mut alert: Alert,
    session: Session,
    input: ValidRequest<AcknowledgeAlertInput>,
) -> laravel::Result<Redirect> {
    user.authorize(AlertPolicy::acknowledge, &alert).await?;

    let ip = input.request().ip().to_string();
    let now = laravel::now();

    if alert.state == "open" {
        update!(alert { state: "acknowledged" }).await?;
    }

    create!(AlertAcknowledgement {
        alert_id: alert.id,
        user_id: Some(user.id),
        note: input.note.trim().to_owned(),
        acknowledged_at: now,
    })
    .await?;

    AuditLog::record(
        Some(user.id),
        "alert.acknowledged",
        "alert",
        Some(alert.id.to_string()),
        Some(serde_json::json!({
            "rule_code": alert.rule_code,
            "note": input.note.trim(),
        })),
        Some(ip),
    )
    .await?;

    session.flash("status", "Alert berhasil di-acknowledge.");
    Ok(Redirect::back())
}
