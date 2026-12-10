use laravel::model::model;
use laravel::time::Timestamp;

#[model]
pub struct OpsExecution {
    pub id: i64,
    pub server_id: i64,
    pub user_id: Option<i64>,
    pub app_id: String,
    pub app_path: String,
    pub op: String,
    pub status: String,
    pub exit_code: Option<i32>,
    pub stdout_tail: Option<String>,
    pub stderr_tail: Option<String>,
    pub duration_ms: Option<i32>,
    pub requested_at: Timestamp,
    pub executed_at: Option<Timestamp>,
}
