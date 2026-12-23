use std::io::Read;

use laravel::auth::Authenticated;
use laravel::inertia::{self, Page, props};
use laravel::model::{create, update};
use laravel::prelude::*;
use laravel::rate_limit::{self, Limit};
use laravel::time::{SignedDuration, Timestamp};
use laravel::validation::{ValidRequest, invalid};
use sha2::{Digest, Sha256};

use crate::access::detect_client_ip;
use crate::models::{AuditLog, ChangeRequest, OpsExecution, Server, User};
use crate::notifications;
use crate::ops::{
    OpsAppInfo, execute_ops_and_record_with_timeout, is_write_op, list_ops, resolve_op_timeout_secs,
    validate_ops_identifier,
};

#[laravel::input]
#[validate(anyone)]
pub struct RunOpsInput {
    #[validate(required)]
    pub app_id: String,
    #[validate(required)]
    pub op: String,
    #[serde(default)]
    pub confirm: bool,
}

async fn ensure_ops_authorized(user: &User) -> laravel::Result<bool> {
    let is_owner = user.has_role("owner").await?;
    let is_operator = user.has_role("operator").await?;
    let has_perm = user.has_permission("ops.run").await?;
    if !is_owner && !is_operator && !has_perm {
        return Err(laravel::abort(403));
    }
    Ok(is_owner)
}

async fn enforce_ops_rate_limit(user_id: i64) -> laravel::Result<()> {
    let limit = Limit::per_minute(5);
    let key = format!("ops_action:user:{user_id}");
    rate_limit::check(&key, limit).await??;
    rate_limit::hit(&key, limit).await?;
    Ok(())
}

pub(crate) fn generate_nonce() -> String {
    let mut bytes = [0u8; 24];
    if let Ok(mut f) = std::fs::File::open("/dev/urandom") {
        let _ = f.read_exact(&mut bytes);
    }
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    hasher.update(laravel::now().to_string().as_bytes());
    hex::encode(hasher.finalize())
}

pub async fn index(Authenticated(user): Authenticated<User>, server: Server) -> laravel::Result<Page> {
    let is_owner = ensure_ops_authorized(&user).await?;

    let (apps, ops, read_only_ops, ops_error) = match list_ops(&server).await {
        Ok(res) => (res.apps, res.ops, res.read_only_ops, None),
        Err(err) => (Vec::<OpsAppInfo>::new(), Vec::new(), Vec::new(), Some(err)),
    };

    let executions = OpsExecution::query()
        .filter(OpsExecution::server_id.eq(server.id))
        .order_by(OpsExecution::requested_at.desc())
        .limit(10)
        .get()
        .await?;

    let pending_requests = ChangeRequest::query()
        .filter(
            ChangeRequest::server_id.eq(server.id)
                & ChangeRequest::kind.eq("ops.git_pull")
                & ChangeRequest::status.eq("pending"),
        )
        .order_by(ChangeRequest::created_at.desc())
        .get()
        .await?;

    Ok(inertia::render(
        "Servers/Ops",
        props! {
            server,
            apps,
            ops,
            readOnlyOps => read_only_ops,
            opsError => ops_error,
            executions,
            pendingRequests => pending_requests,
            isOwner => is_owner,
        },
    ))
}

pub async fn run(
    Authenticated(user): Authenticated<User>,
    server: Server,
    session: Session,
    input: ValidRequest<RunOpsInput>,
) -> laravel::Result<Redirect> {
    ensure_ops_authorized(&user).await?;
    enforce_ops_rate_limit(user.id).await?;

    let app_id = match validate_ops_identifier(&input.app_id) {
        Ok(id) => id,
        Err(msg) => invalid!(app_id => msg),
    };
    let op = match validate_ops_identifier(&input.op) {
        Ok(o) => o,
        Err(msg) => invalid!(op => msg),
    };

    let list_res = match list_ops(&server).await {
        Ok(res) => res,
        Err(err) => invalid!(app_id => err),
    };

    let Some(app) = list_res.apps.into_iter().find(|a| a.id == app_id) else {
        invalid!(app_id => "app_id tidak terdaftar di allowlist host target.");
    };

    let allowed_ops = if !app.ops.is_empty() { &app.ops } else { &list_res.ops };
    if !allowed_ops.iter().any(|allowed| allowed == &op) {
        invalid!(op => format!("Operasi `{op}` tidak diizinkan untuk app `{}`.", app.id));
    }

    let op_timeout = resolve_op_timeout_secs(&list_res.op_timeouts, &op);
    let requester_ip = detect_client_ip(input.request()).ip;
    let now: Timestamp = laravel::now().into();

    if is_write_op(&list_res.read_only_ops, &op) {
        if !input.confirm {
            invalid!(confirm => format!("Konfirmasi diperlukan untuk menjalankan `{op}`."));
        }

        let nonce = generate_nonce();
        let expires_at: Timestamp = (laravel::now() + SignedDuration::from_secs(15 * 60)).into();

        let mut cr = create!(ChangeRequest {
            kind: "ops.git_pull",
            server_id: server.id,
            requested_by: Some(user.id),
            requester_ip: requester_ip.clone(),
            payload: serde_json::json!({
                "app_id": app.id,
                "app_path": app.path,
                "branch": app.branch,
                "op": op,
                "timeout_seconds": op_timeout,
            }),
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

        let op_label = if op == "pull" {
            "git pull --ff-only"
        } else {
            op.as_str()
        };
        let prompt = format!(
            "🚀 Approval: {op_label}\nServer: {}\nApp: {} ({})\nBranch: {}\nDiminta oleh {} dari {}\n(berlaku 15 menit)",
            server.label, app.id, app.path, app.branch, user.email, requester_ip
        );

        match notifications::send_approval_prompt(&prompt, cr.id, &nonce).await {
            Ok(msg_id) => {
                update!(cr {
                    telegram_message_id: Some(msg_id),
                })
                .await?;
            }
            Err(err) => {
                tracing::warn!(change_request_id = cr.id, error = %err, "Failed sending Ops Telegram approval prompt");
            }
        }

        AuditLog::record(
            Some(user.id),
            "ops.requested",
            "change_request",
            Some(cr.id.to_string()),
            Some(serde_json::json!({
                "kind": "ops.git_pull",
                "server_id": server.id,
                "app_id": app.id,
                "app_path": app.path,
                "op": op,
            })),
            Some(requester_ip),
        )
        .await?;

        session.flash(
            "status",
            format!(
                "Permintaan `{}` untuk `{}` di {} dikirim ke Telegram untuk approval (berlaku 15 menit).",
                op, app.id, server.label
            ),
        );
        return Ok(Redirect::back());
    }

    let exec =
        execute_ops_and_record_with_timeout(&server, Some(user.id), &app.id, &app.path, &op, now, op_timeout).await?;

    AuditLog::record(
        Some(user.id),
        "ops.executed",
        "ops_execution",
        Some(exec.id.to_string()),
        Some(serde_json::json!({
            "server_id": server.id,
            "app_id": exec.app_id,
            "app_path": exec.app_path,
            "op": exec.op,
            "status": exec.status,
            "exit_code": exec.exit_code,
        })),
        Some(requester_ip),
    )
    .await?;

    session.flash(
        "status",
        format!(
            "Ops `{}` pada `{}` selesai: {} (exit {:?}).",
            exec.op,
            exec.app_id,
            exec.status.to_uppercase(),
            exec.exit_code.unwrap_or(-1)
        ),
    );
    Ok(Redirect::back())
}
