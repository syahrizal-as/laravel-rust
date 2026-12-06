use laravel::auth::Authenticated;
use laravel::model::create;
use laravel::prelude::*;
use laravel::time::Timestamp;
use laravel::validation::{ValidRequest, invalid};

use crate::models::{AuditLog, MaintenanceWindow, Server, ServerPolicy, User};

#[laravel::input]
#[validate(anyone)]
pub struct NewMaintenanceInput {
    #[validate(required, max_length(255))]
    pub reason: String,
    #[validate(required)]
    pub starts_at: Timestamp,
    #[validate(required)]
    pub ends_at: Timestamp,
    #[serde(default = "default_allow_drift")]
    pub allow_critical_security_drift: bool,
}

fn default_allow_drift() -> bool {
    true
}

pub async fn store(
    Authenticated(user): Authenticated<User>,
    server: Server,
    session: Session,
    input: ValidRequest<NewMaintenanceInput>,
) -> laravel::Result<Redirect> {
    user.authorize(ServerPolicy::manage_maintenance, &server).await?;

    if input.ends_at <= input.starts_at {
        invalid!(ends_at => "Maintenance window end time must be after start time.");
    }

    let ip = input.request().ip().to_string();
    let window = create!(MaintenanceWindow {
        server_id: server.id,
        reason: input.reason.trim().to_owned(),
        starts_at: input.starts_at,
        ends_at: input.ends_at,
        allow_critical_security_drift: input.allow_critical_security_drift,
        created_by: Some(user.id),
    })
    .await?;

    AuditLog::record(
        Some(user.id),
        "maintenance_window.created",
        "maintenance_window",
        Some(window.id.to_string()),
        Some(serde_json::json!({
            "server_id": server.id,
            "reason": window.reason,
            "starts_at": window.starts_at,
            "ends_at": window.ends_at,
        })),
        Some(ip),
    )
    .await?;

    session.flash("status", "Maintenance window berhasil dibuat.");
    Ok(Redirect::back())
}
