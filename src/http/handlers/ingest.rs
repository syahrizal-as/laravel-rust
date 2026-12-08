use std::net::IpAddr;
use std::str::FromStr;

use laravel::db;
use laravel::http::{HeaderMap, StatusCode};
use laravel::model::{create, update};
use laravel::prelude::*;
use laravel::rate_limit::{self, Limit};
use laravel::time::SignedDuration;
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

use crate::models::{Alert, DomainEvent, DomainLogSummary, IngestToken, RulePolicy, Server};
use crate::notifications;
use crate::rules::compute_fingerprint;
use crate::sanitization::sanitize_probe_text;

const MAX_BODY_BYTES: usize = 8 * 1024;
const MAX_REPLAY_SECS: i64 = 300;

#[derive(Debug, Deserialize)]
struct IngestEventPayload {
    domain: String,
    kind: String,
    #[serde(default)]
    occurred_at: Option<String>,
    #[serde(default)]
    user_ref: Option<String>,
    #[serde(default)]
    ip: Option<String>,
    #[serde(default)]
    path: Option<String>,
    #[serde(default)]
    message: Option<String>,
    #[serde(default)]
    severity: Option<String>,
}

pub fn hmac_sha256_hex(key: &[u8], data: &[u8]) -> String {
    const BLOCK_SIZE: usize = 64;
    let mut k = [0u8; BLOCK_SIZE];
    if key.len() > BLOCK_SIZE {
        let digest = Sha256::digest(key);
        k[..32].copy_from_slice(&digest);
    } else {
        k[..key.len()].copy_from_slice(key);
    }

    let mut o_pad = [0x5cu8; BLOCK_SIZE];
    let mut i_pad = [0x36u8; BLOCK_SIZE];
    for i in 0..BLOCK_SIZE {
        o_pad[i] ^= k[i];
        i_pad[i] ^= k[i];
    }

    let mut inner = Sha256::new();
    inner.update(i_pad);
    inner.update(data);
    let inner_hash = inner.finalize();

    let mut outer = Sha256::new();
    outer.update(o_pad);
    outer.update(inner_hash);
    hex::encode(outer.finalize())
}

