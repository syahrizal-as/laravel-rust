use laravel::db;
use laravel::http::client;
use laravel::model::{create, update};
use laravel::prelude::*;
use serde_json::json;

use crate::models::{Alert, ChangeRequest, NotificationDelivery, Server};
use crate::sanitization::sanitize_probe_text;

pub fn build_delivery_key(alert: &Alert, event_type: &str) -> String {
    format!(
        "{}:{}:{}:{}",
        alert.id, event_type, alert.escalation_level, alert.recovery_generation
    )
}

pub fn format_telegram_message(server_label: &str, alert: &Alert, event_type: &str, dashboard_url: &str) -> String {
    let header = match (event_type, alert.severity.as_str()) {
        ("recovered", _) => format!("🟢 RECOVERED — {server_label}"),
        (_, "critical") => format!("🔴 CRITICAL — {server_label}"),
        _ => format!("🟠 WARNING — {server_label}"),
    };

    let status_label = match event_type {
        "recovered" => "RECOVERED",
        "escalated" => "ESCALATED",
        _ => "NEW",
    };

    let evidence_summary = sanitize_probe_text(&alert.evidence.to_string(), 300, 5);
    let wib_time = alert
        .last_seen_at
        .in_tz("Asia/Jakarta")
        .map(|dt| format!("{} WIB", dt.format("%d %b %Y %H:%M")))
        .unwrap_or_else(|_| format!("{} UTC", alert.last_seen_at));

    format!(
        "{header}\n{}\nWaktu: {wib_time}\nReason: {}\nEvidence: {evidence_summary}\nOccurrence: {}\nStatus: {status_label}\nLihat: {dashboard_url}/alerts/{}",
        alert.title, alert.reason_code, alert.occurrence_count, alert.id
    )
}

pub async fn deliver_telegram_alert(alert_id: i64, server_label: &str, event_type: &str) -> laravel::Result<()> {
    let Some(alert) = Alert::find(alert_id).await? else {
        return Ok(());
    };

    let server_name = if server_label.is_empty() {
        Server::find(alert.server_id)
            .await?
            .map(|s| s.label)
            .unwrap_or_else(|| format!("Server #{}", alert.server_id))
    } else {
        server_label.to_owned()
    };

    let delivery_key = build_delivery_key(&alert, event_type);
    if let Some(existing) = NotificationDelivery::query()
        .filter(NotificationDelivery::delivery_key.eq(delivery_key.as_str()))
        .first()
        .await?
        && existing.status == "sent"
    {
        return Ok(());
    }

    let mut delivery = match NotificationDelivery::query()
        .filter(NotificationDelivery::delivery_key.eq(delivery_key.as_str()))
        .first()
        .await?
    {
        Some(record) => record,
        None => {
            create!(NotificationDelivery {
                alert_id: alert.id,
                channel: "telegram",
                event_type: event_type.to_owned(),
                delivery_key,
                status: "pending",
                attempt: 0,
            })
            .await?
        }
    };

    let (bot_token, chat_id) = resolve_telegram_config().await;
    let app_url = laravel::config().app.url.clone();

    if bot_token.trim().is_empty() || chat_id.trim().is_empty() {
        update!(delivery {
            status: "skipped_unconfigured",
            attempt: delivery.attempt + 1,
            last_error: Some("TELEGRAM_BOT_TOKEN or TELEGRAM_CHAT_ID not configured".to_owned()),
        })
        .await?;
        return Ok(());
    }

    let text = format_telegram_message(&server_name, &alert, event_type, &app_url);
    let url = format!("https://api.telegram.org/bot{bot_token}/sendMessage");

    let response = client::post(&url)
        .json(json!({
            "chat_id": chat_id,
            "text": text,
            "disable_web_page_preview": true,
        }))
        .timeout(10.seconds())
        .await;

    match response {
        Ok(res) if res.status().is_success() => {
            update!(delivery {
                status: "sent",
                attempt: delivery.attempt + 1,
                last_error: None,
                sent_at: Some(laravel::now()),
            })
            .await?;
        }
        Ok(res) => {
            update!(delivery {
                status: "failed",
                attempt: delivery.attempt + 1,
                last_error: Some(format!("Telegram API returned HTTP {}", res.status().as_u16())),
            })
            .await?;
        }
        Err(err) => {
            update!(delivery {
                status: "failed",
                attempt: delivery.attempt + 1,
                last_error: Some(sanitize_probe_text(&err.to_string(), 256, 3)),
            })
            .await?;
        }
    }

    Ok(())
}

pub async fn get_setting(key: &str) -> Option<String> {
    db::query!("SELECT setting_value FROM system_settings WHERE setting_key = {key} LIMIT 1")
        .scalar::<String>()
        .await
        .ok()
        .flatten()
        .map(|v| v.trim().to_owned())
        .filter(|v| !v.is_empty())
}

