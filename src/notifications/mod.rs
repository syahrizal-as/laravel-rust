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

    let bot_token = std::env::var("TELEGRAM_BOT_TOKEN").unwrap_or_default();
    let chat_id = std::env::var("TELEGRAM_CHAT_ID").unwrap_or_default();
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
