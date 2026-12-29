use laravel::auth::Authenticated;
use laravel::prelude::*;
use laravel::validation::{ValidRequest, invalid};

use crate::access::detect_client_ip;
use crate::http::handlers::transfers::{
    enforce_transfer_rate_limit, ensure_transfer_settings_owner, ensure_transfers_authorized,
};
use crate::models::{AuditLog, Server, User};
use crate::transfers::{cached_source_access, delete_source, fresh_source_access, save_source};

#[laravel::query]
pub struct SourceAccessQuery {
    pub refresh: Option<String>,
}

#[laravel::input]
#[validate(anyone)]
pub struct StoreTransferSourceInput {
    #[validate(required, max_length(1000), starts_with("/"), label = "folder")]
    pub path: String,
}

pub async fn store(
    Authenticated(user): Authenticated<User>,
    server: Server,
    session: Session,
    input: ValidRequest<StoreTransferSourceInput>,
) -> laravel::Result<Redirect> {
    ensure_transfer_settings_owner(&user).await?;
    enforce_transfer_rate_limit(user.id).await?;

    let saved = match save_source(&server, &input.path).await {
        Ok(saved) => saved,
        Err(err) => invalid!(path => err),
    };
    AuditLog::record(
        Some(user.id),
        "transfer.source_added",
        "transfer_source",
        Some(saved.id),
        Some(serde_json::json!({ "server_id": server.id, "path": input.path })),
        Some(detect_client_ip(input.request()).ip),
    )
    .await?;

    session.flash("status", "Folder sumber ditambahkan.");
    Ok(Redirect::back())
}

/// Whether a move from this source could delete what it copies, so the page can warn before Start Move.
pub async fn show(
    Authenticated(user): Authenticated<User>,
    Params((server_id, source_id)): Params<(i64, String)>,
    Query(query): Query<SourceAccessQuery>,
) -> laravel::Result<Json<serde_json::Value>> {
    ensure_transfers_authorized(&user).await?;
    user.ensure_server_access(server_id).await?;
    let server = Server::find(server_id).await?.or_abort(404)?;
    let access = if query.refresh.is_some() {
        enforce_transfer_rate_limit(user.id).await?;
        fresh_source_access(&server, &source_id).await?
    } else {
        cached_source_access(&server, &source_id).await?
    };
    Ok(Json(match access {
        Ok(access) => serde_json::json!({ "blocker": access.move_blocker(), "access": access }),
        Err(err) => serde_json::json!({ "error": err }),
    }))
}

pub async fn destroy(
    Authenticated(user): Authenticated<User>,
    Params((server_id, source_id)): Params<(i64, String)>,
    session: Session,
    request: Request,
) -> laravel::Result<Redirect> {
    ensure_transfer_settings_owner(&user).await?;
    let server = Server::find(server_id).await?.or_abort(404)?;

    if let Err(err) = delete_source(&server, &source_id).await {
        invalid!(path => err);
    }
    AuditLog::record(
        Some(user.id),
        "transfer.source_removed",
        "transfer_source",
        Some(source_id),
        Some(serde_json::json!({ "server_id": server.id })),
        Some(detect_client_ip(&request).ip),
    )
    .await?;

    session.flash(
        "status",
        "Folder sumber dihapus dari daftar. File di server tidak berubah.",
    );
    Ok(Redirect::back())
}