pub fn constant_time_eq(a: &str, b: &str) -> bool {
    let ab = a.as_bytes();
    let bb = b.as_bytes();
    if ab.len() != bb.len() {
        return false;
    }
    let mut diff = 0u8;
    for (x, y) in ab.iter().zip(bb.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

pub fn normalize_exception_message(msg: &str) -> String {
    let mut out = String::with_capacity(msg.len());
    let mut chars = msg.chars().peekable();
    while let Some(c) = chars.next() {
        if c.is_ascii_digit() {
            while chars.peek().is_some_and(|n| n.is_ascii_digit()) {
                chars.next();
            }
            out.push('#');
        } else {
            out.push(c);
        }
    }
    sanitize_probe_text(&out, 200, 1)
}

fn sanitize_user_ref(raw: Option<&str>) -> Option<String> {
    let trimmed = raw.map(str::trim).filter(|s| !s.is_empty())?;
    if trimmed.contains('@') {
        let salt = std::env::var("APP_KEY").unwrap_or_else(|_| "jagaserver-user-ref-salt".to_owned());
        let mut hasher = Sha256::new();
        hasher.update(salt.as_bytes());
        hasher.update(b":");
        hasher.update(trimmed.to_lowercase().as_bytes());
        let digest = hex::encode(hasher.finalize());
        return Some(format!("user:{}", &digest[..16]));
    }
    Some(sanitize_probe_text(trimmed, 120, 1))
}

fn parse_and_clamp_occurred_at(raw: Option<&str>, now: laravel::time::Timestamp) -> laravel::time::Timestamp {
    let Some(s) = raw.map(str::trim).filter(|s| !s.is_empty()) else {
        return now;
    };
    let Ok(parsed) = s.parse::<laravel::time::Timestamp>() else {
        tracing::warn!(occurred_at = %s, "invalid occurred_at format, falling back to now");
        return now;
    };
    let min_allowed: laravel::time::Timestamp = (now.clone() - SignedDuration::from_hours(24)).into();
    let max_allowed: laravel::time::Timestamp = (now.clone() + SignedDuration::from_secs(5 * 60)).into();
    if parsed < min_allowed || parsed > max_allowed {
        tracing::warn!(occurred_at = %s, "occurred_at out of [-24h, +5m] range, falling back to now");
        return now;
    }
    parsed
}

fn extract_client_ip(headers: &HeaderMap) -> String {
    // Prioritize proxy-set headers (Caddy/Nginx X-Real-IP, then X-Forwarded-For)
    // rather than client-spoofable CF-Connecting-IP when origin is hit directly.
    for name in ["x-real-ip", "x-forwarded-for"] {
        if let Some(val) = headers.get(name).and_then(|v| v.to_str().ok()) {
            let first = val.split(',').next().unwrap_or("").trim();
            if let Ok(ip) = IpAddr::from_str(first) {
                return ip.to_string();
            }
        }
    }
    "unknown".to_owned()
}

fn normalize_domain_entry(raw: &str) -> String {
    let trimmed = raw.trim().to_lowercase();
    let without_scheme = trimmed
        .strip_prefix("https://")
        .or_else(|| trimmed.strip_prefix("http://"))
        .unwrap_or(&trimmed);
    without_scheme
        .split('/')
        .next()
        .unwrap_or("")
        .split(':')
        .next()
        .unwrap_or("")
        .to_owned()
}

async fn server_owns_domain(server: &Server, domain: &str) -> laravel::Result<bool> {
    if let Some(arr) = server.public_domains.as_array()
        && arr
            .iter()
            .filter_map(|v| v.as_str())
            .map(normalize_domain_entry)
            .any(|d| d == domain)
    {
        return Ok(true);
    }
    let seen_in_logs = DomainLogSummary::query()
        .filter(DomainLogSummary::server_id.eq(server.id) & DomainLogSummary::domain.eq(domain))
        .first()
        .await?
        .is_some();
    Ok(seen_in_logs)
}

fn is_unique_violation(err: &dyn std::fmt::Display) -> bool {
    let msg = err.to_string().to_lowercase();
    msg.contains("23505") || msg.contains("duplicate key") || msg.contains("unique constraint")
}

pub async fn store(headers: HeaderMap, body: String) -> laravel::Result<(StatusCode, Json<Value>)> {
    if let Some(cl) = headers
        .get("content-length")
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.trim().parse::<usize>().ok())
        && cl > MAX_BODY_BYTES
    {
        return Ok((
            StatusCode::PAYLOAD_TOO_LARGE,
            Json(json!({ "error": "Payload exceeds 8 KB limit" })),
        ));
    }

    let body_bytes = body.as_bytes();
    if body_bytes.len() > MAX_BODY_BYTES {
        return Ok((
            StatusCode::PAYLOAD_TOO_LARGE,
            Json(json!({ "error": "Payload exceeds 8 KB limit" })),
        ));
    }

    let client_ip = extract_client_ip(&headers);
    let ip_rate_key = format!("ingest:ip:{client_ip}");
    let ip_limit = Limit::per_minute(240);
    if rate_limit::check(&ip_rate_key, ip_limit).await?.is_err() {
        return Ok((
            StatusCode::TOO_MANY_REQUESTS,
            Json(json!({ "error": "Rate limit exceeded (IP)" })),
        ));
    }
    rate_limit::hit(&ip_rate_key, ip_limit).await?;

    let header_str = |name: &str| {
        headers
            .get(name)
            .and_then(|v| v.to_str().ok())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToOwned::to_owned)
    };

    let Some(server_id) = header_str("x-jaga-server").and_then(|v| v.parse::<i64>().ok()) else {
        return Ok((
            StatusCode::UNAUTHORIZED,
            Json(json!({ "error": "Missing or invalid X-Jaga-Server" })),
        ));
    };

    let Some(ts_str) = header_str("x-jaga-timestamp") else {
        return Ok((
            StatusCode::UNAUTHORIZED,
            Json(json!({ "error": "Missing X-Jaga-Timestamp" })),
        ));
    };
    let Ok(ts) = ts_str.parse::<i64>() else {
        return Ok((
            StatusCode::UNAUTHORIZED,
            Json(json!({ "error": "Invalid X-Jaga-Timestamp" })),
        ));
    };

    let now_unix = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);
    if (now_unix - ts).abs() > MAX_REPLAY_SECS {
        return Ok((
            StatusCode::UNAUTHORIZED,
            Json(json!({ "error": "Timestamp expired (replay window)" })),
        ));
    }

    let Some(sig_raw) = header_str("x-jaga-signature") else {
        return Ok((
            StatusCode::UNAUTHORIZED,
            Json(json!({ "error": "Missing X-Jaga-Signature" })),
        ));
    };
    let sig_hex = sig_raw.strip_prefix("sha256=").unwrap_or(&sig_raw).to_lowercase();

    let Some(server) = Server::find(server_id).await? else {
        return Ok((StatusCode::FORBIDDEN, Json(json!({ "error": "Server not registered" }))));
    };
    if server.lifecycle_status != "active" {
        return Ok((StatusCode::FORBIDDEN, Json(json!({ "error": "Server not active" }))));
    }

    let rate_key = format!("ingest:server:{server_id}");
    let limit = Limit::per_minute(120);
    if rate_limit::check(&rate_key, limit).await?.is_err() {
        return Ok((
            StatusCode::TOO_MANY_REQUESTS,
            Json(json!({ "error": "Rate limit exceeded (120/min/server)" })),
        ));
    }
    rate_limit::hit(&rate_key, limit).await?;

    let active_tokens = IngestToken::query()
        .filter(IngestToken::server_id.eq(server_id) & IngestToken::revoked_at.is_null())
        .get()
        .await?;

    let mut signed_payload = Vec::with_capacity(ts_str.len() + 1 + body_bytes.len());
    signed_payload.extend_from_slice(ts_str.as_bytes());
    signed_payload.push(b'.');
    signed_payload.extend_from_slice(body_bytes);

    let mut matched_token: Option<IngestToken> = None;
    for tok in active_tokens {
        let has_events_scope = tok
            .scopes
            .as_array()
            .is_some_and(|s| s.iter().any(|v| v.as_str() == Some("events")));
        if !has_events_scope {
            continue;
        }
        let expected = hmac_sha256_hex(tok.secret_hash.as_bytes(), &signed_payload);
        if constant_time_eq(&expected, &sig_hex) {
            matched_token = Some(tok);
            break;
        }
    }

    let Some(mut token) = matched_token else {
        return Ok((StatusCode::UNAUTHORIZED, Json(json!({ "error": "Invalid signature" }))));
    };

    let Ok(payload) = serde_json::from_slice::<IngestEventPayload>(body_bytes) else {
        return Ok((
            StatusCode::UNPROCESSABLE_ENTITY,
            Json(json!({ "error": "Invalid JSON body" })),
        ));
    };

    let domain = sanitize_probe_text(payload.domain.trim(), 255, 1).to_lowercase();
    if domain.is_empty() {
        return Ok((
            StatusCode::UNPROCESSABLE_ENTITY,
            Json(json!({ "error": "domain is required" })),
        ));
    }
    if !server_owns_domain(&server, &domain).await? {
        return Ok((
            StatusCode::FORBIDDEN,
            Json(json!({ "error": "Domain not registered for this server" })),
        ));
    }
    if !matches!(payload.kind.as_str(), "login_success" | "login_failed" | "exception") {
        return Ok((
            StatusCode::UNPROCESSABLE_ENTITY,
            Json(json!({ "error": "Invalid event kind" })),
        ));
    }

    let now: laravel::time::Timestamp = laravel::now().into();
    let occurred_at = parse_and_clamp_occurred_at(payload.occurred_at.as_deref(), now.clone());
    let received_at = now;

    let user_ref = sanitize_user_ref(payload.user_ref.as_deref());
    let ip = payload
        .ip
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .and_then(|s| IpAddr::from_str(s).ok())
        .or_else(|| IpAddr::from_str(&client_ip).ok())
        .map(|a| a.to_string());
    let path = payload
        .path
        .as_deref()
        .map(|p| p.split('?').next().unwrap_or(p))
        .map(|p| sanitize_probe_text(p, 255, 1))
        .filter(|s| !s.is_empty());
    let message = payload
        .message
        .as_deref()
        .map(|m| sanitize_probe_text(m, 300, 1))
        .filter(|s| !s.is_empty());
    let severity = payload
        .severity
        .as_deref()
        .map(|s| sanitize_probe_text(s, 20, 1))
        .filter(|s| !s.is_empty());

    let hash_input = format!(
        "{}|{}|{}|{}|{}|{}|{}",
        server_id,
        domain,
        payload.kind,
        ts_str,
        user_ref.as_deref().unwrap_or(""),
        ip.as_deref().unwrap_or(""),
        message.as_deref().unwrap_or("")
    );
    let event_hash = hex::encode(Sha256::digest(hash_input.as_bytes()));

    let existing = DomainEvent::query()
        .filter(DomainEvent::event_hash.eq(event_hash.as_str()))
        .first()
        .await?;
    if existing.is_some() {
        return Ok((StatusCode::OK, Json(json!({ "ok": true, "deduplicated": true }))));
    }

    let event = match create!(DomainEvent {
        server_id,
        domain: domain.clone(),
        kind: payload.kind.clone(),
        occurred_at,
        received_at,
        user_ref: user_ref.clone(),
        ip: ip.clone(),
        path,
        message: message.clone(),
        severity,
        event_hash,
    })
    .await
    {
        Ok(event) => event,
        Err(err) if is_unique_violation(&err) => {
            return Ok((StatusCode::OK, Json(json!({ "ok": true, "deduplicated": true }))));
        }
        Err(err) => return Err(err),
    };

    let _ = update!(token {
        last_used_at: Some(laravel::now()),
    })
    .await;

    evaluate_phase2_alerts(&server, &event).await?;

    Ok((StatusCode::CREATED, Json(json!({ "ok": true, "id": event.id }))))
}

