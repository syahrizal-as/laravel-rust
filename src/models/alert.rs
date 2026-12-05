use laravel::auth::policy;
use laravel::model::model;
use laravel::time::Timestamp;
use serde_json::Value;

use crate::models::User;

#[model]
pub struct RulePolicy {
    pub id: i64,
    pub code: String,
    #[default]
    pub version: i32,
    pub severity: String,
    pub title: String,
    #[default]
    pub condition: Value,
    #[default]
    pub recovery_condition: Value,
    #[default]
    pub active: bool,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
}

#[model]
pub struct Alert {
    pub id: i64,
    pub server_id: i64,
    pub rule_policy_id: i64,
    pub rule_code: String,
    pub resource_key: String,
    pub fingerprint: String,
    #[default]
    pub state: String,
    pub severity: String,
    pub title: String,
    pub reason_code: String,
    #[default]
    pub evidence: Value,
    #[default]
    pub occurrence_count: i32,
    #[default]
    pub escalation_level: i32,
    #[default]
    pub recovery_generation: i32,
    pub first_seen_at: Timestamp,
    pub last_seen_at: Timestamp,
    pub resolved_at: Option<Timestamp>,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
}

#[model]
pub struct AlertOccurrence {
    pub id: i64,
    pub alert_id: i64,
    pub probe_result_id: i64,
    pub reason_code: String,
    pub observed_at: Timestamp,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
}

#[model]
pub struct AlertAcknowledgement {
    pub id: i64,
    pub alert_id: i64,
    pub user_id: Option<i64>,
    pub note: String,
    pub acknowledged_at: Timestamp,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
}

#[model]
pub struct NotificationDelivery {
    pub id: i64,
    pub alert_id: i64,
    pub channel: String,
    pub event_type: String,
    pub delivery_key: String,
    #[default]
    pub status: String,
    #[default]
    pub attempt: i32,
    pub last_error: Option<String>,
    pub sent_at: Option<Timestamp>,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
}

pub struct AlertPolicy;

#[policy]
impl AlertPolicy {
    pub async fn view_any(user: &User) -> laravel::Result<bool> {
        user.has_permission("alerts.view").await
    }

    pub async fn view(user: &User, _alert: &Alert) -> laravel::Result<bool> {
        user.has_permission("alerts.view").await
    }

    pub async fn acknowledge(user: &User, _alert: &Alert) -> laravel::Result<bool> {
        user.has_permission("alerts.acknowledge").await
    }

    pub async fn resolve(user: &User, _alert: &Alert) -> laravel::Result<bool> {
        user.has_permission("alerts.resolve").await
    }
}