pub async fn set_setting(key: &str, value: &str) -> laravel::Result<()> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        db::query!("DELETE FROM system_settings WHERE setting_key = {key}")
            .delete()
            .await?;
    } else {
        db::query!(
            "INSERT INTO system_settings (setting_key, setting_value, created_at, updated_at)
             VALUES ({key}, {trimmed}, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
             ON CONFLICT (setting_key)
             DO UPDATE SET setting_value = EXCLUDED.setting_value, updated_at = CURRENT_TIMESTAMP"
        )
        .insert()
        .await?;
    }
    Ok(())
}

pub async fn resolve_telegram_config() -> (String, String) {
    let db_token = get_setting("telegram_bot_token").await;
    let db_chat = get_setting("telegram_chat_id").await;

    let bot_token = db_token.unwrap_or_else(|| std::env::var("TELEGRAM_BOT_TOKEN").unwrap_or_default());
    let chat_id = db_chat.unwrap_or_else(|| std::env::var("TELEGRAM_CHAT_ID").unwrap_or_default());
    (bot_token, chat_id)
}

pub async fn send_telegram_with_config(bot_token: &str, chat_id: &str, text: &str) -> Result<(), String> {
    if bot_token.trim().is_empty() || chat_id.trim().is_empty() {
        return Err("TELEGRAM_BOT_TOKEN atau TELEGRAM_CHAT_ID belum diisi.".to_owned());
    }

    let url = format!("https://api.telegram.org/bot{bot_token}/sendMessage");
    let response = client::post(&url)
        .json(json!({
            "chat_id": chat_id,
            "text": text,
            "disable_web_page_preview": true,
        }))
        .timeout(10.seconds())
        .await
        .map_err(|e| format!("Gagal menghubungi Telegram API: {e}"))?;

    if !response.status().is_success() {
        let status = response.status().as_u16();
        let body = response.text();
        return Err(format!("Telegram API mengembalikan HTTP {status}: {body}"));
    }

    Ok(())
}

pub async fn send_test_message(text: &str) -> Result<(), String> {
    let (bot_token, chat_id) = resolve_telegram_config().await;
    send_telegram_with_config(&bot_token, &chat_id, text).await
}

pub async fn telegram_owner_ids() -> Vec<i64> {
    get_setting("telegram_owner_ids")
        .await
        .unwrap_or_default()
        .split([',', ' '])
        .filter_map(|part| part.trim().parse::<i64>().ok())
        .collect()
}

/// Telegram refuses a button whose `callback_data` is over 64 bytes (`BUTTON_DATA_INVALID`).
pub const CALLBACK_DATA_MAX_BYTES: usize = 64;
/// How much of the stored nonce a button carries; the poller matches it against the full nonce.
const CALLBACK_TOKEN_LEN: usize = 16;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ApprovalDecision {
    Approve,
    Reject,
}

/// `<id>:<first 16 nonce chars>:<a|r>`, at most 38 bytes for any id and nonce.
pub fn approval_callback_data(request_id: i64, nonce: &str, decision: ApprovalDecision) -> String {
    let token = nonce.get(..CALLBACK_TOKEN_LEN).unwrap_or(nonce);
    let action = match decision {
        ApprovalDecision::Approve => "a",
        ApprovalDecision::Reject => "r",
    };
    format!("{request_id}:{token}:{action}")
}

/// Reads a button press back. Buttons sent before the short form (`approve` / `reject` with the
/// whole nonce) are still understood.
pub fn parse_approval_callback(data: &str) -> Option<(i64, &str, ApprovalDecision)> {
    let mut parts = data.splitn(3, ':');
    let request_id = parts.next()?.parse().ok()?;
    let token = parts.next()?;
    let decision = match parts.next()? {
        "a" | "approve" => ApprovalDecision::Approve,
        "r" | "reject" => ApprovalDecision::Reject,
        _ => return None,
    };
    Some((request_id, token, decision))
}

/// Whether a button's token belongs to this request's nonce.
pub fn callback_token_matches(nonce: &str, token: &str) -> bool {
    !token.is_empty() && token.len() >= CALLBACK_TOKEN_LEN.min(nonce.len()) && nonce.starts_with(token)
}

/// Sends the approval prompt for `cr` and records its message, so the poller can edit it later.
/// Returns why Telegram did not get it, so the requester can be told instead of left waiting.
pub async fn request_owner_approval(cr: &mut ChangeRequest, prompt: &str) -> laravel::Result<Option<String>> {
    match send_approval_prompt(prompt, cr.id, &cr.nonce).await {
        Ok(msg_id) => {
            update!(cr {
                telegram_message_id: Some(msg_id),
            })
            .await?;
            Ok(None)
        }
        Err(err) => {
            tracing::warn!(change_request_id = cr.id, kind = %cr.kind, error = %err, "Failed sending Telegram approval prompt");
            Ok(Some(err))
        }
    }
}

