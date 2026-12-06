use std::collections::{HashMap, HashSet};
use std::io::Read;
use std::sync::atomic::{AtomicU64, Ordering};

use laravel::auth::Authenticated;
use laravel::inertia::{self, Page, props};
use laravel::model::{create, update};
use laravel::prelude::*;
use laravel::rate_limit::{self, Limit};
use laravel::time::{SignedDuration, Timestamp};
use laravel::validation::{ValidRequest, invalid};
use serde::Serialize;

use crate::access::{
    ACCESS_LOCKED_SETTING_KEY, ALLOWED_PORTS, detect_client_ip, is_access_locked, port_purpose, requires_approval,
    run_sentinel_access, ttl_seconds, validate_single_ip,
};
use crate::models::{AccessEvent, AccessRule, AuditLog, ChangeRequest, Menu, ProbeResult, Server, User};
use crate::notifications;

static NONCE_COUNTER: AtomicU64 = AtomicU64::new(1);

fn generate_nonce() -> String {
    let mut buf = [0u8; 16];
    if let Ok(mut f) = std::fs::File::open("/dev/urandom")
        && f.read_exact(&mut buf).is_ok()
    {
        return buf.iter().map(|b| format!("{b:02x}")).collect();
    }
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos() as u64)
        .unwrap_or(0);
    let seq = NONCE_COUNTER.fetch_add(1, Ordering::Relaxed);
    format!("{nanos:016x}{seq:016x}")
}

#[derive(Serialize)]
pub struct AccessServerItem {
    id: i64,
    label: String,
    hostname: String,
    provider: String,
    environment: String,
    has_ssh_secret: bool,
}

#[derive(Serialize)]
pub struct AccessRuleItem {
    id: i64,
    server_id: i64,
    server_label: String,
    ip: String,
    port: i32,
    purpose: Option<String>,
    created_by: Option<i64>,
    creator_name: String,
    creator_email: String,
    created_ip: String,
    expires_at: Timestamp,
    revoked_at: Option<Timestamp>,
    status: String,
    notes: Option<String>,
    created_at: Timestamp,
    can_revoke: bool,
    can_delete: bool,
}

#[derive(Serialize)]
pub struct AccessEventItem {
    id: i64,
    rule_id: Option<i64>,
    server_id: i64,
    server_label: String,
    action: String,
    ip: String,
    port: Option<i32>,
    result: String,
    output: Option<String>,
    actor_name: String,
    actor_ip: Option<String>,
    created_at: Timestamp,
}

#[derive(Serialize)]
pub struct ChangeRequestItem {
    id: i64,
    kind: String,
    server_id: i64,
    server_label: String,
    requester_name: String,
    requester_ip: String,
    payload: serde_json::Value,
    status: String,
    expires_at: Timestamp,
    result: Option<String>,
    created_at: Timestamp,
    can_decide_inline: bool,
}

