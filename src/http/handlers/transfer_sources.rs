use laravel::auth::Authenticated;
use laravel::prelude::*;
use laravel::validation::{ValidRequest, invalid};

use crate::access::detect_client_ip;
use crate::http::handlers::transfers::{enforce_transfer_rate_limit, ensure_transfer_settings_owner};
use crate::models::{AuditLog, Server, User};
use crate::transfers::{delete_source, save_source};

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
