use laravel::auth::Authenticated;
use laravel::model::create;
use laravel::prelude::*;
use laravel::validation::ValidRequest;

use crate::models::{AuditLog, Endpoint, Server, ServerPolicy, User};

#[laravel::input]
#[validate(anyone)]
pub struct NewEndpointInput {
    #[validate(required, one_of("http", "https", "tls", "tcp"))]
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

    Ok(Redirect::back())
}
