use laravel::auth::Authenticated;
use laravel::inertia::{self, Page, props};
use laravel::model::{create, update};
use laravel::prelude::*;
use laravel::rate_limit::{self, Limit};
use laravel::time::{SignedDuration, Timestamp, civil::Date};
use laravel::validation::{ValidRequest, invalid};

use crate::access::detect_client_ip;
use crate::http::handlers::ops::generate_nonce;
use crate::models::{AuditLog, ChangeRequest, Server, TransferRun, User};
use crate::notifications;
use crate::transfers::{
    CHANGE_REQUEST_KIND, HostTransfer, TransferCatalog, TransferPlan, has_recent_dry_run, list_catalog, start_transfer,
    stop_transfer, sync_transfers,
};

#[laravel::input]
#[validate(anyone)]
pub struct StoreTransferInput {
    #[validate(required, max_length(64))]
    pub source_id: String,
    #[validate(required, max_length(64))]
    pub remote_id: String,
    #[validate(max_length(64))]
    pub file_list_id: Option<String>,
    pub date_from: Option<Date>,
    pub date_to: Option<Date>,
    #[validate(required, one_of("dry-run", "move"))]
    pub mode: String,
    #[serde(default)]
    pub confirm: bool,
}

async fn ensure_transfers_authorized(user: &User) -> laravel::Result<()> {
    if user.has_role("owner").await? || user.has_permission("transfers.run").await? {
        return Ok(());
    }
    Err(laravel::abort(403))
}

/// Choosing which folders and Google accounts are usable is reserved for the owner.
pub(super) async fn ensure_transfer_settings_owner(user: &User) -> laravel::Result<()> {
    if user.has_role("owner").await? {
        return Ok(());
    }
    Err(laravel::abort(403))
}

pub(super) async fn enforce_transfer_rate_limit(user_id: i64) -> laravel::Result<()> {
    let limit = Limit::per_minute(10);
    let key = format!("transfer_action:user:{user_id}");
    rate_limit::check(&key, limit).await??;
    rate_limit::hit(&key, limit).await?;
    Ok(())
}

pub async fn index(Authenticated(user): Authenticated<User>, server: Server) -> laravel::Result<Page> {
    ensure_transfers_authorized(&user).await?;

    let (catalog, host_error) = match list_catalog(&server).await {
        Ok(catalog) => (catalog, None),
        Err(err) => (TransferCatalog::default(), Some(err)),
    };

    let runs = TransferRun::query()
        .filter(TransferRun::server_id.eq(server.id))
        .order_by(TransferRun::started_at.desc())
        .limit(10)
        .get()
        .await?;

    let pending_requests = ChangeRequest::query()
        .filter(
            ChangeRequest::server_id.eq(server.id)
                & ChangeRequest::kind.eq(CHANGE_REQUEST_KIND)
                & ChangeRequest::status.eq("pending"),
        )
        .order_by(ChangeRequest::created_at.desc())
        .get()
        .await?;

    Ok(inertia::render(
        "Servers/Transfers",
        props! {
            server,
            catalog,
            hostError => host_error,
            runs,
            isOwner => user.has_role("owner").await?,
            pendingRequests => pending_requests,
        },
    ))
}

pub async fn show(
    Authenticated(user): Authenticated<User>,
    server: Server,
) -> laravel::Result<Json<serde_json::Value>> {
    ensure_transfers_authorized(&user).await?;
    Ok(Json(match sync_transfers(&server).await? {
        Ok(host) => serde_json::json!({ "transfer": host }),
        Err(err) => serde_json::json!({ "error": err }),
    }))
}

