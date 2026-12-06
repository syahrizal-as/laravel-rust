use laravel::auth::Authenticated;
use laravel::db;
use laravel::http::Request;
use laravel::inertia::{self, Page, props};
use laravel::model::{create, update};
use laravel::prelude::*;
use laravel::validation::{ValidRequest, invalid};
use serde::Serialize;

use crate::actions::dispatch_monitoring_run;
use crate::models::{AuditLog, Menu, MonitoringRun, Permission, RbacPolicy, Role, Server, User};
use crate::notifications;

#[derive(Serialize)]
struct RoleWithPermissions {
    id: i64,
    name: String,
    description: Option<String>,
    permissions: Vec<String>,
}

#[derive(Serialize)]
struct UserSummary {
    id: i64,
    name: String,
    email: String,
    status: String,
    roles: Vec<String>,
    last_login_at: Option<String>,
    created_at: String,
}

#[derive(Serialize)]
struct TelegramStatus {
    token_configured: bool,
    token_masked: Option<String>,
    chat_id_configured: bool,
    chat_id: String,
}

#[laravel::input]
#[validate(anyone)]
pub struct SaveTelegramInput {
    pub bot_token: Option<String>,
    #[validate(required, max_length(120))]
    pub chat_id: String,
}

#[derive(Serialize)]
struct ScheduleEntry {
    command: String,
    cadence: String,
    description: String,
    scope: String,
}

fn mask_secret_value(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let chars: Vec<char> = trimmed.chars().collect();
    if chars.len() <= 8 {
        return Some("••••••••".to_owned());
    }
    let prefix: String = chars.iter().take(4).collect();
    let suffix: String = chars.iter().skip(chars.len() - 4).collect();
    Some(format!("{prefix}••••{suffix}"))
}

#[laravel::input]
#[validate(anyone)]
pub struct CreateUserInput {
    #[validate(required, max_length(120))]
    pub name: String,
    #[validate(required, email, max_length(255))]
    pub email: String,
    #[validate(required, min_length(8), max_length(128))]
    pub password: String,
    #[validate(required, max_length(64))]
    pub role: String,
    #[validate(required, one_of("active", "disabled"))]
    pub status: String,
}

#[laravel::input]
#[validate(anyone)]
pub struct UpdateUserInput {
    #[validate(required, max_length(120))]
    pub name: String,
    #[validate(required, email, max_length(255))]
    pub email: String,
    pub password: Option<String>,
    #[validate(required, max_length(64))]
    pub role: String,
    #[validate(required, one_of("active", "disabled"))]
    pub status: String,
}

#[laravel::input]
#[validate(anyone)]
pub struct ToggleRolePermissionInput {
    #[validate(required)]
    pub role_id: i64,
    #[validate(required)]
    pub permission_id: i64,
    pub enabled: bool,
}

pub async fn index(Authenticated(user): Authenticated<User>) -> laravel::Result<Page> {
    user.authorize(RbacPolicy::manage_roles, ()).await?;

    let roles = Role::query().order_by(Role::id.asc()).get().await?;
    let permissions = Permission::query().order_by(Permission::name.asc()).get().await?;
    let menus = Menu::query().order_by(Menu::sort_order.asc()).get().await?;
    let users = User::query().order_by(User::id.asc()).get().await?;
    let recent_runs = MonitoringRun::query()
        .order_by(MonitoringRun::started_at.desc())
        .limit(10)
        .get()
        .await?;

    let (bot_token, chat_id) = notifications::resolve_telegram_config().await;
    let telegram_status = TelegramStatus {
        token_configured: !bot_token.trim().is_empty(),
        token_masked: mask_secret_value(&bot_token),
        chat_id_configured: !chat_id.trim().is_empty(),
        chat_id: chat_id.trim().to_owned(),
    };

    let schedules = vec![
        ScheduleEntry {
            command: "monitor:dispatch".to_owned(),
            cadence: "Every 5 minutes".to_owned(),
            description: "Run HTTP, TLS, TCP & SSH probes for all active (non-retired) servers".to_owned(),
            scope: "All active servers".to_owned(),
        },
        ScheduleEntry {
            command: "retention:prune".to_owned(),
            cadence: "Daily (02:00)".to_owned(),
            description: "Remove raw probe_results older than 30 days".to_owned(),
            scope: "Database housekeeping".to_owned(),
        },
    ];

    let mut user_items = Vec::with_capacity(users.len());
    for u in users {
        let user_roles = u.roles().await?;
        user_items.push(UserSummary {
            id: u.id,
            name: u.name,
            email: u.email,
            status: u.status,
            roles: user_roles,
            last_login_at: u.last_login_at.map(|t| t.to_string()),
            created_at: u.created_at.to_string(),
        });
    }

    let mut role_items = Vec::with_capacity(roles.len());
    for role in roles {
        let role_id = role.id;
        let assigned = db::query!(
            "SELECT p.name
             FROM permissions p
             INNER JOIN role_has_permissions rhp ON rhp.permission_id = p.id
             WHERE rhp.role_id = {role_id}
             ORDER BY p.name ASC"
        )
        .select_as::<String>()
        .await?;

        role_items.push(RoleWithPermissions {
            id: role.id,
            name: role.name,
            description: role.description,
            permissions: assigned,
        });
    }

    Ok(inertia::render(
        "AccessControl/Index",
        props! {
            users => user_items,
            currentUserId => user.id,
            roles => role_items,
            permissions,
            menus,
            telegramStatus => telegram_status,
            schedules,
            recentRuns => recent_runs,
        },
    ))
}

