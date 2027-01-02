use laravel::auth::Authenticated;
use laravel::db;
use laravel::inertia::{self, Page, props};
use laravel::model::create;
use laravel::prelude::*;
use laravel::rate_limit::{self, Limit};
use laravel::time::{SignedDuration, Timestamp, civil::Date};
use laravel::validation::{ValidRequest, invalid};

use crate::access::{detect_client_ip, is_access_locked};
use crate::http::handlers::ops::generate_nonce;
use crate::models::{AuditLog, ChangeRequest, Server, TransferRun, User};
use crate::notifications;
use crate::ops::run_readonly_shell;
use crate::transfers::{
    CHANGE_REQUEST_KIND, HostTransfer, TransferCatalog, TransferPlan, fresh_source_access, has_recent_dry_run,
    list_catalog, remembered_remote_checks, start_transfer, stop_transfer, sync_transfers,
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
    #[validate(min_value(1), max_value(999_999), label = "limit")]
    pub limit: Option<u32>,
    #[validate(required, one_of(["dry-run", "move"]))]
    pub mode: String,
    #[serde(default)]
    pub confirm: bool,
}

pub(super) async fn ensure_transfers_authorized(user: &User) -> laravel::Result<()> {
    if user.has_role("owner").await? || user.has_permission("transfers.run").await? {
        return Ok(());
    }
    Err(laravel::abort(403))
}

