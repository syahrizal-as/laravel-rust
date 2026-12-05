use laravel::auth::Authenticated;
use laravel::db;
use laravel::inertia::{self, Page, props};
use laravel::prelude::*;
use laravel::validation::{ValidRequest, invalid};
use serde::Serialize;

use crate::models::{AuditLog, Menu, Permission, RbacPolicy, Role, User};

#[derive(Serialize)]
struct RoleWithPermissions {
    id: i64,
    name: String,
    description: Option<String>,
    permissions: Vec<String>,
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
            roles => role_items,
            permissions,
            menus,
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
