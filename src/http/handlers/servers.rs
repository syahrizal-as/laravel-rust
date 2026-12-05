use laravel::auth::Authenticated;
use laravel::inertia::{self, Page, props};
use laravel::model::{create, update};
use laravel::prelude::*;
use laravel::validation::{ValidRequest, invalid};

use crate::http::handlers::server_probes::ensure_default_checks_for_server;
use crate::models::{AuditLog, Endpoint, MaintenanceWindow, ProbeResult, Server, ServerPolicy, User};

#[laravel::query]
pub struct ServerFilters {
    pub lifecycle: Option<String>,
    pub q: Option<String>,
}

#[laravel::input]
#[validate(anyone)]
pub struct NewServerInput {
    #[validate(required, max_length(100), unique(Server::label))]
    pub label: String,
    #[validate(required, max_length(255))]
    pub hostname: String,
    #[validate(required, max_length(64))]
    pub provider: String,
    #[validate(required, one_of("production", "staging", "development"))]
    pub environment: String,
    #[validate(required, one_of("active", "maintenance", "retired", "unknown"))]
    pub lifecycle_status: String,
    #[validate(required, max_length(64))]
    pub timezone: String,
    pub owner_team: Option<String>,
    #[validate(required, one_of("ssh", "http_only"))]
    pub collector_type: String,
    pub secret_reference: Option<String>,
    #[serde(default)]
    pub public_domains: Vec<String>,
    #[serde(default)]
    pub tags: Vec<String>,
}

#[laravel::input]
#[validate(anyone)]
pub struct UpdateServerInput {
    #[validate(required, max_length(255))]
    pub hostname: String,
    #[validate(required, max_length(64))]
    pub provider: String,
    #[validate(required, one_of("production", "staging", "development"))]
    pub environment: String,
    #[validate(required, one_of("active", "maintenance", "retired", "unknown"))]
    pub lifecycle_status: String,
    #[validate(required, max_length(64))]
    pub timezone: String,
    pub owner_team: Option<String>,
    #[validate(required, one_of("ssh", "http_only"))]
    pub collector_type: String,
    pub secret_reference: Option<String>,
    #[serde(default)]
    pub public_domains: Vec<String>,
    #[serde(default)]
    pub tags: Vec<String>,
}

pub async fn index(
    Authenticated(user): Authenticated<User>,
    Query(filters): Query<ServerFilters>,
) -> laravel::Result<Page> {
    user.authorize(ServerPolicy::view_any, ()).await?;

    let mut query = Server::query().order_by(Server::label.asc());

    if let Some(lifecycle) = filters.lifecycle.as_deref().filter(|s| !s.is_empty()) {
        query = query.filter(Server::lifecycle_status.eq(lifecycle));
    }

    if let Some(search) = filters.q.as_deref().filter(|s| !s.trim().is_empty()) {
        let pattern = format!("%{}%", search.trim());
        query = query.filter(Server::label.like(&pattern) | Server::hostname.like(&pattern));
    }

    let servers = query.get().await?;
    let can_manage = user.has_permission("servers.manage").await?;

    Ok(inertia::render(
        "Servers/Index",
        props! {
            servers,
            filters => serde_json::json!({
                "lifecycle": filters.lifecycle,
                "q": filters.q,
            }),
            canManage => can_manage,
        },
    ))
}

pub async fn show(Authenticated(user): Authenticated<User>, server: Server) -> laravel::Result<Page> {
    user.authorize(ServerPolicy::view, &server).await?;

    let endpoints = Endpoint::query()
        .filter(Endpoint::server_id.eq(server.id))
        .order_by(Endpoint::id.asc())
        .get()
        .await?;

    let maintenance_windows = MaintenanceWindow::query()
        .filter(MaintenanceWindow::server_id.eq(server.id))
        .order_by(MaintenanceWindow::starts_at.desc())
        .get()
        .await?;

    let recent_probes = ProbeResult::query()
        .filter(ProbeResult::server_id.eq(server.id))
        .order_by(ProbeResult::observed_at.desc())
        .limit(24)
        .get()
        .await?;

    let latest_ssh_probe = recent_probes
        .iter()
        .find(|p| p.metrics.get("memory").is_some() || p.metrics.get("load_avg").is_some())
        .cloned();

    let can_manage = user.has_permission("servers.manage").await?;
    let can_manage_maintenance = user.has_permission("maintenance.manage").await?;

    Ok(inertia::render(
        "Servers/Show",
        props! {
            server,
            endpoints,
            maintenanceWindows => maintenance_windows,
            recentProbes => recent_probes,
            latestSshProbe => latest_ssh_probe,
            canManage => can_manage,
            canManageMaintenance => can_manage_maintenance,
        },
    ))
}

