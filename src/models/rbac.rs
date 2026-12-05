use laravel::auth::policy;
use laravel::db;
use laravel::model::model;
use laravel::time::Timestamp;

use crate::models::User;

#[model]
pub struct Role {
    pub id: i64,
    pub name: String,
    #[default]
    pub guard_name: String,
    pub description: Option<String>,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
}

impl Role {
    pub async fn give_permission(&self, permission_name: &str) -> laravel::Result<()> {
        let role_id = self.id;
        db::query!(
            "INSERT INTO role_has_permissions (role_id, permission_id)
             SELECT {role_id}, id FROM permissions WHERE name = {permission_name}
             ON CONFLICT (role_id, permission_id) DO NOTHING"
        )
        .insert()
        .await?;

        Ok(())
    }
}

#[model]
pub struct Permission {
    pub id: i64,
    pub name: String,
    #[default]
    pub guard_name: String,
    pub description: Option<String>,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
}

#[model]
pub struct Menu {
    pub id: i64,
    pub parent_id: Option<i64>,
    pub title: String,
    pub route_name: String,
    pub href: String,
    pub icon: String,
    pub permission_name: Option<String>,
    #[default]
    pub sort_order: i32,
    #[default]
    pub is_active: bool,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
}

impl Menu {
    pub async fn for_user(user: &User) -> laravel::Result<Vec<Self>> {
        let permissions = user.permissions().await?;
        let menus = Menu::query()
            .filter(Menu::is_active.eq(true))
            .order_by(Menu::sort_order.asc())
            .get()
            .await?;

        Ok(menus
            .into_iter()
            .filter(|menu| match menu.permission_name.as_deref() {
                None => true,
                Some(required) => permissions.iter().any(|p| p == required),
            })
            .collect())
    }
}

pub struct RbacPolicy;

#[policy]
impl RbacPolicy {
    pub async fn view_dashboard(user: &User) -> laravel::Result<bool> {
        user.has_permission("dashboard.view").await
    }

    pub async fn view_servers(user: &User) -> laravel::Result<bool> {
        user.has_permission("servers.view").await
    }

    pub async fn manage_servers(user: &User) -> laravel::Result<bool> {
        user.has_permission("servers.manage").await
    }

    pub async fn manage_maintenance(user: &User) -> laravel::Result<bool> {
        user.has_permission("maintenance.manage").await
    }

    pub async fn view_alerts(user: &User) -> laravel::Result<bool> {
        user.has_permission("alerts.view").await
    }

    pub async fn acknowledge_alerts(user: &User) -> laravel::Result<bool> {
        user.has_permission("alerts.acknowledge").await
    }

    pub async fn resolve_alerts(user: &User) -> laravel::Result<bool> {
        user.has_permission("alerts.resolve").await
    }

    pub async fn view_reports(user: &User) -> laravel::Result<bool> {
        user.has_permission("reports.view").await
    }

    pub async fn view_audit_logs(user: &User) -> laravel::Result<bool> {
        user.has_permission("audit_logs.view").await
    }

    pub async fn manage_users(user: &User) -> laravel::Result<bool> {
        user.has_permission("users.manage").await
    }

    pub async fn manage_roles(user: &User) -> laravel::Result<bool> {
        user.has_permission("roles.manage").await
    }
}
