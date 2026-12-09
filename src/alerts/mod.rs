use laravel::db;
use laravel::model::{create, update};
use serde_json::json;

use crate::jobs::SendTelegramAlertJob;
use crate::models::{Alert, AlertOccurrence, ProbeResult, RulePolicy, Server};
use crate::rules::{RuleEvaluation, compute_fingerprint};
use crate::sanitization::sanitize_evidence_json;

pub struct PendingNotification {
    pub alert_id: i64,
    pub server_label: String,
    pub event_type: String,
}

pub fn is_dashboard_only_rule(rule_code: &str, collector_type: &str) -> bool {
    rule_code.starts_with("S3_") || (collector_type == "s3" && rule_code == "TLS_INVALID")
}

pub fn should_notify_telegram(rule_code: &str, collector_type: &str, suppressed_or_maintenance: bool) -> bool {
    !suppressed_or_maintenance && !is_dashboard_only_rule(rule_code, collector_type)
}

pub async fn process_evaluations(
    server: &Server,
    probe_result: &ProbeResult,
    evaluations: &[RuleEvaluation],
) -> laravel::Result<Vec<PendingNotification>> {
    if evaluations.is_empty() {
        return Ok(Vec::new());
    }

    let in_maintenance = server.lifecycle_status == "maintenance" || server.has_active_maintenance_window().await?;

    let mut pending = Vec::new();
    let now: laravel::time::Timestamp = laravel::now().into();
    let evals = evaluations.to_vec();
    let server_id = server.id;
    let server_label = server.label.clone();
    let collector_type = server.collector_type.clone();
    let probe_result_id = probe_result.id;
    let observed_at = probe_result.observed_at;

    let notifications = db::transaction(async move |_| -> laravel::Result<Vec<PendingNotification>> {
        let mut to_notify = Vec::new();

        for eval in evals {
            let Some(policy) = RulePolicy::query()
                .filter(RulePolicy::code.eq(eval.rule_code.as_str()) & RulePolicy::active.eq(true))
                .order_by(RulePolicy::version.desc())
                .first()
                .await?
            else {
                continue;
            };

            let fingerprint = compute_fingerprint(server_id, &eval.rule_code, &eval.resource_key, policy.version);

            let open_alert = Alert::query()
                .filter(Alert::fingerprint.eq(fingerprint.as_str()) & Alert::state.ne("resolved"))
                .first()
                .await?;

            let dashboard_only = is_dashboard_only_rule(&eval.rule_code, &collector_type);

            if eval.violated {
                let sanitized_ev = sanitize_evidence_json(eval.evidence.clone());
                match open_alert {
                    Some(mut alert) => {
                        let next_count = alert.occurrence_count + 1;
                        update!(alert {
                            occurrence_count: next_count,
                            last_seen_at: now,
                            reason_code: eval.reason_code.clone(),
                            evidence: sanitized_ev,
                        })
                        .await?;

                        create!(AlertOccurrence {
                            alert_id: alert.id,
                            probe_result_id,
                            reason_code: eval.reason_code.clone(),
                            observed_at,
                        })
                        .await?;
                    }
                    None => {
                        let state = if in_maintenance { "suppressed" } else { "open" };
                        let alert = create!(Alert {
                            server_id,
                            rule_policy_id: policy.id,
                            rule_code: eval.rule_code.clone(),
                            resource_key: eval.resource_key.clone(),
                            fingerprint,
                            state,
                            severity: eval.severity.clone(),
                            title: eval.title.clone(),
                            reason_code: eval.reason_code.clone(),
                            evidence: sanitized_ev,
                            occurrence_count: 1,
                            escalation_level: 0,
                            recovery_generation: 0,
                            first_seen_at: now,
                            last_seen_at: now,
                            resolved_at: None,
                        })
                        .await?;

                        create!(AlertOccurrence {
                            alert_id: alert.id,
                            probe_result_id,
                            reason_code: eval.reason_code.clone(),
                            observed_at,
                        })
                        .await?;

                        if !in_maintenance && !dashboard_only {
                            to_notify.push(PendingNotification {
                                alert_id: alert.id,
                                server_label: server_label.clone(),
                                event_type: "new".to_owned(),
                            });
                        }
                    }
                }
            } else if eval.recovered
                && let Some(mut alert) = open_alert
            {
                let next_gen = alert.recovery_generation + 1;
                let was_suppressed = alert.state == "suppressed";
                update!(alert {
                    state: "resolved",
                    resolved_at: Some(now),
                    last_seen_at: now,
                    recovery_generation: next_gen,
                    evidence: json!({ "recovered_at": now }),
                })
                .await?;

                if !was_suppressed && !dashboard_only {
                    to_notify.push(PendingNotification {
                        alert_id: alert.id,
                        server_label: server_label.clone(),
                        event_type: "recovered".to_owned(),
                    });
                }
            }
        }

        Ok(to_notify)
    })
    .await?;

    for item in notifications {
        SendTelegramAlertJob {
            alert_id: item.alert_id,
            server_label: item.server_label.clone(),
            event_type: item.event_type.clone(),
        }
        .dispatch()
        .await?;
        pending.push(item);
    }

    Ok(pending)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn s3_rules_are_dashboard_only_and_never_notify_telegram() {
        for code in [
            "S3_DOWN",
            "S3_AUTH_FAILED",
            "S3_BUCKET_MISSING",
            "S3_OBJECT_STALE",
            "S3_EMPTY",
            "S3_TLS_ERROR",
            "S3_SLOW",
            "S3_FRESHNESS_UNVERIFIED",
            "S3_WRONG_REGION",
        ] {
            assert!(is_dashboard_only_rule(code, "s3"));
            assert!(!should_notify_telegram(code, "s3", false));
            assert!(!should_notify_telegram(code, "s3", true));
        }
        assert!(is_dashboard_only_rule("TLS_INVALID", "s3"));
        assert!(!should_notify_telegram("TLS_INVALID", "s3", false));
    }

    #[test]
    fn non_s3_rules_preserve_telegram_notification() {
        for code in ["HTTP_DOWN", "TLS_INVALID", "SSH_UNREACHABLE", "WEB_5XX_SPIKE"] {
            assert!(!is_dashboard_only_rule(code, "http_only"));
            assert!(should_notify_telegram(code, "http_only", false));
            assert!(!should_notify_telegram(code, "http_only", true));
        }
    }
}