#[derive(Serialize)]
pub struct BannedServerIps {
    server_id: i64,
    server_label: String,
    hostname: String,
    observed_at: Option<Timestamp>,
    banned_ips: Vec<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AccessPageData {
    pub servers: Vec<AccessServerItem>,
    pub rules: Vec<AccessRuleItem>,
    pub events: Vec<AccessEventItem>,
    pub change_requests: Vec<ChangeRequestItem>,
    pub banned_by_server: Vec<BannedServerIps>,
    pub detected_ip: crate::access::DetectedClientIp,
    pub locked: bool,
    pub is_owner: bool,
    pub current_user_id: i64,
}

#[laravel::input]
#[validate(anyone)]
pub struct CreateAccessRuleInput {
    pub server_id: i64,
    pub port: i32,
    #[validate(required)]
    pub ttl: String,
    #[serde(default)]
    pub ip: Option<String>,
    #[serde(default)]
    pub notes: Option<String>,
}

#[laravel::input]
#[validate(anyone)]
pub struct UnbanIpInput {
    pub server_id: i64,
    #[serde(default)]
    pub ip: Option<String>,
}

#[laravel::input]
#[validate(anyone)]
pub struct LockAccessInput {
    #[validate(required)]
    pub confirmation: String,
}

async fn ensure_owner_or_operator(user: &User) -> laravel::Result<bool> {
    let is_owner = user.has_role("owner").await?;
    let is_operator = user.has_role("operator").await?;
    if !is_owner && !is_operator {
        return Err(laravel::abort(403));
    }
    Ok(is_owner)
}

async fn ensure_unlocked() -> laravel::Result<()> {
    if is_access_locked().await {
        return Err(laravel::abort(423));
    }
    Ok(())
}

async fn enforce_access_rate_limit(user_id: i64) -> laravel::Result<()> {
    let limit = Limit::per_minute(5);
    let key = format!("access_action:user:{user_id}");
    rate_limit::check(&key, limit).await??;
    rate_limit::hit(&key, limit).await?;
    Ok(())
}

fn spawn_telegram(msg: String) {
    laravel::task::spawn(async move {
        if let Err(err) = notifications::send_test_message(&msg).await {
            tracing::warn!(error = %err, "Access Telegram notification failed");
        }
    });
}

pub async fn load_access_page_data(user: &User, request: &Request, is_owner: bool) -> laravel::Result<AccessPageData> {
    let detected = detect_client_ip(request);
    let locked = is_access_locked().await;

    let servers = Server::query()
        .filter(Server::lifecycle_status.eq("active"))
        .order_by(Server::label.asc())
        .get()
        .await?;

    let server_labels: HashMap<i64, String> = servers.iter().map(|s| (s.id, s.label.clone())).collect();

    let users = User::query().get().await?;
    let user_map: HashMap<i64, (String, String)> = users.into_iter().map(|u| (u.id, (u.name, u.email))).collect();

    let rules = AccessRule::query()
        .order_by(AccessRule::created_at.desc())
        .limit(200)
        .get()
        .await?;

    let rule_items: Vec<AccessRuleItem> = rules
        .into_iter()
        .map(|r| {
            let (creator_name, creator_email) = r
                .created_by
                .and_then(|id| user_map.get(&id).cloned())
                .unwrap_or_else(|| ("System".to_owned(), "-".to_owned()));
            let can_revoke = r.status == "active" && (is_owner || r.created_by == Some(user.id));
            let can_delete = r.status != "active" && (is_owner || r.created_by == Some(user.id));
            AccessRuleItem {
                id: r.id,
                server_id: r.server_id,
                server_label: server_labels
                    .get(&r.server_id)
                    .cloned()
                    .unwrap_or_else(|| format!("server#{}", r.server_id)),
                ip: r.ip,
                port: r.port,
                purpose: r.purpose,
                created_by: r.created_by,
                creator_name,
                creator_email,
                created_ip: r.created_ip,
                expires_at: r.expires_at,
                revoked_at: r.revoked_at,
                status: r.status,
                notes: r.notes,
                created_at: r.created_at,
                can_revoke,
                can_delete,
            }
        })
        .collect();

    let events = AccessEvent::query()
        .order_by(AccessEvent::created_at.desc())
        .limit(50)
        .get()
        .await?;

    let event_items: Vec<AccessEventItem> = events
        .into_iter()
        .map(|e| {
            let actor_name = e
                .actor_id
                .and_then(|id| user_map.get(&id).map(|(n, _)| n.clone()))
                .unwrap_or_else(|| "System".to_owned());
            AccessEventItem {
                id: e.id,
                rule_id: e.rule_id,
                server_id: e.server_id,
                server_label: server_labels
                    .get(&e.server_id)
                    .cloned()
                    .unwrap_or_else(|| format!("server#{}", e.server_id)),
                action: e.action,
                ip: e.ip,
                port: e.port,
                result: e.result,
                output: e.output,
                actor_name,
                actor_ip: e.actor_ip,
                created_at: e.created_at,
            }
        })
        .collect();

    let change_requests = ChangeRequest::query()
        .order_by(ChangeRequest::created_at.desc())
        .limit(50)
        .get()
        .await?;

    let change_request_items: Vec<ChangeRequestItem> = change_requests
        .into_iter()
        .map(|cr| {
            let requester_name = cr
                .requested_by
                .and_then(|id| user_map.get(&id).map(|(n, _)| n.clone()))
                .unwrap_or_else(|| "System".to_owned());
            let can_decide_inline = is_owner && cr.status == "pending" && cr.requester_ip == detected.ip;
            ChangeRequestItem {
                id: cr.id,
                kind: cr.kind,
                server_id: cr.server_id,
                server_label: server_labels
                    .get(&cr.server_id)
                    .cloned()
                    .unwrap_or_else(|| format!("server#{}", cr.server_id)),
                requester_name,
                requester_ip: cr.requester_ip,
                payload: cr.payload,
                status: cr.status,
                expires_at: cr.expires_at,
                result: cr.result,
                created_at: cr.created_at,
                can_decide_inline,
            }
        })
        .collect();

    let mut banned_by_server = Vec::with_capacity(servers.len());
    for server in &servers {
        let probes = ProbeResult::query()
            .filter(ProbeResult::server_id.eq(server.id))
            .order_by(ProbeResult::observed_at.desc())
            .limit(10)
            .get()
            .await?;

        let mut observed_at = None;
        let mut banned_ips = Vec::new();
        for probe in probes {
            if let Some(fail2ban) = probe.metrics.get("fail2ban").and_then(|v| v.as_object()) {
                observed_at = Some(probe.observed_at);
                if let Some(arr) = fail2ban.get("banned_ips").and_then(|v| v.as_array()) {
                    let mut seen = HashSet::new();
                    for item in arr {
                        if let Some(ip_str) = item.as_str() {
                            let trimmed = ip_str.trim();
                            if !trimmed.is_empty() && seen.insert(trimmed.to_owned()) {
                                banned_ips.push(trimmed.to_owned());
                            }
                        }
                    }
                }
                break;
            }
        }

        banned_by_server.push(BannedServerIps {
            server_id: server.id,
            server_label: server.label.clone(),
            hostname: server.hostname.clone(),
            observed_at,
            banned_ips,
        });
    }

    let server_items: Vec<AccessServerItem> = servers
        .into_iter()
        .map(|s| AccessServerItem {
            id: s.id,
            label: s.label,
            hostname: s.hostname,
            provider: s.provider,
            environment: s.environment,
            has_ssh_secret: s
                .secret_reference
                .as_deref()
                .map(str::trim)
                .filter(|v| !v.is_empty())
                .is_some(),
        })
        .collect();

    Ok(AccessPageData {
        servers: server_items,
        rules: rule_items,
        events: event_items,
        change_requests: change_request_items,
        banned_by_server,
        detected_ip: detected,
        locked,
        is_owner,
        current_user_id: user.id,
    })
}

pub async fn index(Authenticated(user): Authenticated<User>, request: Request) -> laravel::Result<Page> {
    let is_owner = ensure_owner_or_operator(&user).await?;
    let data = load_access_page_data(&user, &request, is_owner).await?;

    Ok(inertia::render(
        "Access/Index",
        props! {
            servers => data.servers,
            rules => data.rules,
            events => data.events,
            changeRequests => data.change_requests,
            bannedByServer => data.banned_by_server,
            detectedIp => data.detected_ip,
            locked => data.locked,
            isOwner => data.is_owner,
            currentUserId => data.current_user_id,
            menus => Menu::for_user(&user).await?,
        },
    ))
}

pub async fn store_rule(
    Authenticated(user): Authenticated<User>,
    session: Session,
    form: ValidRequest<CreateAccessRuleInput>,
) -> laravel::Result<Redirect> {
    let is_owner = ensure_owner_or_operator(&user).await?;
    ensure_unlocked().await?;
    enforce_access_rate_limit(user.id).await?;

    let detected = detect_client_ip(form.request());
    let requester_ip = match validate_single_ip(&detected.ip) {
        Ok(ip) => ip.to_string(),
        Err(err) => invalid!(ip => err),
    };

    let target_ip = if let Some(ref submitted_raw) = form.ip
        && !submitted_raw.trim().is_empty()
    {
        let submitted_ip = match validate_single_ip(submitted_raw) {
            Ok(ip) => ip.to_string(),
            Err(err) => invalid!(ip => err),
        };
        if submitted_ip != requester_ip && !is_owner {
            return Err(laravel::abort(403));
        }
        submitted_ip
    } else {
        requester_ip.clone()
    };

    if !ALLOWED_PORTS.contains(&form.port) {
        invalid!(port => "Port hanya boleh 22, 3306, atau 3456.");
    }

    let Some((ttl_secs, ttl_label)) = ttl_seconds(&form.ttl) else {
        invalid!(ttl => "TTL harus 1h, 24h, atau 7d.");
    };

    let server = Server::find(form.server_id).await?.or_abort(404)?;
    if server.lifecycle_status != "active"
        || server
            .secret_reference
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .is_none()
    {
        invalid!(server_id => "Server harus berstatus active dan memiliki secret_reference SSH.");
    }

    let duplicate = AccessRule::query()
        .filter(
            AccessRule::server_id.eq(server.id)
                & AccessRule::ip.eq(target_ip.as_str())
                & AccessRule::port.eq(form.port)
                & AccessRule::status.eq("active"),
        )
        .first()
        .await?;
    if duplicate.is_some() {
        invalid!(port => "Sudah ada rule aktif untuk IP dan port ini di server tersebut.");
    }

    let needs_approval = requires_approval(&target_ip, &requester_ip, form.port, ttl_label);
    let notes = form
        .notes
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToOwned::to_owned);

