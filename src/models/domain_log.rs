use laravel::model::model;
use laravel::time::Timestamp;
use serde_json::Value;

#[model]
pub struct DomainLogSummary {
    pub id: i64,
    pub server_id: i64,
    pub domain: String,
    pub source: String,
    pub window_start: Timestamp,
    pub window_seconds: i32,
    pub requests: i32,
    pub status_2xx: i32,
    pub status_3xx: i32,
    pub status_4xx: i32,
    pub status_5xx: i32,
    #[default]
    pub login_paths: Value,
    #[default]
    pub top_paths: Value,
    #[default]
    pub top_errors: Value,
    pub parse_errors: i32,
    pub collected_at: Timestamp,
}

#[model]
pub struct IngestToken {
    pub id: i64,
    pub server_id: i64,
    pub name: String,
    pub secret_hash: String,
    #[default]
    pub scopes: Value,
    pub last_used_at: Option<Timestamp>,
    pub revoked_at: Option<Timestamp>,
    pub created_at: Timestamp,
}

#[model]
pub struct DomainEvent {
    pub id: i64,
    pub server_id: i64,
    pub domain: String,
    pub kind: String,
    pub occurred_at: Timestamp,
    pub received_at: Timestamp,
    pub user_ref: Option<String>,
    pub ip: Option<String>,
    pub path: Option<String>,
    pub message: Option<String>,
    pub severity: Option<String>,
    pub event_hash: String,
}