async fn emit_phase2_alert(
    server: &Server,
    rule_code: &str,
    severity: &str,
    title: &str,
    resource_key: &str,
    evidence: Value,
    dedup_minutes: i64,
) -> laravel::Result<()> {
    let Some(policy) = RulePolicy::query()
        .filter(RulePolicy::code.eq(rule_code) & RulePolicy::version.eq(1))
        .first()
        .await?
    else {
        return Ok(());
    };

    let fingerprint = compute_fingerprint(server.id, rule_code, resource_key, policy.version);
    let cutoff: laravel::time::Timestamp = (laravel::now() - SignedDuration::from_secs(dedup_minutes * 60)).into();

    let recent_open = Alert::query()
        .filter(
            Alert::server_id.eq(server.id)
                & Alert::fingerprint.eq(fingerprint.as_str())
                & Alert::last_seen_at.ge(cutoff),
        )
        .first()
        .await?;

    let now: laravel::time::Timestamp = laravel::now().into();
    if let Some(mut alert) = recent_open {
        let next_count = alert.occurrence_count + 1;
        update!(alert {
            last_seen_at: now,
            occurrence_count: next_count,
            evidence,
        })
        .await?;
        return Ok(());
    }

    let _alert = create!(Alert {
        server_id: server.id,
        rule_policy_id: policy.id,
        rule_code: rule_code.to_owned(),
        resource_key: resource_key.to_owned(),
        fingerprint,
        state: "open",
        severity: severity.to_owned(),
        title: title.to_owned(),
        reason_code: rule_code.to_owned(),
        evidence: evidence.clone(),
        first_seen_at: now.clone(),
        last_seen_at: now,
        occurrence_count: 1,
        escalation_level: 1,
        recovery_generation: 0,
    })
    .await?;

    let msg = format!(
        "🚨 [{rule_code}] {title} — {}\n{}",
        server.label,
        serde_json::to_string(&evidence).unwrap_or_default()
    );
    laravel::task::spawn(async move {
        let _ = notifications::send_test_message(&msg).await;
    });

    Ok(())
}

