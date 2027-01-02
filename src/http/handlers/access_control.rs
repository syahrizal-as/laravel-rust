use laravel::auth::Authenticated;
use laravel::db;
use laravel::http::Request;
use laravel::inertia::{self, Page, props};
use laravel::model::{create, update};
use laravel::prelude::*;
use laravel::validation::{ValidRequest, invalid};
use serde::Serialize;

use crate::actions::{dispatch_monitoring_run, seed_rbac};
use crate::http::handlers::access::load_access_page_data;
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
    workspace_server_ids: Vec<i64>,
    last_login_at: Option<String>,
    created_at: String,
}

#[derive(Serialize)]
struct WorkspaceServerOption {
    id: i64,
    label: String,
    hostname: String,
    lifecycle_status: String,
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
    #[validate(required, one_of(["active", "disabled"]))]
    pub status: String,
    #[serde(default)]
    pub server_ids: Vec<i64>,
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
    #[validate(required, one_of(["active", "disabled"]))]
    pub status: String,
    #[serde(default)]
    pub server_ids: Vec<i64>,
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

pub async fn index(Authenticated(user): Authenticated<User>, request: Request) -> laravel::Result<Page> {
    user.authorize(RbacPolicy::manage_roles, ()).await?;

    seed_rbac().await?;

    let is_owner = user.has_role("owner").await?;
    let access_data = load_access_page_data(&user, &request, is_owner).await?;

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
            command: "access:expire".to_owned(),
            cadence: "Every 1 minute".to_owned(),
            description: "Revoke expired temporary firewall rules on target hosts".to_owned(),
            scope: "Active access_rules".to_owned(),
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
        let workspace_server_ids = u.workspace_server_ids().await?;
        user_items.push(UserSummary {
            id: u.id,
            name: u.name,
            email: u.email,
            status: u.status,
            roles: user_roles,
            workspace_server_ids,
            last_login_at: u.last_login_at.map(|t| t.to_string()),
            created_at: u.created_at.to_string(),
        });
    }

    let servers: Vec<WorkspaceServerOption> = Server::query()
        .order_by(Server::label.asc())
        .get()
        .await?
        .into_iter()
        .map(|s| WorkspaceServerOption {
            id: s.id,
            label: s.label,
            hostname: s.hostname,
            lifecycle_status: s.lifecycle_status,
        })
        .collect();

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
            servers,
            currentUserId => user.id,
            roles => role_items,
            permissions,
            menus,
            telegramStatus => telegram_status,
            schedules,
            recentRuns => recent_runs,
            accessData => access_data,
        },
    ))
}

pub async fn toggle_permission(
    Authenticated(user): Authenticated<User>,
    session: Session,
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

    session.flash(
        "status",
        format!(
            "Permission `{}` pada role `{}` berhasil {}.",
            permission.name,
            role.name,
            if input.enabled { "diaktifkan" } else { "dinonaktifkan" }
        ),
    );
    Ok(Redirect::back())
}

