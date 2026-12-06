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
    pub top_errors: Value,
    pub parse_errors: i32,
    pub collected_at: Timestamp,
}
