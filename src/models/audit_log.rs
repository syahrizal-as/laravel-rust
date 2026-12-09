use laravel::model::{create, model};
use laravel::time::Timestamp;
use serde_json::Value;

const REDACTED_KEYS: &[&str] = &[
    "password",
    "password_hash",
    "secret",
    "secret_reference",
    "token",
    "remember_token",
    "private_key",
    "api_key",
    "access_key",
    "access_key_id",
    "secret_access_key",
    "session_token",
    "authorization",
    "credential",
];

#[model]
pub struct AuditLog {
    pub id: i64,
    pub actor_id: Option<i64>,
    pub action: String,
    pub target_type: String,
    pub target_id: Option<String>,
    pub changed_fields: Option<Value>,
    pub ip_address: Option<String>,
    pub created_at: Timestamp,
}

impl AuditLog {
    pub async fn record(
        actor_id: Option<i64>,
        action: impl Into<String>,
        target_type: impl Into<String>,
        target_id: Option<String>,
        changed_fields: Option<Value>,
        ip_address: Option<String>,
    ) -> laravel::Result<Self> {
        let sanitized = changed_fields.map(sanitize_json_value);

        let log = create!(AuditLog {
            actor_id,
            action: action.into(),
            target_type: target_type.into(),
            target_id,
            changed_fields: sanitized,
            ip_address,
            created_at: laravel::now(),
        })
        .await?;

        if log.action != "telegram.test_sent" {
            let (bot_token, chat_id) = crate::notifications::resolve_telegram_config().await;
            if bot_token.trim().is_empty() || chat_id.trim().is_empty() {
                tracing::warn!(
                    action = %log.action,
                    "AuditLog Telegram notification skipped: TELEGRAM_BOT_TOKEN or TELEGRAM_CHAT_ID not configured"
                );
            } else {
                let action = log.action.clone();
                let actor = log
                    .actor_id
                    .map(|id| format!("User #{id}"))
                    .unwrap_or_else(|| "System".to_string());
                let target = match &log.target_id {
                    Some(id) if !id.is_empty() => format!("{} ({id})", log.target_type),
                    _ => log.target_type.clone(),
                };
                let ip = log.ip_address.clone().unwrap_or_else(|| "-".to_string());
                let details = log
                    .changed_fields
                    .as_ref()
                    .map(|v| serde_json::to_string(v).unwrap_or_default())
                    .filter(|s| !s.is_empty() && s != "null" && s != "{}")
                    .unwrap_or_else(|| "-".to_string());
                let timestamp = log.created_at.to_string();

                laravel::task::spawn(async move {
                    let msg = format!(
                        "[JagaServer Audit]\nAction: {action}\nActor: {actor}\nTarget: {target}\nIP: {ip}\nDetails: {details}\nTime: {timestamp}"
                    );
                    if let Err(err) = crate::notifications::send_telegram_with_config(&bot_token, &chat_id, &msg).await
                    {
                        tracing::error!(
                            action = %action,
                            error = %err,
                            "Failed to send AuditLog Telegram notification"
                        );
                    }
                });
            }
        }

        Ok(log)
    }
}

pub fn sanitize_json_value(value: Value) -> Value {
    match value {
        Value::Object(map) => {
            let sanitized = map
                .into_iter()
                .map(|(key, val)| {
                    let lower = key.to_lowercase();
                    if REDACTED_KEYS.iter().any(|needle| lower.contains(needle)) {
                        (key, Value::String("[REDACTED]".to_owned()))
                    } else {
                        (key, sanitize_json_value(val))
                    }
                })
                .collect();
            Value::Object(sanitized)
        }
        Value::Array(items) => Value::Array(items.into_iter().map(sanitize_json_value).collect()),
        other => other,
    }
}