pub async fn store_user(
    Authenticated(user): Authenticated<User>,
    session: Session,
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
    if Role::query().filter(Role::name.eq(role_name)).first().await?.is_none() {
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
    created.sync_workspace_servers(&input.server_ids).await?;

    AuditLog::record(
        Some(user.id),
        "user.created",
        "user",
        Some(created.id.to_string()),
        Some(serde_json::json!({
            "email": created.email,
            "role": role_name,
            "status": created.status,
            "server_ids": input.server_ids,
        })),
        Some(ip),
    )
    .await?;

    session.flash("status", format!("User `{}` berhasil ditambahkan.", created.email));
    Ok(Redirect::back())
}

pub async fn update_user(
    Authenticated(user): Authenticated<User>,
    mut target_user: User,
    session: Session,
    input: ValidRequest<UpdateUserInput>,
) -> laravel::Result<Redirect> {
    user.authorize(RbacPolicy::manage_roles, ()).await?;

    let email = input.email.trim().to_lowercase();
    if let Some(existing) = User::query().filter(User::email.eq(email.as_str())).first().await?
        && existing.id != target_user.id
    {
        invalid!(email => "Another user with this email already exists.");
    }

    if target_user.id == user.id && input.status != "active" {
        invalid!(status => "You cannot disable your own active account.");
    }

    let role_name = input.role.trim();
    if Role::query().filter(Role::name.eq(role_name)).first().await?.is_none() {
        invalid!(role => "Selected role does not exist.");
    }

    let new_password = input.password.as_deref().map(str::trim).filter(|s| !s.is_empty());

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
    target_user.sync_workspace_servers(&input.server_ids).await?;

    AuditLog::record(
        Some(user.id),
        "user.updated",
        "user",
        Some(target_user.id.to_string()),
        Some(serde_json::json!({
            "email": target_user.email,
            "role": role_name,
            "status": target_user.status,
            "server_ids": input.server_ids,
            "password_changed": new_password.is_some(),
        })),
        Some(ip),
    )
    .await?;

    session.flash("status", format!("User `{}` berhasil diperbarui.", target_user.email));
    Ok(Redirect::back())
}

pub async fn destroy_user(
    Authenticated(user): Authenticated<User>,
    target_user: User,
    session: Session,
    req: Request,
) -> laravel::Result<Redirect> {
    user.authorize(RbacPolicy::manage_roles, ()).await?;

    if target_user.id == user.id {
        invalid!(user => "You cannot delete your own account.");
    }

    let ip = req.ip().to_string();
    let target_id = target_user.id;
    let target_email = target_user.email.clone();

    db::query!("DELETE FROM user_workspaces WHERE user_id = {target_id}")
        .delete()
        .await?;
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

    session.flash("status", format!("User `{target_email}` berhasil dihapus."));
    Ok(Redirect::back())
}

pub async fn save_telegram(
    Authenticated(user): Authenticated<User>,
    session: Session,
    input: ValidRequest<SaveTelegramInput>,
) -> laravel::Result<Redirect> {
    user.authorize(RbacPolicy::manage_roles, ()).await?;

    let token_input = input.bot_token.as_deref().map(str::trim).filter(|s| !s.is_empty());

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

    session.flash("status", "Pengaturan Telegram berhasil disimpan.");
    Ok(Redirect::back())
}

pub async fn test_telegram(
    Authenticated(user): Authenticated<User>,
    session: Session,
    req: Request,
) -> laravel::Result<Redirect> {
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

    session.flash("status", "Pesan tes Telegram berhasil dikirim.");
    Ok(Redirect::back())
}

pub async fn dispatch_all_probes(
    Authenticated(user): Authenticated<User>,
    session: Session,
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

    session.flash(
        "status",
        format!(
            "Monitoring run #{} berhasil dijadwalkan ({} job).",
            run.id, run.expected_jobs
        ),
    );
    Ok(Redirect::back())
}

#[laravel::input]
#[validate(anyone)]
pub struct RoleInput {
    #[transform(lowercase)]
    #[validate(required, max_length(64))]
    pub name: String,
    #[serde(default)]
    pub description: Option<String>,
}

#[laravel::input]
#[validate(anyone)]
pub struct PermissionInput {
    #[transform(lowercase)]
    #[validate(required, max_length(80))]
    pub name: String,
    #[serde(default)]
    pub description: Option<String>,
}

#[laravel::input]
#[validate(anyone)]
pub struct MenuInput {
    #[validate(required, max_length(80))]
    pub title: String,
    #[validate(required, max_length(80))]
    pub route_name: String,
    #[validate(required, max_length(120))]
    pub href: String,
    #[validate(required, max_length(60))]
    pub icon: String,
    #[serde(default)]
    pub permission_name: Option<String>,
    #[serde(default)]
    pub sort_order: i32,
    #[serde(default = "default_menu_active")]
    pub is_active: bool,
}

fn default_menu_active() -> bool {
    true
}

pub async fn store_role(
    Authenticated(user): Authenticated<User>,
    session: Session,
    input: ValidRequest<RoleInput>,
) -> laravel::Result<Redirect> {
    user.authorize(RbacPolicy::manage_roles, ()).await?;

    if Role::query()
        .filter(Role::name.eq(input.name.as_str()))
        .first()
        .await?
        .is_some()
    {
        invalid!(name => "Role name already exists.");
    }

    let description = input
        .description
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToOwned::to_owned);

    let role = create!(Role {
        name: input.name.clone(),
        description,
    })
    .await?;

    AuditLog::record(
        Some(user.id),
        "rbac.role_created",
        "role",
        Some(role.id.to_string()),
        Some(serde_json::json!({ "name": role.name })),
        Some(input.request().ip().to_string()),
    )
    .await?;

    session.flash("status", format!("Role `{}` berhasil ditambahkan.", role.name));
    Ok(Redirect::back())
}