async fn evaluate_phase2_alerts(server: &Server, event: &DomainEvent) -> laravel::Result<()> {
    let server_id = server.id;
    let domain = event.domain.as_str();
    let five_min_ago: laravel::time::Timestamp = (laravel::now() - SignedDuration::from_secs(5 * 60)).into();

    match event.kind.as_str() {
        "login_failed" => {
            let count = db::query!(
                "SELECT COUNT(*)::bigint FROM domain_events
                 WHERE server_id = {server_id} AND domain = {domain}
                   AND kind = 'login_failed' AND received_at >= {five_min_ago}"
            )
            .scalar::<i64>()
            .await?
            .unwrap_or(0);
            if count >= 10 {
                emit_phase2_alert(
                    server,
                    "APP_LOGIN_FAILED_BURST",
                    "warning",
                    &format!("App login failed burst on {domain}"),
                    &format!("app:{domain}:login_failed"),
                    json!({ "domain": domain, "failed_5m": count }),
                    15,
                )
                .await?;
            }
        }
        "login_success" => {
            if let (Some(user_ref), Some(ip)) = (event.user_ref.as_deref(), event.ip.as_deref()) {
                let event_id = event.id;
                let prev = db::query!(
                    "SELECT COUNT(*)::bigint FROM domain_events
                     WHERE server_id = {server_id} AND domain = {domain}
                       AND kind = 'login_success' AND user_ref = {user_ref}
                       AND ip = {ip} AND id <> {event_id}"
                )
                .scalar::<i64>()
                .await?
                .unwrap_or(0);
                if prev == 0 {
                    emit_phase2_alert(
                        server,
                        "APP_LOGIN_NEW_IP",
                        "warning",
                        &format!("New login IP on {domain}"),
                        &format!("app:{domain}:{user_ref}:{ip}"),
                        json!({ "domain": domain, "user_ref": user_ref, "ip": ip }),
                        24 * 60,
                    )
                    .await?;
                }
            }
        }
        "exception" => {
            let count_5m = db::query!(
                "SELECT COUNT(*)::bigint FROM domain_events
                 WHERE server_id = {server_id} AND domain = {domain}
                   AND kind = 'exception' AND received_at >= {five_min_ago}"
            )
            .scalar::<i64>()
            .await?
            .unwrap_or(0);
            if count_5m >= 5 {
                emit_phase2_alert(
                    server,
                    "APP_EXCEPTION_SPIKE",
                    "critical",
                    &format!("App exception spike on {domain}"),
                    &format!("app:{domain}:exception_spike"),
                    json!({ "domain": domain, "exceptions_5m": count_5m }),
                    15,
                )
                .await?;
            }

            if let Some(msg) = event.message.as_deref() {
                let norm = normalize_exception_message(msg);
                let seven_days_ago: laravel::time::Timestamp =
                    (laravel::now() - SignedDuration::from_hours(24 * 7)).into();
                let event_id = event.id;
                let recent_msgs = db::query!(
                    "SELECT message FROM domain_events
                     WHERE server_id = {server_id} AND domain = {domain}
                       AND kind = 'exception' AND received_at >= {seven_days_ago}
                       AND id <> {event_id} AND message IS NOT NULL
                     LIMIT 200"
                )
                .select_as::<String>()
                .await?;
                let seen_before = recent_msgs.iter().any(|m| normalize_exception_message(m) == norm);
                if !seen_before {
                    emit_phase2_alert(
                        server,
                        "APP_EXCEPTION_NEW",
                        "warning",
                        &format!("New app exception on {domain}"),
                        &format!(
                            "app:{domain}:exc:{}",
                            &hex::encode(Sha256::digest(norm.as_bytes()))[..12]
                        ),
                        json!({ "domain": domain, "message": msg }),
                        60,
                    )
                    .await?;
                }
            }
        }
        _ => {}
    }

    Ok(())
}
