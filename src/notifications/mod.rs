use laravel::db;
use laravel::http::client;
use laravel::model::{create, update};
use laravel::prelude::*;
use serde_json::json;

use crate::models::{Alert, NotificationDelivery, Server};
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
