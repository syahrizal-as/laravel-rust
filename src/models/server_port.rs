use laravel::model::model;
use laravel::time::Timestamp;

#[model]
pub struct ServerPort {
    pub id: i64,
    pub server_id: i64,
    pub port: i32,
    pub status: String,
    pub checked_at: Timestamp,
}