/// Choosing which folders and Google accounts are usable requires `owner` role or `transfers.manage`.
pub(super) async fn ensure_transfer_settings_owner(user: &User) -> laravel::Result<()> {
    if user.has_role("owner").await? || user.has_permission("transfers.manage").await? {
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

#[laravel::input]
#[validate(anyone)]
pub struct TerminalInput {
    #[serde(default)]
    pub cwd: String,
    #[validate(required, max_length(256))]
    pub command: String,
}

fn shell_quote(raw: &str) -> String {
    format!("'{}'", raw.replace('\'', "'\\''"))
}

fn validate_safe_arg(arg: &str) -> Result<(), &'static str> {
    if arg.is_empty() {
        return Err("Argumen kosong tidak valid.");
    }
    if arg.chars().any(|c| {
        matches!(
            c,
            ';' | '&' | '|' | '`' | '$' | '>' | '<' | '(' | ')' | '{' | '}' | '\n' | '\r' | '\0' | '\\'
        )
    }) {
        return Err("Karakter shell tidak diizinkan (hanya command read-only tanpa pipe/chain).");
    }
    Ok(())
}

pub async fn terminal(
    Authenticated(user): Authenticated<User>,
    server: Server,
    input: ValidRequest<TerminalInput>,
) -> laravel::Result<laravel::http::Json<serde_json::Value>> {
    ensure_transfers_authorized(&user).await?;
    user.ensure_server_access(server.id).await?;

    let limit = Limit::per_minute(30);
    let rl_key = format!("transfer_terminal:user:{}", user.id);
    rate_limit::check(&rl_key, limit).await??;
    rate_limit::hit(&rl_key, limit).await?;

    let raw_cmd = input.command.trim();
    if raw_cmd.is_empty() {
        return Ok(laravel::http::Json(serde_json::json!({
            "ok": false,
            "cwd": if input.cwd.trim().is_empty() { "/" } else { input.cwd.trim() },
            "output": "Perintah tidak boleh kosong.",
        })));
    }
    if let Err(msg) = validate_safe_arg(raw_cmd) {
        return Ok(laravel::http::Json(serde_json::json!({
            "ok": false,
            "cwd": if input.cwd.trim().is_empty() { "/" } else { input.cwd.trim() },
            "output": msg,
        })));
    }

    let current_cwd = {
        let trimmed = input.cwd.trim();
        if trimmed.is_empty() { "/" } else { trimmed }
    };
    if let Err(msg) = validate_safe_arg(current_cwd) {
        return Ok(laravel::http::Json(serde_json::json!({
            "ok": false,
            "cwd": "/",
            "output": msg,
        })));
    }

    let parts: Vec<&str> = raw_cmd.split_whitespace().collect();
    let cmd_name = parts[0];
    let args = &parts[1..];

    if cmd_name == "help" {
        return Ok(laravel::http::Json(serde_json::json!({
            "ok": true,
            "cwd": current_cwd,
            "output": "Perintah read-only yang didukung:\n  pwd              Tampilkan direktori aktif\n  cd <path>        Pindah direktori (misal: cd /var/www atau cd ..)\n  ls [opsi] [path] Daftar isi folder (-l, -a, -la, -lh, -lah)\n  ll [path]        Alias untuk ls -lh\n  du [path]        Ukuran direktori/file (du -sh)\n  df               Penggunaan disk (df -h)\n  stat <path>      Detail metadata file/folder\n  head <file>      50 baris pertama file\n  tail <file>      50 baris terakhir file\n  clear            Bersihkan layar terminal",
        })));
    }

    let quoted_cwd = shell_quote(current_cwd);
    let mut new_cwd = current_cwd.to_owned();

    let remote_shell = match cmd_name {
        "pwd" => {
            if !args.is_empty() {
                return Ok(laravel::http::Json(serde_json::json!({
                    "ok": false, "cwd": current_cwd, "output": "Penggunaan: pwd"
                })));
            }
            format!("cd {quoted_cwd} && pwd -P")
        }
        "cd" => {
            let target = args.first().copied().unwrap_or("/");
            if args.len() > 1 {
                return Ok(laravel::http::Json(serde_json::json!({
                    "ok": false, "cwd": current_cwd, "output": "Penggunaan: cd <path>"
                })));
            }
            format!("cd {quoted_cwd} && cd {} && pwd -P", shell_quote(target))
        }
        "ls" | "ll" => {
            let mut flags: Vec<&str> = if cmd_name == "ll" { vec!["-lh"] } else { Vec::new() };
            let mut target: Option<&str> = None;
            for &arg in args {
                if arg.starts_with('-') {
                    if !matches!(arg, "-l" | "-a" | "-la" | "-al" | "-lh" | "-lah" | "-alh" | "-h") {
                        return Ok(laravel::http::Json(serde_json::json!({
                            "ok": false,
                            "cwd": current_cwd,
                            "output": format!("Flag '{arg}' tidak diizinkan. Gunakan: -l, -a, -la, -lh, -lah"),
                        })));
                    }
                    flags.push(arg);
                } else if target.is_none() {
                    target = Some(arg);
                } else {
                    return Ok(laravel::http::Json(serde_json::json!({
                        "ok": false, "cwd": current_cwd, "output": "Maksimal 1 target path untuk ls."
                    })));
                }
            }
            let flag_str = if flags.is_empty() {
                "-la".to_owned()
            } else {
                flags.join(" ")
            };
            match target {
                Some(t) => format!("cd {quoted_cwd} && ls {flag_str} {}", shell_quote(t)),
                None => format!("cd {quoted_cwd} && ls {flag_str}"),
            }
        }
        "du" => {
            if args.len() > 1 {
                return Ok(laravel::http::Json(serde_json::json!({
                    "ok": false, "cwd": current_cwd, "output": "Penggunaan: du [path]"
                })));
            }
            let target = args.first().copied().unwrap_or(".");
            format!("cd {quoted_cwd} && du -sh {}", shell_quote(target))
        }
        "df" => {
            if !args.is_empty() {
                return Ok(laravel::http::Json(serde_json::json!({
                    "ok": false, "cwd": current_cwd, "output": "Penggunaan: df"
                })));
            }
            "df -h".to_owned()
        }
        "stat" | "head" | "tail" => {
            if args.len() != 1 {
                return Ok(laravel::http::Json(serde_json::json!({
                    "ok": false,
                    "cwd": current_cwd,
                    "output": format!("Penggunaan: {cmd_name} <path>"),
                })));
            }
            let target = shell_quote(args[0]);
            match cmd_name {
                "stat" => format!("cd {quoted_cwd} && stat {target}"),
                "head" => format!("cd {quoted_cwd} && head -n 50 {target}"),
                _ => format!("cd {quoted_cwd} && tail -n 50 {target}"),
            }
        }
        other => {
            return Ok(laravel::http::Json(serde_json::json!({
                "ok": false,
                "cwd": current_cwd,
                "output": format!("Perintah '{other}' tidak diizinkan (mode read-only). Ketik 'help' untuk daftar perintah."),
            })));
        }
    };

    let ip = detect_client_ip(input.request()).ip;
    AuditLog::record(
        Some(user.id),
        "transfers.terminal",
        "server",
        Some(server.id.to_string()),
        Some(serde_json::json!({
            "cwd": current_cwd,
            "command": raw_cmd,
        })),
        Some(ip),
    )
    .await?;

    match run_readonly_shell(&server, &remote_shell).await {
        Ok(out) => {
            let output_text = if cmd_name == "cd" {
                let resolved = out.lines().last().unwrap_or(current_cwd).trim();
                if !resolved.is_empty() {
                    new_cwd = resolved.to_owned();
                }
                String::new()
            } else {
                out
            };
            Ok(laravel::http::Json(serde_json::json!({
                "ok": true,
                "cwd": new_cwd,
                "output": output_text,
            })))
        }
        Err(err) => Ok(laravel::http::Json(serde_json::json!({
            "ok": false,
            "cwd": current_cwd,
            "output": err,
        }))),
    }
}

/// A move waiting for the owner. `can_decide` follows the same rule as Access Control: only an owner
/// on the requester's own IP may decide here; anyone else decides in Telegram.
#[derive(serde::Serialize)]
struct PendingMove {
    id: i64,
    payload: serde_json::Value,
    expires_at: Timestamp,
    requested_by: String,
    can_decide: bool,
    telegram_sent: bool,
}

pub async fn index(
    Authenticated(user): Authenticated<User>,
    server: Server,
    request: Request,
) -> laravel::Result<Page> {
    ensure_transfers_authorized(&user).await?;
    user.ensure_server_access(server.id).await?;

    let (catalog, host_error) = match list_catalog(&server).await {
        Ok(catalog) => (catalog, None),
        Err(err) => (TransferCatalog::default(), Some(err)),
    };

    let remote_checks = remembered_remote_checks(&server, &catalog.remotes).await?;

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
    let pending_requests = pending_moves(&user, pending_requests, &request).await?;

    let can_manage_settings = user.has_role("owner").await? || user.has_permission("transfers.manage").await?;
    let file_counts = count_files_by_status(&runs).await?;

    Ok(inertia::render(
        "Servers/Transfers",
        props! {
            server,
            catalog,
            remoteChecks => remote_checks,
            hostError => host_error,
            runs,
            fileCounts => file_counts,
            isOwner => can_manage_settings,
            pendingRequests => pending_requests,
        },
    ))
}

async fn pending_moves(
    user: &User,
    requests: Vec<ChangeRequest>,
    request: &Request,
) -> laravel::Result<Vec<PendingMove>> {
    let may_decide = user.has_role("owner").await? && !is_access_locked().await;
    let ip = detect_client_ip(request).ip;
    let mut moves = Vec::with_capacity(requests.len());
    for cr in requests {
        let requested_by = match cr.requested_by {
            Some(id) => User::find(id).await?.map(|u| u.name),
            None => None,
        }
        .unwrap_or_else(|| "System".to_owned());
        moves.push(PendingMove {
            id: cr.id,
            can_decide: may_decide && cr.requester_ip == ip,
            telegram_sent: cr.telegram_message_id.is_some(),
            payload: cr.payload,
            expires_at: cr.expires_at,
            requested_by,
        });
    }
    Ok(moves)
}

/// `{ "<run id>": { "<status>": count } }` for the runs on the page.
async fn count_files_by_status(runs: &[TransferRun]) -> laravel::Result<serde_json::Value> {
    let ids: Vec<i64> = runs.iter().map(|run| run.id).collect();
    let mut counts = serde_json::Map::new();
    if ids.is_empty() {
        return Ok(counts.into());
    }
    let rows = db::query!(
        "SELECT transfer_run_id, status, COUNT(*) AS total FROM transfer_files WHERE transfer_run_id IN ({...ids}) GROUP BY transfer_run_id, status"
    )
    .select()
    .await?;
    for row in rows {
        let run_id: i64 = row.try_get("transfer_run_id")?;
        let status: String = row.try_get("status")?;
        let total: i64 = row.try_get("total")?;
        counts
            .entry(run_id.to_string())
            .or_insert_with(|| serde_json::json!({}))[status] = total.into();
    }
    Ok(counts.into())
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
        input.limit,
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
        match fresh_source_access(&server, &plan.source_id).await? {
            Ok(access) => {
                if let Some(blocker) = access.move_blocker() {
                    invalid!(mode => blocker);
                }
            }
            Err(err) => invalid!(source_id => err),
        }
        match request_move_approval(&server, &user, &plan, requester_ip).await? {
            (_, None) => session.flash(
                "status",
                "Permintaan pindah file dikirim untuk approval owner (berlaku 15 menit).",
            ),
            (id, Some(err)) => session.flash("warning", notifications::approval_not_sent_notice(id, &err)),
        }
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
) -> laravel::Result<(i64, Option<String>)> {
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
    let not_sent = notifications::request_owner_approval(&mut cr, &prompt).await?;

    AuditLog::record(
        Some(user.id),
        "transfer.requested",
        "change_request",
        Some(cr.id.to_string()),
        Some(serde_json::json!({ "server_id": server.id, "plan": plan })),
        Some(requester_ip),
    )
    .await?;
    Ok((cr.id, not_sent))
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