/// The flash for a request whose Telegram prompt failed.
pub fn approval_not_sent_notice(request_id: i64, err: &str) -> String {
    format!(
        "Permintaan #{request_id} dibuat, tetapi notifikasi Telegram GAGAL terkirim ({err}). Owner belum tahu: putuskan dari dashboard (Access Control, dari IP yang sama dengan peminta) atau perbaiki pengaturan Telegram."
    )
}

pub async fn send_approval_prompt(text: &str, request_id: i64, nonce: &str) -> Result<i64, String> {
    let (bot_token, chat_id) = resolve_telegram_config().await;
    if bot_token.trim().is_empty() || chat_id.trim().is_empty() {
        return Err("TELEGRAM_BOT_TOKEN atau TELEGRAM_CHAT_ID belum diisi.".to_owned());
    }
    // Errors reach the requester's screen, and a client error can quote the URL holding the token.
    let redact = |err: String| err.replace(bot_token.trim(), "<bot-token>");

    let url = format!("https://api.telegram.org/bot{bot_token}/sendMessage");
    let response = client::post(&url)
        .json(json!({
            "chat_id": chat_id,
            "text": text,
            "disable_web_page_preview": true,
            "reply_markup": {
                "inline_keyboard": [[
                    { "text": "✅ Approve", "callback_data": approval_callback_data(request_id, nonce, ApprovalDecision::Approve) },
                    { "text": "❌ Reject", "callback_data": approval_callback_data(request_id, nonce, ApprovalDecision::Reject) }
                ]]
            }
        }))
        .timeout(10.seconds())
        .await
        .map_err(|e| redact(format!("Gagal menghubungi Telegram API: {e}")))?;

    if !response.status().is_success() {
        let status = response.status().as_u16();
        let body = sanitize_probe_text(&response.text(), 300, 3);
        return Err(redact(format!("Telegram API mengembalikan HTTP {status}: {body}")));
    }

    let body: serde_json::Value = response
        .json()
        .map_err(|e| format!("Gagal parse respons Telegram sendMessage: {e}"))?;
    body.get("result")
        .and_then(|r| r.get("message_id"))
        .and_then(|v| v.as_i64())
        .ok_or_else(|| "Telegram sendMessage tidak mengembalikan result.message_id".to_owned())
}

pub async fn answer_callback_query(
    bot_token: &str,
    callback_query_id: &str,
    text: &str,
    show_alert: bool,
) -> Result<(), String> {
    let url = format!("https://api.telegram.org/bot{bot_token}/answerCallbackQuery");
    let response = client::post(&url)
        .json(json!({
            "callback_query_id": callback_query_id,
            "text": text,
            "show_alert": show_alert,
        }))
        .timeout(10.seconds())
        .await
        .map_err(|e| format!("answerCallbackQuery error: {e}"))?;

    if !response.status().is_success() {
        return Err(format!("answerCallbackQuery HTTP {}", response.status().as_u16()));
    }
    Ok(())
}

pub async fn edit_telegram_message(bot_token: &str, chat_id: &str, message_id: i64, text: &str) -> Result<(), String> {
    let url = format!("https://api.telegram.org/bot{bot_token}/editMessageText");
    let response = client::post(&url)
        .json(json!({
            "chat_id": chat_id,
            "message_id": message_id,
            "text": text,
            "disable_web_page_preview": true,
            "reply_markup": { "inline_keyboard": [] }
        }))
        .timeout(10.seconds())
        .await
        .map_err(|e| format!("editMessageText error: {e}"))?;

    if !response.status().is_success() {
        return Err(format!("editMessageText HTTP {}", response.status().as_u16()));
    }
    Ok(())
}

pub async fn fetch_telegram_updates(
    bot_token: &str,
    offset: i64,
    timeout_secs: u64,
) -> Result<Vec<serde_json::Value>, String> {
    let url = format!("https://api.telegram.org/bot{bot_token}/getUpdates");
    let response = client::post(&url)
        .json(json!({
            "offset": offset,
            "timeout": timeout_secs,
            "allowed_updates": ["callback_query"],
        }))
        .timeout(std::time::Duration::from_secs(timeout_secs + 10))
        .await
        .map_err(|e| format!("getUpdates error: {e}"))?;

    if !response.status().is_success() {
        return Err(format!("getUpdates HTTP {}", response.status().as_u16()));
    }

    let body: serde_json::Value = response
        .json()
        .map_err(|e| format!("getUpdates JSON parse error: {e}"))?;
    Ok(body
        .get("result")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default())
}
