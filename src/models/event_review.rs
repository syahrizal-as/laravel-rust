use laravel::model::model;
use laravel::time::Timestamp;

/// An event someone set aside for a manual check, copied from the raw requests at that moment.
#[model]
pub struct EventCheck {
    pub id: i64,
    pub server_id: i64,
    pub user_id: Option<i64>,
    pub ip: String,
    pub path: String,
    pub verdict: String,
    pub domain: String,
    pub method: String,
    pub status: i16,
    pub country_code: Option<String>,
    pub asn_number: Option<i64>,
    pub asn_org: Option<String>,
    pub request_count: i64,
    pub last_seen: Timestamp,
    pub flagged_at: Timestamp,
}

/// A named filter combination on the events page, as its URL query string.
#[model]
pub struct EventView {
    pub id: i64,
    pub user_id: i64,
    pub name: String,
    pub query_string: String,
}
