use laravel::auth::Authenticated;
use laravel::db;
use laravel::prelude::*;

use crate::http::handlers::transfers::ensure_transfers_authorized;
use crate::models::{Server, TransferFile, TransferRun, User};

const MAX_FILES: u64 = 5000;

/// The per-file log of one run, failures first so they are seen without scrolling.
pub async fn index(
    Authenticated(user): Authenticated<User>,
    server: Server,
    transfer_run: TransferRun,
) -> laravel::Result<Json<serde_json::Value>> {
    ensure_transfers_authorized(&user).await?;
    user.ensure_server_access(server.id).await?;
    if transfer_run.server_id != server.id {
        return Err(laravel::abort(404));
    }

    let query = TransferFile::query().filter(TransferFile::transfer_run_id.eq(transfer_run.id));
    let total = query.clone().count().await?;
    let files = query
        .order_by(db::raw!(
            "CASE status WHEN 'failed' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END"
        ))
        .order_by(TransferFile::relative_path.asc())
        .limit(MAX_FILES)
        .get()
        .await?;

    Ok(Json(
        serde_json::json!({ "files": files, "total": total, "limit": MAX_FILES }),
    ))
}
