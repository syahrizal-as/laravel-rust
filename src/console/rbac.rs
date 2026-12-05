use laravel::console::{Console, command};
use laravel::model::create;

use crate::actions::seed_rbac;
use crate::models::{AuditLog, User};

/// Seed default RBAC roles, permissions, and dynamic menus.
#[command("sentinel:seed-rbac")]
async fn seed_rbac_command(console: &mut Console) -> laravel::Result<()> {
    seed_rbac().await?;
    console.info("Seeded Hermes Sentinel roles, permissions, and menus.");
    Ok(())
}

/// Create an internal user account with a role (`owner`, `operator`, or `viewer`).
#[command("sentinel:create-user")]
async fn create_user_command(
    console: &mut Console,
    name: String,
    email: String,
    password: String,
    role: String,
) -> laravel::Result<()> {
    seed_rbac().await?;

    let email = email.trim().to_lowercase();
    if User::query()
        .filter(User::email.eq(email.as_str()))
        .first()
        .await?
        .is_some()
    {
        console.error(format!("User `{email}` already exists."));
        return Ok(());
    }

    let user = create!(User {
        name: name.trim().to_owned(),
        email: email.clone(),
        email_verified_at: laravel::now(),
        password: password.as_str(),
        status: "active",
    })
    .await?;

    user.assign_role(role.trim()).await?;

    AuditLog::record(
        None,
        "user.created",
        "user",
        Some(user.id.to_string()),
        Some(serde_json::json!({
            "email": user.email,
            "role": role.trim(),
        })),
        None,
    )
    .await?;

    console.info(format!("Created user `{}` with role `{}`.", user.email, role.trim()));
    Ok(())
}
