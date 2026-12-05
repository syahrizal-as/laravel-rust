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

        create!(AuditLog {
            actor_id,
            action: action.into(),
            target_type: target_type.into(),
            target_id,
            changed_fields: sanitized,
            ip_address,
            created_at: laravel::now(),
        })
        .await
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
