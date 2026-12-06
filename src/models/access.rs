use laravel::model::model;
use laravel::time::Timestamp;
use serde_json::Value;

#[model]
pub struct AccessRule {
    pub id: i64,
    pub server_id: i64,
    pub ip: String,
    pub port: i32,
    pub purpose: Option<String>,
    pub created_by: Option<i64>,
    pub created_ip: String,
    pub expires_at: Timestamp,
    pub revoked_at: Option<Timestamp>,
    #[default]
    pub status: String,
    pub notes: Option<String>,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
}

#[model]
pub struct AccessEvent {
    pub id: i64,
    pub rule_id: Option<i64>,
    pub server_id: i64,
    pub action: String,
    pub ip: String,
    pub port: Option<i32>,
    pub result: String,
    pub output: Option<String>,
    pub actor_id: Option<i64>,
    pub actor_ip: Option<String>,
    pub created_at: Timestamp,
}

#[model]
pub struct ChangeRequest {
    pub id: i64,
    pub kind: String,
    pub server_id: i64,
    pub requested_by: Option<i64>,
    pub requester_ip: String,
    pub payload: Value,
    #[default]
    pub status: String,
    pub nonce: String,
    pub expires_at: Timestamp,
    pub telegram_message_id: Option<i64>,
    pub decided_by_telegram: Option<i64>,
    pub decided_at: Option<Timestamp>,
    pub applied_at: Option<Timestamp>,
    pub result: Option<String>,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
}
