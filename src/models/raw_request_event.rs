use laravel::model::model;
use laravel::time::Timestamp;

#[model]
pub struct RawRequestEvent {
    pub id: i64,
    pub server_id: i64,
    pub domain: String,
    pub ip: String,
    pub path: String,
    pub method: String,
    pub status: i16,
    pub user_agent: Option<String>,
    pub country_code: Option<String>,
    pub asn_number: Option<i64>,
    pub asn_org: Option<String>,
    pub verdict: String,
    pub occurred_at: Timestamp,
    pub received_at: Timestamp,
}
