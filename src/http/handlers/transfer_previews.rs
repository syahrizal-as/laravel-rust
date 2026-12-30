use laravel::auth::Authenticated;
use laravel::prelude::*;
use laravel::time::civil::Date;
use laravel::validation::ValidRequest;

use crate::http::handlers::transfers::{enforce_transfer_rate_limit, ensure_transfers_authorized};
use crate::models::{Server, User};
use crate::transfers::preview_transfer;

#[laravel::input]
#[validate(anyone)]
pub struct StoreTransferPreviewInput {
    #[validate(required, max_length(64))]
    pub source_id: String,
    pub date_from: Option<Date>,
    pub date_to: Option<Date>,
    #[validate(min_value(1), max_value(999_999), label = "limit")]
    pub limit: Option<u32>,
}

/// Counts what a run with these filters would move. It only reads metadata, so it needs no approval.
pub async fn store(
    Authenticated(user): Authenticated<User>,
    server: Server,
    input: ValidRequest<StoreTransferPreviewInput>,
) -> laravel::Result<Json<serde_json::Value>> {
    ensure_transfers_authorized(&user).await?;
    user.ensure_server_access(server.id).await?;
    enforce_transfer_rate_limit(user.id).await?;

    let preview = preview_transfer(&server, &input.source_id, input.date_from, input.date_to, input.limit).await;
    Ok(Json(match preview {
        Ok(preview) => serde_json::json!({ "preview": preview }),
        Err(err) => serde_json::json!({ "error": err }),
    }))
}
