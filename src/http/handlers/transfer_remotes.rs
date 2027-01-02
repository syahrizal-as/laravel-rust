use laravel::auth::Authenticated;
use laravel::prelude::*;
use laravel::validation::{ValidRequest, invalid};

use crate::access::detect_client_ip;
use crate::http::handlers::transfers::{enforce_transfer_rate_limit, ensure_transfer_settings_owner};
use crate::models::{AuditLog, Server, User};
use crate::transfers::{
    RemoteSettings, check_and_remember_remote, delete_remote, forget_remote_check, list_catalog, save_remote,
};

#[laravel::input]
#[validate(anyone)]
pub struct StoreTransferRemoteInput {
    #[validate(required, regex(r"\A[A-Za-z0-9_][A-Za-z0-9_-]{0,63}\z"), label = "nama remote")]
    pub name: String,
    #[validate(max_length(255))]
    pub folder: Option<String>,
    #[validate(max_length(255))]
    pub client_id: Option<String>,
    #[validate(max_length(255))]
    pub client_secret: Option<String>,
    #[validate(max_length(8192))]
    pub token: Option<String>,
}

/// Blank credentials keep the ones already stored on the host. The name stays, because transfers,
/// dry-runs and waiting approvals refer to the account by it.
#[laravel::input]
#[validate(anyone)]
pub struct UpdateTransferRemoteInput {
    #[validate(max_length(255))]
    pub folder: Option<String>,
    #[validate(max_length(255))]
    pub client_id: Option<String>,
    #[validate(max_length(255))]
    pub client_secret: Option<String>,
    #[validate(max_length(8192))]
    pub token: Option<String>,
}

pub async fn store(
    Authenticated(user): Authenticated<User>,
    server: Server,
    session: Session,
    input: ValidRequest<StoreTransferRemoteInput>,
) -> laravel::Result<Redirect> {
    ensure_transfer_settings_owner(&user).await?;
    enforce_transfer_rate_limit(user.id).await?;

    let name_is_free = list_catalog(&server)
        .await
        .and_then(|catalog| catalog.ensure_remote_name_is_free(&input.name));
    if let Err(err) = name_is_free {
        invalid!(name => err);
    }

    let settings = RemoteSettings {
        name: &input.name,
        folder: input.folder.as_deref().unwrap_or_default(),
        client_id: input.client_id.as_deref().unwrap_or_default(),
        client_secret: input.client_secret.as_deref().unwrap_or_default(),
        token: input.token.as_deref().unwrap_or_default(),
    };
    let saved = match save_remote(&server, &settings).await {
        Ok(saved) => saved,
        Err(err) => invalid!(name => err),
    };
    forget_remote_check(&server, &saved.id).await?;
    AuditLog::record(
        Some(user.id),
        "transfer.remote_saved",
        "transfer_remote",
        Some(saved.id),
        Some(serde_json::json!({ "server_id": server.id, "folder": settings.folder })),
        Some(detect_client_ip(input.request()).ip),
    )
    .await?;

    session.flash("status", "Akun Google Drive ditambahkan di server.");
    Ok(Redirect::back())
}

pub async fn update(
    Authenticated(user): Authenticated<User>,
    Params((server_id, remote_id)): Params<(i64, String)>,
    session: Session,
    input: ValidRequest<UpdateTransferRemoteInput>,
) -> laravel::Result<Redirect> {
    ensure_transfer_settings_owner(&user).await?;
    enforce_transfer_rate_limit(user.id).await?;
    let server = Server::find(server_id).await?.or_abort(404)?;

    let editable = list_catalog(&server)
        .await
        .and_then(|catalog| catalog.ensure_remote_is_editable(&remote_id));
    if let Err(err) = editable {
        invalid!(name => err);
    }

    let settings = RemoteSettings {
        name: &remote_id,
        folder: input.folder.as_deref().unwrap_or_default(),
        client_id: input.client_id.as_deref().unwrap_or_default(),
        client_secret: input.client_secret.as_deref().unwrap_or_default(),
        token: input.token.as_deref().unwrap_or_default(),
    };
    if let Err(err) = save_remote(&server, &settings).await {
        invalid!(name => err);
    }
    forget_remote_check(&server, &remote_id).await?;
    AuditLog::record(
        Some(user.id),
        "transfer.remote_updated",
        "transfer_remote",
        Some(remote_id.clone()),
        Some(serde_json::json!({ "server_id": server.id, "folder": settings.folder })),
        Some(detect_client_ip(input.request()).ip),
    )
    .await?;

    session.flash("status", format!("Akun Google Drive {remote_id} diperbarui di server."));
    Ok(Redirect::back())
}

pub async fn show(
    Authenticated(user): Authenticated<User>,
    Params((server_id, remote_id)): Params<(i64, String)>,
) -> laravel::Result<Json<serde_json::Value>> {
    ensure_transfer_settings_owner(&user).await?;
    let server = Server::find(server_id).await?.or_abort(404)?;
    Ok(Json(match check_and_remember_remote(&server, &remote_id).await? {
        Ok(check) => serde_json::json!({ "check": check }),
        Err(err) => serde_json::json!({ "error": err }),
    }))
}

pub async fn destroy(
    Authenticated(user): Authenticated<User>,
    Params((server_id, remote_id)): Params<(i64, String)>,
    session: Session,
    request: Request,
) -> laravel::Result<Redirect> {
    ensure_transfer_settings_owner(&user).await?;
    let server = Server::find(server_id).await?.or_abort(404)?;

    if let Err(err) = delete_remote(&server, &remote_id).await {
        invalid!(name => err);
    }
    forget_remote_check(&server, &remote_id).await?;
    AuditLog::record(
        Some(user.id),
        "transfer.remote_removed",
        "transfer_remote",
        Some(remote_id),
        Some(serde_json::json!({ "server_id": server.id })),
        Some(detect_client_ip(&request).ip),
    )
    .await?;

    session.flash("status", "Remote Google Drive dan token-nya dihapus dari server.");
    Ok(Redirect::back())
}