pub async fn toggle_permission(
    Authenticated(user): Authenticated<User>,
    input: ValidRequest<ToggleRolePermissionInput>,
) -> laravel::Result<Redirect> {
    user.authorize(RbacPolicy::manage_roles, ()).await?;

    let role = Role::find(input.role_id).await?.or_abort(404)?;
    let permission = Permission::find(input.permission_id).await?.or_abort(404)?;

    if role.name == "owner" && permission.name == "roles.manage" && !input.enabled {
        invalid!(
            permission_id => "Cannot revoke `roles.manage` from the `owner` role."
        );
    }

    let role_id = role.id;
    let permission_id = permission.id;

    if input.enabled {
        db::query!(
            "INSERT INTO role_has_permissions (role_id, permission_id)
             VALUES ({role_id}, {permission_id})
             ON CONFLICT (role_id, permission_id) DO NOTHING"
        )
        .insert()
        .await?;
    } else {
        db::query!(
            "DELETE FROM role_has_permissions
             WHERE role_id = {role_id} AND permission_id = {permission_id}"
        )
        .delete()
        .await?;
    }

    AuditLog::record(
        Some(user.id),
        "rbac.permission_toggled",
        "role",
        Some(role.id.to_string()),
        Some(serde_json::json!({
            "role": role.name,
            "permission": permission.name,
            "enabled": input.enabled,
        })),
        Some(input.request().ip().to_string()),
    )
    .await?;

    Ok(Redirect::back())
}

pub async fn store_user(
    Authenticated(user): Authenticated<User>,
    input: ValidRequest<CreateUserInput>,
) -> laravel::Result<Redirect> {
    user.authorize(RbacPolicy::manage_roles, ()).await?;

    let email = input.email.trim().to_lowercase();
    if User::query()
        .filter(User::email.eq(email.as_str()))
        .first()
        .await?
        .is_some()
    {
        invalid!(email => "A user with this email already exists.");
    }

    let role_name = input.role.trim();
    if Role::query()
        .filter(Role::name.eq(role_name))
        .first()
        .await?
        .is_none()
    {
        invalid!(role => "Selected role does not exist.");
    }

    let ip = input.request().ip().to_string();
    let created = create!(User {
        name: input.name.trim().to_owned(),
        email: email.clone(),
        email_verified_at: laravel::now(),
        password: input.password.as_str(),
        status: input.status.clone(),
    })
    .await?;

    created.sync_roles(&[role_name]).await?;

    AuditLog::record(
        Some(user.id),
        "user.created",
        "user",
        Some(created.id.to_string()),
        Some(serde_json::json!({
            "email": created.email,
            "role": role_name,
            "status": created.status,
        })),
        Some(ip),
    )
    .await?;

    Ok(Redirect::back())
}

pub async fn update_user(
    Authenticated(user): Authenticated<User>,
    mut target_user: User,
    input: ValidRequest<UpdateUserInput>,
) -> laravel::Result<Redirect> {
    user.authorize(RbacPolicy::manage_roles, ()).await?;

    let email = input.email.trim().to_lowercase();
    if let Some(existing) = User::query()
        .filter(User::email.eq(email.as_str()))
        .first()
        .await?
        && existing.id != target_user.id
    {
        invalid!(email => "Another user with this email already exists.");
    }

    if target_user.id == user.id && input.status != "active" {
        invalid!(status => "You cannot disable your own active account.");
    }

    let role_name = input.role.trim();
    if Role::query()
        .filter(Role::name.eq(role_name))
        .first()
        .await?
        .is_none()
    {
        invalid!(role => "Selected role does not exist.");
    }

    let new_password = input
        .password
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());

    if let Some(pw) = new_password
        && pw.len() < 8
    {
        invalid!(password => "Password must be at least 8 characters.");
    }

    let ip = input.request().ip().to_string();

    if let Some(pw) = new_password {
        update!(target_user {
            name: input.name.trim().to_owned(),
            email: email.clone(),
            password: pw,
            status: input.status.clone(),
        })
        .await?;
    } else {
        update!(target_user {
            name: input.name.trim().to_owned(),
            email: email.clone(),
            status: input.status.clone(),
        })
        .await?;
    }

    target_user.sync_roles(&[role_name]).await?;

    AuditLog::record(
        Some(user.id),
        "user.updated",
        "user",
        Some(target_user.id.to_string()),
        Some(serde_json::json!({
            "email": target_user.email,
            "role": role_name,
            "status": target_user.status,
            "password_changed": new_password.is_some(),
        })),
        Some(ip),
    )
    .await?;

    Ok(Redirect::back())
}

