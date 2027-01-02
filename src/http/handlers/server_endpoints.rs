use laravel::auth::Authenticated;
use laravel::http::Request;
use laravel::model::{create, update};
use laravel::prelude::*;
use laravel::validation::ValidRequest;

use crate::models::{AuditLog, Endpoint, Server, ServerPolicy, User};

#[laravel::input]
#[validate(anyone)]
pub struct NewEndpointInput {
    #[validate(required, one_of(["http", "https", "tls", "tcp"]))]
    pub endpoint_type: String,
    #[validate(required, max_length(255))]
    pub host: String,
    #[validate(required, min_value(1), max_value(65535))]
    pub port: i32,
    pub path: Option<String>,
    #[serde(default = "default_enabled")]
    pub enabled: bool,
}

fn default_enabled() -> bool {
    true
}

pub async fn store(
    Authenticated(user): Authenticated<User>,
    server: Server,
    session: Session,
    input: ValidRequest<NewEndpointInput>,
) -> laravel::Result<Redirect> {
    user.authorize(ServerPolicy::update, &server).await?;

    let ip = input.request().ip().to_string();
    let endpoint = create!(Endpoint {
        server_id: server.id,
        endpoint_type: input.endpoint_type.clone(),
        host: input.host.trim().to_owned(),
        port: input.port,
        path: input.path.clone(),
        enabled: input.enabled,
    })
    .await?;

    AuditLog::record(
        Some(user.id),
        "endpoint.created",
        "endpoint",
        Some(endpoint.id.to_string()),
        Some(serde_json::json!({
            "server_id": server.id,
            "endpoint_type": endpoint.endpoint_type,
            "host": endpoint.host,
            "port": endpoint.port,
        })),
        Some(ip),
    )
    .await?;

    session.flash(
        "status",
        format!("Endpoint {}:{} berhasil ditambahkan.", endpoint.host, endpoint.port),
    );
    Ok(Redirect::back())
}

pub async fn toggle(
    Authenticated(user): Authenticated<User>,
    server: Server,
    mut endpoint: Endpoint,
    session: Session,
    req: Request,
) -> laravel::Result<Redirect> {
    user.authorize(ServerPolicy::update, &server).await?;
    if endpoint.server_id != server.id {
        return Err(laravel::abort(404));
    }

    let ip = req.ip().to_string();
    let next_enabled = !endpoint.enabled;
    update!(endpoint { enabled: next_enabled }).await?;

    AuditLog::record(
        Some(user.id),
        "endpoint.toggled",
        "endpoint",
        Some(endpoint.id.to_string()),
        Some(serde_json::json!({
            "server_id": server.id,
            "enabled": next_enabled,
        })),
        Some(ip),
    )
    .await?;

    session.flash(
        "status",
        format!(
            "Endpoint {}:{} berhasil {}.",
            endpoint.host,
            endpoint.port,
            if next_enabled { "diaktifkan" } else { "dinonaktifkan" }
        ),
    );
    Ok(Redirect::back())
}

pub async fn destroy(
    Authenticated(user): Authenticated<User>,
    server: Server,
    endpoint: Endpoint,
    session: Session,
    req: Request,
) -> laravel::Result<Redirect> {
    user.authorize(ServerPolicy::update, &server).await?;
    if endpoint.server_id != server.id {
        return Err(laravel::abort(404));
    }

    let ip = req.ip().to_string();
    let endpoint_id = endpoint.id;
    let endpoint_type = endpoint.endpoint_type.clone();
    let host = endpoint.host.clone();
    let port = endpoint.port;

    Endpoint::query().filter(Endpoint::id.eq(endpoint_id)).delete().await?;

    AuditLog::record(
        Some(user.id),
        "endpoint.deleted",
        "endpoint",
        Some(endpoint_id.to_string()),
        Some(serde_json::json!({
            "server_id": server.id,
            "endpoint_type": endpoint_type,
            "host": host,
            "port": port,
        })),
        Some(ip),
    )
    .await?;

    session.flash("status", format!("Endpoint {host}:{port} berhasil dihapus."));
    Ok(Redirect::back())
}
