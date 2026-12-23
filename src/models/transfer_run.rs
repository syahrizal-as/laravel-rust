use laravel::model::model;
use laravel::time::{Timestamp, civil::Date};

#[model]
pub struct TransferRun {
    pub id: i64,
    pub server_id: i64,
    pub user_id: Option<i64>,
    pub run_id: String,
    pub mode: String,
    pub source_id: String,
    pub source_path: String,
    pub remote_id: String,
    pub remote_target: String,
    pub file_list_id: Option<String>,
    pub date_from: Option<Date>,
    pub date_to: Option<Date>,
    pub status: String,
    pub exit_code: Option<i32>,
    pub log_tail: Option<String>,
    pub started_at: Timestamp,
    pub finished_at: Option<Timestamp>,
}