    if needs_approval {
        let reason = notes
            .clone()
            .unwrap_or_else(|| "Memerlukan persetujuan owner".to_owned());
        let nonce = generate_nonce();
        let expires_at: Timestamp = (laravel::now() + SignedDuration::from_secs(15 * 60)).into();

        let mut cr = create!(ChangeRequest {
            kind: "access.allow",
            server_id: server.id,
            requested_by: Some(user.id),
            requester_ip: requester_ip.clone(),
            payload: serde_json::json!({
                "ip": target_ip,
                "port": form.port,
                "ttl": ttl_label,
                "reason": reason,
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

        create!(AccessEvent {
            rule_id: None,
            server_id: server.id,
            action: "allow",
            ip: target_ip.clone(),
            port: Some(form.port),
            result: "pending",
            output: Some(format!("Menunggu approval Telegram (change_request #{})", cr.id)),
            actor_id: Some(user.id),
            actor_ip: Some(requester_ip.clone()),
            created_at: laravel::now(),
        })
        .await?;

        let prompt = format!(
            "🔐 Approval: allow {}:{} di {} (TTL {})\nDiminta oleh {} dari {}\nAlasan: {}\n(berlaku 15 menit)",
            target_ip, form.port, server.label, ttl_label, user.email, requester_ip, reason
        );

        match notifications::send_approval_prompt(&prompt, cr.id, &nonce).await {
            Ok(msg_id) => {
                update!(cr {
                    telegram_message_id: Some(msg_id),
                })
                .await?;
            }
            Err(err) => {
                tracing::warn!(change_request_id = cr.id, error = %err, "Failed sending Telegram approval prompt");
            }
        }

        AuditLog::record(
            Some(user.id),
            "access.approval_requested",
            "change_request",
            Some(cr.id.to_string()),
            Some(serde_json::json!({
                "kind": "access.allow",
                "server": server.label,
                "ip": target_ip,
                "port": form.port,
                "ttl": ttl_label,
                "reason": reason,
            })),
            Some(requester_ip),
        )
        .await?;

        session.flash(
            "status",
            format!(
                "Permintaan allow {}:{} di {} dikirim ke Telegram untuk approval (berlaku 15 menit).",
                target_ip, form.port, server.label
            ),
        );
        return Ok(Redirect::back());
    }

    let expires_at: Timestamp = (laravel::now() + SignedDuration::from_secs(ttl_secs)).into();
    let purpose = port_purpose(form.port).to_owned();

    let mut rule = create!(AccessRule {
        server_id: server.id,
        ip: target_ip.clone(),
        port: form.port,
        purpose: Some(purpose),
        created_by: Some(user.id),
        created_ip: requester_ip.clone(),
        expires_at,
        revoked_at: None,
        status: "pending",
        notes,
    })
    .await?;

    let mut event = create!(AccessEvent {
        rule_id: Some(rule.id),
        server_id: server.id,
        action: "allow",
        ip: target_ip.clone(),
        port: Some(form.port),
        result: "pending",
        output: None,
        actor_id: Some(user.id),
        actor_ip: Some(requester_ip.clone()),
        created_at: laravel::now(),
    })
    .await?;

    let comment = format!("jagaserver:rule-{}", rule.id);
    let subcommand = format!("allow {target_ip} {} {comment}", form.port);

    match run_sentinel_access(&server, &subcommand).await {
        Ok(resp) => {
            update!(rule { status: "active" }).await?;
            update!(event {
                result: "ok",
                output: Some(resp.raw),
            })
            .await?;

            spawn_telegram(format!(
                "✅ Allow {}:{} di {} (TTL {}) oleh {}",
                target_ip, form.port, server.label, ttl_label, user.email
            ));

            AuditLog::record(
                Some(user.id),
                "access.allow",
                "access_rule",
                Some(rule.id.to_string()),
                Some(serde_json::json!({
                    "server": server.label,
                    "ip": target_ip,
                    "port": form.port,
                    "ttl": ttl_label,
                    "result": "ok",
                })),
                Some(requester_ip.clone()),
            )
            .await?;

            session.flash(
                "status",
                format!(
                    "IP {} diizinkan ke {}:{} selama {}.",
                    target_ip, server.label, form.port, ttl_label
                ),
            );
        }
        Err(err) => {
            update!(rule {
                status: "failed",
                notes: Some(err.clone()),
            })
            .await?;
            update!(event {
                result: "failed",
                output: Some(err.clone()),
            })
            .await?;

            spawn_telegram(format!(
                "❌ Allow {}:{} di {} gagal oleh {}: {}",
                target_ip, form.port, server.label, user.email, err
            ));

            AuditLog::record(
                Some(user.id),
                "access.allow",
                "access_rule",
                Some(rule.id.to_string()),
                Some(serde_json::json!({
                    "server": server.label,
                    "ip": target_ip,
                    "port": form.port,
                    "ttl": ttl_label,
                    "result": "failed",
                    "error": err,
                })),
                Some(requester_ip.clone()),
            )
            .await?;

            invalid!(server_id => err);
        }
    }

    Ok(Redirect::back())
}

pub async fn destroy_rule(
    Authenticated(user): Authenticated<User>,
    rule: AccessRule,
    session: Session,
    request: Request,
) -> laravel::Result<Redirect> {
    let method = request.method().to_string();
    let path = request.path().to_owned();
    let ip = detect_client_ip(&request).ip;
    match destroy_rule_inner(user, rule, session, request).await {
        Ok(res) => Ok(res),
        Err(err) => {
            let err_str = err.to_string();
            tracing::error!(error = %err_str, path = %path, "destroy_rule failed");
            let detail_msg = format!("🚨 Detail error {method} {path} (IP {ip}): {err_str}");
            crate::http::middleware::append_app_error_log(&detail_msg);
            spawn_telegram(detail_msg);
            Err(err)
        }
    }
}

async fn destroy_rule_inner(
    user: User,
    mut rule: AccessRule,
    session: Session,
    request: Request,
) -> laravel::Result<Redirect> {
    let is_owner = ensure_owner_or_operator(&user).await?;
    ensure_unlocked().await?;
    enforce_access_rate_limit(user.id).await?;

    if !is_owner && rule.created_by != Some(user.id) {
        return Err(laravel::abort(403));
    }

    let detected = detect_client_ip(&request);

    if rule.status != "active" {
        let rule_id = rule.id;
        let rule_ip = rule.ip.clone();
        let rule_port = rule.port;
        let rule_status = rule.status.clone();
        laravel::db::query!("UPDATE access_events SET rule_id = NULL WHERE rule_id = {rule_id}")
            .update()
            .await?;
        AccessRule::query().filter(AccessRule::id.eq(rule_id)).delete().await?;

        AuditLog::record(
            Some(user.id),
            "access.rule_deleted",
            "access_rule",
            Some(rule_id.to_string()),
            Some(serde_json::json!({
                "ip": rule_ip,
                "port": rule_port,
                "previous_status": rule_status,
            })),
            Some(detected.ip),
        )
        .await?;

        session.flash(
            "status",
            format!("Riwayat rule {rule_ip}:{rule_port} ({rule_status}) berhasil dihapus."),
        );
        return Ok(Redirect::back());
    }

    let server = Server::find(rule.server_id).await?.or_abort(404)?;

    if rule.created_by != Some(user.id) {
        let nonce = generate_nonce();
        let expires_at: Timestamp = (laravel::now() + SignedDuration::from_secs(15 * 60)).into();

        let mut cr = create!(ChangeRequest {
            kind: "access.revoke",
            server_id: server.id,
            requested_by: Some(user.id),
            requester_ip: detected.ip.clone(),
            payload: serde_json::json!({
                "rule_id": rule.id,
                "ip": rule.ip,
                "port": rule.port,
                "reason": "Revoke rule milik user lain",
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

        create!(AccessEvent {
            rule_id: Some(rule.id),
            server_id: server.id,
            action: "revoke",
            ip: rule.ip.clone(),
            port: Some(rule.port),
            result: "pending",
            output: Some(format!("Menunggu approval Telegram (change_request #{})", cr.id)),
            actor_id: Some(user.id),
            actor_ip: Some(detected.ip.clone()),
            created_at: laravel::now(),
        })
        .await?;

        let prompt = format!(
            "🔐 Approval: revoke {}:{} di {} (rule #{}, milik user lain)\nDiminta oleh {} dari {}\n(berlaku 15 menit)",
            rule.ip, rule.port, server.label, rule.id, user.email, detected.ip
        );

        if let Ok(msg_id) = notifications::send_approval_prompt(&prompt, cr.id, &nonce).await {
            update!(cr {
                telegram_message_id: Some(msg_id),
            })
            .await?;
        }

        AuditLog::record(
            Some(user.id),
            "access.approval_requested",
            "change_request",
            Some(cr.id.to_string()),
            Some(serde_json::json!({
                "kind": "access.revoke",
                "rule_id": rule.id,
                "server": server.label,
                "ip": rule.ip,
                "port": rule.port,
            })),
            Some(detected.ip),
        )
        .await?;

        session.flash(
            "status",
            format!(
                "Permintaan revoke {}:{} di {} (milik user lain) dikirim ke Telegram untuk approval.",
                rule.ip, rule.port, server.label
            ),
        );
        return Ok(Redirect::back());
    }

    let mut event = create!(AccessEvent {
        rule_id: Some(rule.id),
        server_id: server.id,
        action: "revoke",
        ip: rule.ip.clone(),
        port: Some(rule.port),
        result: "pending",
        output: None,
        actor_id: Some(user.id),
        actor_ip: Some(detected.ip.clone()),
        created_at: laravel::now(),
    })
    .await?;

    let subcommand = format!("revoke {} {}", rule.ip, rule.port);
    match run_sentinel_access(&server, &subcommand).await {
        Ok(resp) => {
            update!(rule {
                status: "revoked",
                revoked_at: Some(laravel::now()),
            })
            .await?;
            update!(event {
                result: "ok",
                output: Some(resp.raw),
            })
            .await?;

            spawn_telegram(format!(
                "🛑 Revoke {}:{} di {} oleh {}",
                rule.ip, rule.port, server.label, user.email
            ));

            AuditLog::record(
                Some(user.id),
                "access.revoke",
                "access_rule",
                Some(rule.id.to_string()),
                Some(serde_json::json!({
                    "server": server.label,
                    "ip": rule.ip,
                    "port": rule.port,
                    "result": "ok",
                })),
                Some(detected.ip),
            )
            .await?;

            session.flash(
                "status",
                format!("Rule {}:{} di {} telah dicabut.", rule.ip, rule.port, server.label),
            );
        }
        Err(err) => {
            update!(event {
                result: "failed",
                output: Some(err.clone()),
            })
            .await?;

            spawn_telegram(format!(
                "❌ Revoke {}:{} di {} gagal oleh {}: {}",
                rule.ip, rule.port, server.label, user.email, err
            ));

            AuditLog::record(
                Some(user.id),
                "access.revoke",
                "access_rule",
                Some(rule.id.to_string()),
                Some(serde_json::json!({
                    "server": server.label,
                    "ip": rule.ip,
                    "port": rule.port,
                    "result": "failed",
                    "error": err,
                })),
                Some(detected.ip),
            )
            .await?;

            invalid!(rule => err);
        }
    }

    Ok(Redirect::back())
}

pub async fn unban(
    Authenticated(user): Authenticated<User>,
    session: Session,
    form: ValidRequest<UnbanIpInput>,
) -> laravel::Result<Redirect> {
    ensure_owner_or_operator(&user).await?;
    ensure_unlocked().await?;
    enforce_access_rate_limit(user.id).await?;

    let detected = detect_client_ip(form.request());
    let requester_ip = match validate_single_ip(&detected.ip) {
        Ok(ip) => ip.to_string(),
        Err(err) => invalid!(ip => err),
    };

    if let Some(ref submitted_raw) = form.ip
        && !submitted_raw.trim().is_empty()
    {
        let submitted_ip = match validate_single_ip(submitted_raw) {
            Ok(ip) => ip.to_string(),
            Err(err) => invalid!(ip => err),
        };
        if submitted_ip != requester_ip {
            return Err(laravel::abort(403));
        }
    }

    let server = Server::find(form.server_id).await?.or_abort(404)?;
    if server.lifecycle_status != "active"
        || server
            .secret_reference
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .is_none()
    {
        invalid!(server_id => "Server harus berstatus active dan memiliki secret_reference SSH.");
    }

    let mut event = create!(AccessEvent {
        rule_id: None,
        server_id: server.id,
        action: "unban",
        ip: requester_ip.clone(),
        port: None,
        result: "pending",
        output: None,
        actor_id: Some(user.id),
        actor_ip: Some(requester_ip.clone()),
        created_at: laravel::now(),
    })
    .await?;

    let unban_res = run_sentinel_access(&server, &format!("unban {requester_ip}")).await;
    let final_res = match unban_res {
        Ok(resp) => match run_sentinel_access(&server, "list").await {
            Ok(list_resp) => {
                let still_banned = list_resp
                    .banned_ips
                    .as_ref()
                    .map(|ips| ips.iter().any(|b| b.trim() == requester_ip))
                    .unwrap_or(false);
                if still_banned {
                    Err(format!(
                        "Verifikasi pasca-unban gagal: IP {requester_ip} masih terdaftar di fail2ban."
                    ))
                } else {
                    Ok(resp)
                }
            }
            Err(list_err) => Err(format!("Unban terkirim tetapi verifikasi list gagal: {list_err}")),
        },
        Err(err) => Err(err),
    };

    match final_res {
        Ok(resp) => {
            update!(event {
                result: "ok",
                output: Some(resp.raw),
            })
            .await?;

            spawn_telegram(format!(
                "✅ Unban {} di {} oleh {}",
                requester_ip, server.label, user.email
            ));

            AuditLog::record(
                Some(user.id),
                "access.unban",
                "server",
                Some(server.id.to_string()),
                Some(serde_json::json!({
                    "server": server.label,
                    "ip": requester_ip,
                    "result": "ok",
                })),
                Some(requester_ip.clone()),
            )
            .await?;

            session.flash(
                "status",
                format!("IP {} berhasil di-unban dari {}.", requester_ip, server.label),
            );
        }
        Err(err) => {
            update!(event {
                result: "failed",
                output: Some(err.clone()),
            })
            .await?;

            spawn_telegram(format!(
                "❌ Unban {} di {} gagal oleh {}: {}",
                requester_ip, server.label, user.email, err
            ));

            AuditLog::record(
                Some(user.id),
                "access.unban",
                "server",
                Some(server.id.to_string()),
                Some(serde_json::json!({
                    "server": server.label,
                    "ip": requester_ip,
                    "result": "failed",
                    "error": err,
                })),
                Some(requester_ip.clone()),
            )
            .await?;

            invalid!(server_id => err);
        }
    }

    Ok(Redirect::back())
}

pub async fn lock(
    Authenticated(user): Authenticated<User>,
    session: Session,
    form: ValidRequest<LockAccessInput>,
) -> laravel::Result<Redirect> {
    let is_owner = ensure_owner_or_operator(&user).await?;
    if !is_owner {
        return Err(laravel::abort(403));
    }
    ensure_unlocked().await?;

    if form.confirmation.trim() != "LOCK" {
        invalid!(confirmation => "Ketik LOCK untuk mengunci halaman Access Control.");
    }

    let detected = detect_client_ip(form.request());
    notifications::set_setting(ACCESS_LOCKED_SETTING_KEY, "1").await?;

    spawn_telegram(format!(
        "🔒 Access Control dikunci oleh {} (IP {}). Unlock hanya via CLI server.",
        user.email, detected.ip
    ));

    AuditLog::record(
        Some(user.id),
        "access.lock",
        "system_setting",
        Some(ACCESS_LOCKED_SETTING_KEY.to_owned()),
        Some(serde_json::json!({ "locked": true })),
        Some(detected.ip),
    )
    .await?;

    session.flash(
        "status",
        "Access Control berhasil dikunci. Unlock hanya dapat dilakukan via CLI server.",
    );
    Ok(Redirect::back())
}

async fn validate_inline_decision(user: &User, cr: &mut ChangeRequest, detected_ip: &str) -> laravel::Result<()> {
    let is_owner = ensure_owner_or_operator(user).await?;
    if !is_owner {
        return Err(laravel::abort(403));
    }
    ensure_unlocked().await?;
    enforce_access_rate_limit(user.id).await?;

    if cr.requester_ip != detected_ip {
        return Err(laravel::abort(403));
    }
    if cr.status != "pending" {
        invalid!(change_request => format!("Permintaan sudah berstatus: {}", cr.status));
    }
    if cr.expires_at < laravel::now().into() {
        update!(cr {
            status: "expired",
            result: Some("Expired before decision".to_owned()),
        })
        .await?;
        invalid!(change_request => "Permintaan approval sudah kedaluwarsa.");
    }
    Ok(())
}

pub async fn approve_change_request(
    Authenticated(user): Authenticated<User>,
    mut cr: ChangeRequest,
    session: Session,
    request: Request,
) -> laravel::Result<Redirect> {
    let detected = detect_client_ip(&request);
    validate_inline_decision(&user, &mut cr, &detected.ip).await?;

    update!(cr {
        status: "approved",
        decided_at: Some(laravel::now()),
    })
    .await?;

    let (ok, summary) = crate::console::access::apply_approved_change_request(&mut cr).await?;
    update!(cr {
        status: if ok { "applied" } else { "failed" },
        applied_at: Some(laravel::now()),
        result: Some(summary.clone()),
    })
    .await?;

    if let Some(msg_id) = cr.telegram_message_id {
        let (bot_token, chat_id) = notifications::resolve_telegram_config().await;
        if !bot_token.trim().is_empty() && !chat_id.trim().is_empty() {
            let text = format!(
                "{summary}\n(Disetujui oleh {} via Dashboard, IP {})",
                user.email, detected.ip
            );
            let _ = notifications::edit_telegram_message(&bot_token, &chat_id, msg_id, &text).await;
        }
    }

    AuditLog::record(
        Some(user.id),
        if ok {
            "access.approval_applied"
        } else {
            "access.approval_failed"
        },
        "change_request",
        Some(cr.id.to_string()),
        Some(serde_json::json!({
            "kind": cr.kind,
            "via": "dashboard_same_ip",
            "summary": summary,
        })),
        Some(detected.ip),
    )
    .await?;

    session.flash("status", summary);
    Ok(Redirect::back())
}

pub async fn reject_change_request(
    Authenticated(user): Authenticated<User>,
    mut cr: ChangeRequest,
    session: Session,
    request: Request,
) -> laravel::Result<Redirect> {
    let detected = detect_client_ip(&request);
    validate_inline_decision(&user, &mut cr, &detected.ip).await?;

    update!(cr {
        status: "rejected",
        decided_at: Some(laravel::now()),
        result: Some("Rejected by owner via Dashboard (same IP)".to_owned()),
    })
    .await?;

    if let Some(msg_id) = cr.telegram_message_id {
        let (bot_token, chat_id) = notifications::resolve_telegram_config().await;
        if !bot_token.trim().is_empty() && !chat_id.trim().is_empty() {
            let text = format!(
                "❌ Rejected: Change Request #{} ({}) oleh {} via Dashboard (IP {})",
                cr.id, cr.kind, user.email, detected.ip
            );
            let _ = notifications::edit_telegram_message(&bot_token, &chat_id, msg_id, &text).await;
        }
    }

    AuditLog::record(
        Some(user.id),
        "access.approval_rejected",
        "change_request",
        Some(cr.id.to_string()),
        Some(serde_json::json!({
            "kind": cr.kind,
            "via": "dashboard_same_ip",
        })),
        Some(detected.ip),
    )
    .await?;

    session.flash("status", format!("Change Request #{} berhasil ditolak.", cr.id));
    Ok(Redirect::back())
}