pub async fn store(
    Authenticated(user): Authenticated<User>,
    server: Server,
    session: Session,
    input: ValidRequest<StoreTransferInput>,
) -> laravel::Result<Redirect> {
    ensure_transfers_authorized(&user).await?;
    enforce_transfer_rate_limit(user.id).await?;

    if input.mode == "move" && !input.confirm {
        invalid!(confirm => "Konfirmasi diperlukan: file di server akan dihapus setelah terkirim.");
    }

    let catalog = match list_catalog(&server).await {
        Ok(catalog) => catalog,
        Err(err) => invalid!(source_id => err),
    };
    let plan = match TransferPlan::resolve(
        &catalog,
        &input.source_id,
        &input.remote_id,
        input.file_list_id.as_deref(),
        input.date_from,
        input.date_to,
    ) {
        Ok(plan) => plan,
        Err(err) => invalid!(source_id => err),
    };
    let requester_ip = detect_client_ip(input.request()).ip;

    if input.mode == "move" {
        if let Err(err) = sync_transfers(&server).await? {
            invalid!(source_id => err);
        }
        if !has_recent_dry_run(server.id, &plan).await? {
            invalid!(mode => "Jalankan Dry-Run dengan pilihan yang sama sampai sukses dulu (berlaku 24 jam).");
        }
        request_move_approval(&server, &user, &plan, requester_ip).await?;
        session.flash(
            "status",
            "Permintaan pindah file dikirim untuk approval owner (berlaku 15 menit).",
        );
        return Ok(Redirect::back());
    }

    let run = match start_transfer(&server, Some(user.id), &plan, "dry-run").await? {
        Ok(run) => run,
        Err(err) => invalid!(source_id => err),
    };
    AuditLog::record(
        Some(user.id),
        "transfer.started",
        "transfer_run",
        Some(run.id.to_string()),
        Some(serde_json::json!({ "server_id": server.id, "mode": run.mode, "plan": plan })),
        Some(requester_ip),
    )
    .await?;

    session.flash("status", "Dry-Run dimulai. Belum ada file yang dipindah.");
    Ok(Redirect::back())
}

async fn request_move_approval(
    server: &Server,
    user: &User,
    plan: &TransferPlan,
    requester_ip: String,
) -> laravel::Result<()> {
    let nonce = generate_nonce();
    let expires_at: Timestamp = (laravel::now() + SignedDuration::from_secs(15 * 60)).into();
    let mut cr = create!(ChangeRequest {
        kind: CHANGE_REQUEST_KIND,
        server_id: server.id,
        requested_by: Some(user.id),
        requester_ip: requester_ip.clone(),
        payload: serde_json::to_value(plan)?,
        status: "pending",
        nonce: nonce.clone(),
        expires_at,
        telegram_message_id: None,
        decided_by_telegram: None,
        decided_at: None,
        applied_at: None,
        result: None,
    })
    .await?;

    let prompt = format!(
        "📦 Approval: pindah file ke Google Drive\nServer: {}\nDari: {}\nKe: {}\nFilter: {}\n⚠️ File di server DIHAPUS setelah terkirim.\nDiminta oleh {} dari {requester_ip}\n(berlaku 15 menit)",
        server.label,
        plan.source_path,
        plan.remote_target,
        plan.filter_label(),
        user.email,
    );
    match notifications::send_approval_prompt(&prompt, cr.id, &nonce).await {
        Ok(msg_id) => {
            update!(cr {
                telegram_message_id: Some(msg_id),
            })
            .await?;
        }
        Err(err) => {
            tracing::warn!(change_request_id = cr.id, error = %err, "Failed sending transfer approval prompt");
        }
    }

    AuditLog::record(
        Some(user.id),
        "transfer.requested",
        "change_request",
        Some(cr.id.to_string()),
        Some(serde_json::json!({ "server_id": server.id, "plan": plan })),
        Some(requester_ip),
    )
    .await?;
    Ok(())
}

pub async fn destroy(
    Authenticated(user): Authenticated<User>,
    server: Server,
    session: Session,
    request: Request,
) -> laravel::Result<Redirect> {
    ensure_transfers_authorized(&user).await?;

    let HostTransfer { run_id, .. } = match stop_transfer(&server).await {
        Ok(host) => host,
        Err(err) => invalid!(transfer => err),
    };
    AuditLog::record(
        Some(user.id),
        "transfer.stopped",
        "transfer_run",
        run_id,
        Some(serde_json::json!({ "server_id": server.id })),
        Some(detect_client_ip(&request).ip),
    )
    .await?;

    session.flash(
        "status",
        "Transfer sedang dihentikan. File yang belum selesai tetap ada di server.",
    );
    Ok(Redirect::back())
}
