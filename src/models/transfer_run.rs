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
    pub file_limit: Option<i32>,
    pub status: String,
    pub exit_code: Option<i32>,
    pub log_tail: Option<String>,
    pub started_at: Timestamp,
    pub finished_at: Option<Timestamp>,
    #[default]
    pub file_events_seen: i32,
}

/// One file a run was asked to move: `pending` until the host reports it `sent` or `failed`;
/// `skipped` when it was only listed by a dry-run or could not be passed to rclone.
#[model]
pub struct TransferFile {
    pub id: i64,
    pub transfer_run_id: i64,
    pub relative_path: String,
    pub size: i64,
    pub modtime: Timestamp,
    #[default]
    pub status: String,
    pub error: Option<String>,
    pub sent_at: Option<Timestamp>,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
}
