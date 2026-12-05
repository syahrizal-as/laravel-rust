use laravel::model::model;
use laravel::time::Timestamp;
use serde_json::Value;

#[model]
pub struct CheckDefinition {
    pub id: i64,
    pub code: String,
    pub probe_type: String,
    #[default]
    pub default_interval_seconds: i32,
    #[default]
    pub default_timeout_seconds: i32,
    #[default]
    pub output_schema: Value,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
}

#[model]
pub struct ServerCheck {
    pub id: i64,
    pub server_id: i64,
    pub check_definition_id: i64,
    #[default]
    pub enabled: bool,
    #[default]
    pub interval_seconds: i32,
    #[default]
    pub timeout_seconds: i32,
    #[default]
    pub config: Value,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
}

#[model]
pub struct MonitoringRun {
    pub id: i64,
    pub trigger: String,
    #[default]
    pub status: String,
    pub started_at: Timestamp,
    pub finished_at: Option<Timestamp>,
    #[default]
    pub expected_jobs: i32,
    #[default]
    pub completed_jobs: i32,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
}

#[model]
pub struct ProbeResult {
    pub id: i64,
    pub monitoring_run_id: i64,
    pub server_id: i64,
    pub server_check_id: i64,
    pub scheduled_window_start: Timestamp,
    pub status: String,
    pub reason_code: Option<String>,
    #[default]
    pub duration_ms: i32,
    #[default]
    pub metrics: Value,
    #[default]
    pub sanitized_evidence: Value,
    pub observed_at: Timestamp,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
}