pub async fn destroy_user(
    Authenticated(user): Authenticated<User>,
    target_user: User,
    req: Request,
) -> laravel::Result<Redirect> {
    user.authorize(RbacPolicy::manage_roles, ()).await?;

    if target_user.id == user.id {
        invalid!(user => "You cannot delete your own account.");
    }

    let ip = req.ip().to_string();
    let target_id = target_user.id;
    let target_email = target_user.email.clone();

    db::query!("DELETE FROM user_roles WHERE user_id = {target_id}")
        .delete()
        .await?;
    User::query().filter(User::id.eq(target_id)).delete().await?;

    AuditLog::record(
        Some(user.id),
        "user.deleted",
        "user",
        Some(target_id.to_string()),
        Some(serde_json::json!({
            "email": target_email,
        })),
        Some(ip),
    )
    .await?;

    Ok(Redirect::back())
}

pub async fn save_telegram(
    Authenticated(user): Authenticated<User>,
    input: ValidRequest<SaveTelegramInput>,
) -> laravel::Result<Redirect> {
    user.authorize(RbacPolicy::manage_roles, ()).await?;

    let token_input = input
        .bot_token
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());

    let (existing_token, _) = notifications::resolve_telegram_config().await;
    if token_input.is_none() && existing_token.trim().is_empty() {
        invalid!(bot_token => "TELEGRAM_BOT_TOKEN is required when not already configured.");
    }

    if let Some(token) = token_input {
        notifications::set_setting("telegram_bot_token", token).await?;
    }
    notifications::set_setting("telegram_chat_id", input.chat_id.trim()).await?;

    AuditLog::record(
        Some(user.id),
        "telegram.configured",
        "notification",
        None,
        Some(serde_json::json!({
            "token_updated": token_input.is_some(),
            "chat_id": input.chat_id.trim(),
        })),
        Some(input.request().ip().to_string()),
    )
    .await?;

    Ok(Redirect::back())
}

pub async fn test_telegram(Authenticated(user): Authenticated<User>, req: Request) -> laravel::Result<Redirect> {
    user.authorize(RbacPolicy::manage_roles, ()).await?;

    let servers = Server::query()
        .filter(Server::lifecycle_status.ne("retired"))
        .order_by(Server::label.asc())
        .get()
        .await?;

    let server_list = if servers.is_empty() {
        "- (belum ada server aktif)".to_owned()
    } else {
        servers
            .iter()
            .map(|s| format!("• {} ({}) [{}]", s.label, s.hostname, s.lifecycle_status))
            .collect::<Vec<_>>()
            .join("\n")
    };

    let msg = format!(
        "[JagaServer Test]\nNotifikasi Telegram berhasil terhubung.\nServer aktif ({} host):\n{}\nWaktu: {} WIB",
        servers.len(),
        server_list,
        laravel::now()
    );

    if let Err(err) = notifications::send_test_message(&msg).await {
        invalid!(telegram => err);
    }

    AuditLog::record(
        Some(user.id),
        "telegram.test_sent",
        "notification",
        None,
        Some(serde_json::json!({
            "servers_count": servers.len(),
        })),
        Some(req.ip().to_string()),
    )
    .await?;

    Ok(Redirect::back())
}

pub async fn dispatch_all_probes(
    Authenticated(user): Authenticated<User>,
    req: Request,
) -> laravel::Result<Redirect> {
    user.authorize(RbacPolicy::manage_roles, ()).await?;

    let run = dispatch_monitoring_run("manual", None, laravel::now().into()).await?;

    AuditLog::record(
        Some(user.id),
        "monitoring.dispatched_all",
        "monitoring_run",
        Some(run.id.to_string()),
        Some(serde_json::json!({
            "expected_jobs": run.expected_jobs,
            "trigger": run.trigger,
        })),
        Some(req.ip().to_string()),
    )
    .await?;

    Ok(Redirect::back())
}
