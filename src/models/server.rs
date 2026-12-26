use laravel::auth::policy;
use laravel::db;
use laravel::model::{Faker, IntoCreate, create, factory, model};
use laravel::time::Timestamp;
use serde_json::Value;

use crate::models::User;

#[model]
pub struct Server {
    pub id: i64,
    pub label: String,
    pub hostname: String,
    pub provider: String,
    #[default]
    pub environment: String,
    #[default]
    pub lifecycle_status: String,
    #[default]
    pub timezone: String,
    pub owner_team: Option<String>,
    #[default]
    pub public_domains: Value,
    #[default]
    pub collector_type: String,
    pub secret_reference: Option<String>,
    #[default]
    pub s3_config: Value,
    #[default]
    pub tags: Value,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
}

impl Server {
    pub fn is_retired(&self) -> bool {
        self.lifecycle_status == "retired"
    }

    pub async fn has_active_maintenance_window(&self) -> laravel::Result<bool> {
        let server_id = self.id;
        let now = laravel::now();
        let matched = db::query!(
            "SELECT 1
             FROM maintenance_windows
             WHERE server_id = {server_id}
               AND starts_at <= {now}
               AND ends_at >= {now}
             LIMIT 1"
        )
        .scalar::<i32>()
        .await?;

        Ok(matched.is_some())
    }
}

#[model]
pub struct Endpoint {
    pub id: i64,
    pub server_id: i64,
    pub endpoint_type: String,
    pub host: String,
    pub port: i32,
    pub path: Option<String>,
    #[default]
    pub enabled: bool,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
}

#[model]
pub struct MaintenanceWindow {
    pub id: i64,
    pub server_id: i64,
    pub reason: String,
    pub starts_at: Timestamp,
    pub ends_at: Timestamp,
    #[default]
    pub allow_critical_security_drift: bool,
    pub created_by: Option<i64>,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
}

pub struct ServerPolicy;

#[policy]
impl ServerPolicy {
    pub async fn view_any(user: &User) -> laravel::Result<bool> {
        user.has_permission("servers.view").await
    }

    pub async fn view(user: &User, server: &Server) -> laravel::Result<bool> {
        if !user.has_permission("servers.view").await? {
            return Ok(false);
        }
        Ok(user
            .filter_server_ids()
            .await?
            .map_or(true, |ids| ids.contains(&server.id)))
    }

    pub async fn create(user: &User) -> laravel::Result<bool> {
        user.has_permission("servers.manage").await
    }

    pub async fn update(user: &User, server: &Server) -> laravel::Result<bool> {
        if !user.has_permission("servers.manage").await? {
            return Ok(false);
        }
        Ok(user
            .filter_server_ids()
            .await?
            .map_or(true, |ids| ids.contains(&server.id)))
    }

    pub async fn delete(user: &User, server: &Server) -> laravel::Result<bool> {
        if !user.has_permission("servers.manage").await? {
            return Ok(false);
        }
        Ok(user
            .filter_server_ids()
            .await?
            .map_or(true, |ids| ids.contains(&server.id)))
    }

    /// Setting an event aside for a manual check is triage, like acknowledging an alert.
    pub async fn check_events(user: &User, server: &Server) -> laravel::Result<bool> {
        Ok(user.has_permission("alerts.acknowledge").await? && Self::view(user, server).await?)
    }

    pub async fn manage_maintenance(user: &User, server: &Server) -> laravel::Result<bool> {
        if !user.has_permission("maintenance.manage").await? {
            return Ok(false);
        }
        Ok(user
            .filter_server_ids()
            .await?
            .map_or(true, |ids| ids.contains(&server.id)))
    }
}

#[factory(Server)]
pub struct ServerFactory;

impl ServerFactory {
    fn definition(fake: &mut Faker) -> impl IntoCreate<Server> {
        create!(Server {
            label: format!("srv-{}", fake.unique().word()),
            hostname: "10.0.0.10",
            provider: "sumopod",
            environment: "production",
            lifecycle_status: "active",
            timezone: "Asia/Jakarta",
            collector_type: "ssh",
            public_domains: serde_json::json!([]),
            tags: serde_json::json!(["pilot"]),
        })
    }

    pub fn retired(self) -> Self {
        self.state(|server, _| server.lifecycle_status("retired"))
    }
}