pub async fn update_role(
    Authenticated(user): Authenticated<User>,
    mut role: Role,
    session: Session,
    input: ValidRequest<RoleInput>,
) -> laravel::Result<Redirect> {
    user.authorize(RbacPolicy::manage_roles, ()).await?;

    if matches!(role.name.as_str(), "owner" | "operator" | "viewer" | "service") && input.name != role.name {
        invalid!(name => "Cannot rename built-in system role.");
    }

    if input.name != role.name
        && Role::query()
            .filter(Role::name.eq(input.name.as_str()))
            .first()
            .await?
            .is_some()
    {
        invalid!(name => "Role name already exists.");
    }

    let description = input
        .description
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToOwned::to_owned);

    let new_name = input.name.clone();
    let req_ip = input.request().ip().to_string();

    update!(role {
        name: new_name.clone(),
        description: description,
    })
    .await?;

    AuditLog::record(
        Some(user.id),
        "rbac.role_updated",
        "role",
        Some(role.id.to_string()),
        Some(serde_json::json!({ "name": new_name })),
        Some(req_ip),
    )
    .await?;

    session.flash("status", format!("Role `{new_name}` berhasil diperbarui."));
    Ok(Redirect::back())
}

pub async fn destroy_role(
    Authenticated(user): Authenticated<User>,
    role: Role,
    session: Session,
    req: Request,
) -> laravel::Result<Redirect> {
    user.authorize(RbacPolicy::manage_roles, ()).await?;

    if matches!(role.name.as_str(), "owner" | "operator" | "viewer" | "service") {
        invalid!(role => "Cannot delete built-in system role.");
    }

    let role_id = role.id;
    let role_name = role.name.clone();
    db::query!("DELETE FROM role_has_permissions WHERE role_id = {role_id}")
        .delete()
        .await?;
    db::query!("DELETE FROM user_roles WHERE role_id = {role_id}")
        .delete()
        .await?;
    db::query!("DELETE FROM roles WHERE id = {role_id}").delete().await?;

    AuditLog::record(
        Some(user.id),
        "rbac.role_deleted",
        "role",
        Some(role_id.to_string()),
        Some(serde_json::json!({ "name": role_name })),
        Some(req.ip().to_string()),
    )
    .await?;

    session.flash("status", format!("Role `{role_name}` berhasil dihapus."));
    Ok(Redirect::back())
}

pub async fn store_permission(
    Authenticated(user): Authenticated<User>,
    session: Session,
    input: ValidRequest<PermissionInput>,
) -> laravel::Result<Redirect> {
    user.authorize(RbacPolicy::manage_roles, ()).await?;

    if Permission::query()
        .filter(Permission::name.eq(input.name.as_str()))
        .first()
        .await?
        .is_some()
    {
        invalid!(name => "Permission name already exists.");
    }

    let description = input
        .description
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToOwned::to_owned);

    let perm = create!(Permission {
        name: input.name.clone(),
        description,
    })
    .await?;

    AuditLog::record(
        Some(user.id),
        "rbac.permission_created",
        "permission",
        Some(perm.id.to_string()),
        Some(serde_json::json!({ "name": perm.name })),
        Some(input.request().ip().to_string()),
    )
    .await?;

    session.flash("status", format!("Permission `{}` berhasil ditambahkan.", perm.name));
    Ok(Redirect::back())
}

pub async fn update_permission(
    Authenticated(user): Authenticated<User>,
    mut permission: Permission,
    session: Session,
    input: ValidRequest<PermissionInput>,
) -> laravel::Result<Redirect> {
    user.authorize(RbacPolicy::manage_roles, ()).await?;

    if permission.name == "roles.manage" && input.name != "roles.manage" {
        invalid!(name => "Cannot rename `roles.manage` permission.");
    }

    if input.name != permission.name
        && Permission::query()
            .filter(Permission::name.eq(input.name.as_str()))
            .first()
            .await?
            .is_some()
    {
        invalid!(name => "Permission name already exists.");
    }

    let description = input
        .description
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToOwned::to_owned);

    let new_name = input.name.clone();
    let req_ip = input.request().ip().to_string();

    update!(permission {
        name: new_name.clone(),
        description: description,
    })
    .await?;

    AuditLog::record(
        Some(user.id),
        "rbac.permission_updated",
        "permission",
        Some(permission.id.to_string()),
        Some(serde_json::json!({ "name": new_name })),
        Some(req_ip),
    )
    .await?;

    session.flash("status", format!("Permission `{new_name}` berhasil diperbarui."));
    Ok(Redirect::back())
}