pub async fn store(
    Authenticated(user): Authenticated<User>,
    input: ValidRequest<NewServerInput>,
) -> laravel::Result<Redirect> {
    user.authorize(ServerPolicy::create, ()).await?;

    if let Some(ref secret_ref) = input.secret_reference {
        reject_raw_secret(secret_ref)?;
    }

    let ip = input.request().ip().to_string();
    let server = create!(Server {
        label: input.label.trim().to_owned(),
        hostname: input.hostname.trim().to_owned(),
        provider: input.provider.trim().to_owned(),
        environment: input.environment.clone(),
        lifecycle_status: input.lifecycle_status.clone(),
        timezone: input.timezone.trim().to_owned(),
        owner_team: input.owner_team.clone(),
        public_domains: serde_json::json!(input.public_domains),
        collector_type: input.collector_type.clone(),
        secret_reference: input.secret_reference.clone(),
        tags: serde_json::json!(input.tags),
    })
    .await?;

    ensure_default_checks_for_server(&server).await?;

    AuditLog::record(
        Some(user.id),
        "server.created",
        "server",
        Some(server.id.to_string()),
        Some(serde_json::json!({
            "label": server.label,
            "hostname": server.hostname,
            "lifecycle_status": server.lifecycle_status,
            "collector_type": server.collector_type,
        })),
        Some(ip),
    )
    .await?;

    Ok(redirect!(show, &server))
}

pub async fn update(
    Authenticated(user): Authenticated<User>,
    mut server: Server,
    input: ValidRequest<UpdateServerInput>,
) -> laravel::Result<Redirect> {
    user.authorize(ServerPolicy::update, &server).await?;

    if let Some(ref secret_ref) = input.secret_reference {
        reject_raw_secret(secret_ref)?;
    }

    let ip = input.request().ip().to_string();
    let previous_status = server.lifecycle_status.clone();

    update!(server {
        hostname: input.hostname.trim().to_owned(),
        provider: input.provider.trim().to_owned(),
        environment: input.environment.clone(),
        lifecycle_status: input.lifecycle_status.clone(),
        timezone: input.timezone.trim().to_owned(),
        owner_team: input.owner_team.clone(),
        public_domains: serde_json::json!(input.public_domains),
        collector_type: input.collector_type.clone(),
        secret_reference: input.secret_reference.clone(),
        tags: serde_json::json!(input.tags),
    })
    .await?;

    AuditLog::record(
        Some(user.id),
        "server.updated",
        "server",
        Some(server.id.to_string()),
        Some(serde_json::json!({
            "label": server.label,
            "previous_lifecycle_status": previous_status,
            "lifecycle_status": server.lifecycle_status,
        })),
        Some(ip),
    )
    .await?;

    Ok(Redirect::back())
}

fn reject_raw_secret(secret_ref: &str) -> laravel::Result<()> {
    let trimmed = secret_ref.trim();
    if trimmed.is_empty() {
        return Ok(());
    }
    if trimmed.contains("-----BEGIN") || trimmed.contains('\n') {
        invalid!(
            secret_reference => "Store a secret reference path (e.g. file:///run/secrets/...), never a raw key."
        );
    }
    if !trimmed.starts_with("file://") {
        invalid!(
            secret_reference => "Secret reference must start with file:// (e.g. file:///Users/syahrizaldev/.ssh/id_ed25519)."
        );
    }

    Ok(())
}