pub async fn destroy_permission(
    Authenticated(user): Authenticated<User>,
    permission: Permission,
    session: Session,
    req: Request,
) -> laravel::Result<Redirect> {
    user.authorize(RbacPolicy::manage_roles, ()).await?;

    if permission.name == "roles.manage" {
        invalid!(permission => "Cannot delete `roles.manage` permission.");
    }

    let perm_id = permission.id;
    let perm_name = permission.name.clone();
    db::query!("DELETE FROM role_has_permissions WHERE permission_id = {perm_id}")
        .delete()
        .await?;
    db::query!("DELETE FROM permissions WHERE id = {perm_id}")
        .delete()
        .await?;

    AuditLog::record(
        Some(user.id),
        "rbac.permission_deleted",
        "permission",
        Some(perm_id.to_string()),
        Some(serde_json::json!({ "name": perm_name })),
        Some(req.ip().to_string()),
    )
    .await?;

    session.flash("status", format!("Permission `{perm_name}` berhasil dihapus."));
    Ok(Redirect::back())
}

pub async fn store_menu(
    Authenticated(user): Authenticated<User>,
    session: Session,
    input: ValidRequest<MenuInput>,
) -> laravel::Result<Redirect> {
    user.authorize(RbacPolicy::manage_roles, ()).await?;

    let permission_name = input
        .permission_name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToOwned::to_owned);

    let menu = create!(Menu {
        parent_id: None,
        title: input.title.clone(),
        route_name: input.route_name.clone(),
        href: input.href.clone(),
        icon: input.icon.clone(),
        permission_name,
        sort_order: input.sort_order,
        is_active: input.is_active,
    })
    .await?;

    AuditLog::record(
        Some(user.id),
        "rbac.menu_created",
        "menu",
        Some(menu.id.to_string()),
        Some(serde_json::json!({ "title": menu.title, "href": menu.href })),
        Some(input.request().ip().to_string()),
    )
    .await?;

    session.flash("status", format!("Menu `{}` berhasil ditambahkan.", menu.title));
    Ok(Redirect::back())
}

pub async fn update_menu(
    Authenticated(user): Authenticated<User>,
    mut menu: Menu,
    session: Session,
    input: ValidRequest<MenuInput>,
) -> laravel::Result<Redirect> {
    user.authorize(RbacPolicy::manage_roles, ()).await?;

    let permission_name = input
        .permission_name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToOwned::to_owned);
    let title = input.title.clone();
    let route_name = input.route_name.clone();
    let href = input.href.clone();
    let icon = input.icon.clone();
    let sort_order = input.sort_order;
    let is_active = input.is_active;
    let req_ip = input.request().ip().to_string();

    update!(menu {
        title: title.clone(),
        route_name: route_name,
        href: href.clone(),
        icon: icon,
        permission_name: permission_name,
        sort_order: sort_order,
        is_active: is_active,
    })
    .await?;

    AuditLog::record(
        Some(user.id),
        "rbac.menu_updated",
        "menu",
        Some(menu.id.to_string()),
        Some(serde_json::json!({ "title": title, "href": href, "is_active": is_active })),
        Some(req_ip),
    )
    .await?;

    session.flash("status", format!("Menu `{title}` berhasil diperbarui."));
    Ok(Redirect::back())
}

pub async fn destroy_menu(
    Authenticated(user): Authenticated<User>,
    menu: Menu,
    session: Session,
    req: Request,
) -> laravel::Result<Redirect> {
    user.authorize(RbacPolicy::manage_roles, ()).await?;

    let menu_id = menu.id;
    let menu_title = menu.title.clone();
    db::query!("DELETE FROM menus WHERE id = {menu_id}").delete().await?;

    AuditLog::record(
        Some(user.id),
        "rbac.menu_deleted",
        "menu",
        Some(menu_id.to_string()),
        Some(serde_json::json!({ "title": menu_title })),
        Some(req.ip().to_string()),
    )
    .await?;

    session.flash("status", format!("Menu `{menu_title}` berhasil dihapus."));
    Ok(Redirect::back())
}
