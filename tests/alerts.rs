use app::actions::seed_rbac;
use app::alerts;
use app::models::{
    Alert, AlertAcknowledgement, AlertOccurrence, AuditLog, CheckDefinition, MonitoringRun, NotificationDelivery,
    ProbeResult, Server, ServerCheck, User,
};
use app::notifications::deliver_telegram_alert;
use app::rules::{compute_fingerprint, evaluate_probe_result, seed_rule_policies};
use laravel::http::client;
use laravel::model::create;
use laravel::testing::prelude::*;

#[laravel::test]
async fn rule_engine_evaluates_deterministic_rules_and_fingerprints() {
    let fp1 = compute_fingerprint(10, "DISK_CRITICAL", "disk:/", 1);
    let fp2 = compute_fingerprint(10, "DISK_CRITICAL", "DISK:/", 1);
    assert_eq!(fp1, fp2);

    let ssh_evals = evaluate_probe_result(
        "ssh",
        "success",
        None,
        &json!({
            "schema_version": "1.0",
            "hostname": "ciputat",
            "uptime_seconds": 1000,
            "memory": { "total_mb": 4096, "available_mb": 1024 },
            "load_avg": { "one": 1.0, "five": 1.0, "fifteen": 1.0 },
            "disks": [{ "mount": "/", "usage_percent": 94.0, "inode_percent": 20.0 }],
            "services": [{ "name": "php8.3-fpm", "active": false, "sub_state": "failed" }],
            "failed_units": ["php8.3-fpm.service"],
            "oom_events_recent": 1,
            "fail2ban": null,
            "ssh_auth_summary": null,
            "listeners": [],
            "firewall": { "active": true, "default_incoming": "deny", "exposed_db_ports": [5432] }
        }),
    );

    assert!(ssh_evals.iter().any(|e| e.rule_code == "DISK_CRITICAL" && e.violated));
    assert!(ssh_evals.iter().any(|e| e.rule_code == "SERVICE_DOWN" && e.violated));
    assert!(ssh_evals.iter().any(|e| e.rule_code == "OOM_EVENT" && e.violated));
    assert!(
        ssh_evals
            .iter()
            .any(|e| e.rule_code == "DB_PUBLIC_ANYWHERE" && e.violated)
    );
    // fail2ban is null -> must NOT trigger FAIL2BAN_INACTIVE
    assert!(!ssh_evals.iter().any(|e| e.rule_code == "FAIL2BAN_INACTIVE"));
}

#[laravel::test]
async fn alert_orchestrator_deduplicates_and_auto_recovers(_app: Application) {
    seed_rule_policies().await.unwrap();

    let server = create!(Server::factory() {
        label: "Ciputat",
    })
    .await
    .unwrap();

    let def = create!(CheckDefinition {
        code: "http_status",
        probe_type: "http",
    })
    .await
    .unwrap();

    let check = create!(ServerCheck {
        server_id: server.id,
        check_definition_id: def.id,
    })
    .await
    .unwrap();

    let run = create!(MonitoringRun {
        trigger: "scheduler",
        started_at: laravel::now(),
    })
    .await
    .unwrap();

    let p1 = create!(ProbeResult {
        monitoring_run_id: run.id,
        server_id: server.id,
        server_check_id: check.id,
        scheduled_window_start: laravel::now(),
        status: "critical",
        reason_code: Some("HTTP_5XX".to_owned()),
        observed_at: laravel::now(),
    })
    .await
    .unwrap();

    let down_evals = evaluate_probe_result("http", "critical", Some("HTTP_5XX"), &json!({}));
    alerts::process_evaluations(&server, &p1, &down_evals).await.unwrap();

    let p2 = create!(ProbeResult {
        monitoring_run_id: run.id,
        server_id: server.id,
        server_check_id: check.id,
        scheduled_window_start: laravel::now() + 300.seconds(),
        status: "critical",
        reason_code: Some("HTTP_5XX".to_owned()),
        observed_at: laravel::now(),
    })
    .await
    .unwrap();

    alerts::process_evaluations(&server, &p2, &down_evals).await.unwrap();

    let all_alerts = Alert::query()
        .filter(Alert::server_id.eq(server.id))
        .get()
        .await
        .unwrap();
    assert_eq!(all_alerts.len(), 1);
    assert_eq!(all_alerts[0].occurrence_count, 2);
    assert_eq!(all_alerts[0].state, "open");

    let occurrences = AlertOccurrence::query()
        .filter(AlertOccurrence::alert_id.eq(all_alerts[0].id))
        .get()
        .await
        .unwrap();
    assert_eq!(occurrences.len(), 2);

    // Recovery
    let p3 = create!(ProbeResult {
        monitoring_run_id: run.id,
        server_id: server.id,
        server_check_id: check.id,
        scheduled_window_start: laravel::now() + 600.seconds(),
        status: "success",
        observed_at: laravel::now(),
    })
    .await
    .unwrap();
    let ok_evals = evaluate_probe_result("http", "success", None, &json!({ "latency_ms": 50 }));
    alerts::process_evaluations(&server, &p3, &ok_evals).await.unwrap();

    let recovered = Alert::find(all_alerts[0].id).await.unwrap().unwrap();
    assert_eq!(recovered.state, "resolved");
    assert_eq!(recovered.recovery_generation, 1);
    assert!(recovered.resolved_at.is_some());
}

#[laravel::test]
async fn telegram_delivery_is_idempotent_by_delivery_key(_app: Application) {
    seed_rule_policies().await.unwrap();
    unsafe {
        std::env::set_var("TELEGRAM_BOT_TOKEN", "test-bot-token");
        std::env::set_var("TELEGRAM_CHAT_ID", "123456");
    }

    let http = client::fake().with("api.telegram.org/*", 200);

    let server = create!(Server::factory() {
        label: "Sumopod",
    })
    .await
    .unwrap();
    let policy = app::models::RulePolicy::query()
        .filter(app::models::RulePolicy::code.eq("HTTP_DOWN"))
        .first()
        .await
        .unwrap()
        .unwrap();

    let alert = create!(Alert {
        server_id: server.id,
        rule_policy_id: policy.id,
        rule_code: "HTTP_DOWN",
        resource_key: "http:primary",
        fingerprint: "fp-telegram-test",
        state: "open",
        severity: "critical",
        title: "HTTP endpoint down",
        reason_code: "HTTP_5XX",
        first_seen_at: laravel::now(),
        last_seen_at: laravel::now(),
    })
    .await
    .unwrap();

    deliver_telegram_alert(alert.id, "Sumopod", "new").await.unwrap();
    // Second call with same delivery_key must be skipped idempotently
    deliver_telegram_alert(alert.id, "Sumopod", "new").await.unwrap();

    http.assert_sent_count(1);

    let deliveries = NotificationDelivery::query()
        .filter(NotificationDelivery::alert_id.eq(alert.id))
        .get()
        .await
        .unwrap();
    assert_eq!(deliveries.len(), 1);
    assert_eq!(deliveries[0].status, "sent");
}

#[laravel::test]
async fn alert_center_rbac_enforces_acknowledge_and_resolve_policies(app: Application) {
    seed_rbac().await.unwrap();
    seed_rule_policies().await.unwrap();

    let server = create!(Server::factory() {
        label: "Asabisa",
    })
    .await
    .unwrap();
    let policy = app::models::RulePolicy::query()
        .filter(app::models::RulePolicy::code.eq("HTTP_DOWN"))
        .first()
        .await
        .unwrap()
        .unwrap();

    let alert = create!(Alert {
        server_id: server.id,
        rule_policy_id: policy.id,
        rule_code: "HTTP_DOWN",
        resource_key: "http:primary",
        fingerprint: "fp-rbac-test",
        state: "open",
        severity: "critical",
        title: "HTTP endpoint down",
        reason_code: "HTTP_5XX",
        first_seen_at: laravel::now(),
        last_seen_at: laravel::now(),
    })
    .await
    .unwrap();

    let viewer = create!(User::factory() {
        email: "viewer@hermes.local",
    })
    .await
    .unwrap();
    viewer.assign_role("viewer").await.unwrap();

    app.get("/alerts")
        .acting_as(&viewer)
        .await
        .assert_ok()
        .assert_inertia()
        .component("Alerts/Index");

    app.post(format!("/alerts/{}/acknowledge", alert.id))
        .acting_as(&viewer)
        .json(json!({ "note": "should fail" }))
        .await
        .assert_forbidden();

    let operator = create!(User::factory() {
        email: "operator@hermes.local",
    })
    .await
    .unwrap();
    operator.assign_role("operator").await.unwrap();

    app.post(format!("/alerts/{}/acknowledge", alert.id))
        .acting_as(&operator)
        .json(json!({ "note": "Checking php-fpm via runbook" }))
        .await
        .assert_redirect();

    let acked = Alert::find(alert.id).await.unwrap().unwrap();
    assert_eq!(acked.state, "acknowledged");

    let ack_record = AlertAcknowledgement::query()
        .filter(AlertAcknowledgement::alert_id.eq(alert.id))
        .first()
        .await
        .unwrap();
    assert!(ack_record.is_some());

    // Operator cannot resolve administratively
    app.post(format!("/alerts/{}/resolve", alert.id))
        .acting_as(&operator)
        .await
        .assert_forbidden();

    let owner = create!(User::factory() {
        email: "owner@hermes.local",
    })
    .await
    .unwrap();
    owner.assign_role("owner").await.unwrap();

    app.post(format!("/alerts/{}/resolve", alert.id))
        .acting_as(&owner)
        .await
        .assert_redirect();

    let resolved = Alert::find(alert.id).await.unwrap().unwrap();
    assert_eq!(resolved.state, "resolved");

    let audit = AuditLog::query()
        .filter(AuditLog::action.eq("alert.resolved"))
        .first()
        .await
        .unwrap();
    assert!(audit.is_some());
}

#[laravel::test]
async fn owner_can_bulk_resolve_open_alerts_and_viewer_is_denied(app: Application) {
    seed_rbac().await.unwrap();
    seed_rule_policies().await.unwrap();

    let server = create!(Server::factory() {
        label: "Bulk Target",
    })
    .await
    .unwrap();
    let policy = app::models::RulePolicy::query()
        .filter(app::models::RulePolicy::code.eq("HTTP_DOWN"))
        .first()
        .await
        .unwrap()
        .unwrap();

    let a1 = create!(Alert {
        server_id: server.id,
        rule_policy_id: policy.id,
        rule_code: "HTTP_DOWN",
        resource_key: "http:1",
        fingerprint: "fp-bulk-1",
        state: "open",
        severity: "critical",
        title: "Endpoint 1 down",
        reason_code: "HTTP_5XX",
        first_seen_at: laravel::now(),
        last_seen_at: laravel::now(),
    })
    .await
    .unwrap();

    let a2 = create!(Alert {
        server_id: server.id,
        rule_policy_id: policy.id,
        rule_code: "HTTP_DOWN",
        resource_key: "http:2",
        fingerprint: "fp-bulk-2",
        state: "acknowledged",
        severity: "warning",
        title: "Endpoint 2 slow",
        reason_code: "HTTP_SLOW",
        first_seen_at: laravel::now(),
        last_seen_at: laravel::now(),
    })
    .await
    .unwrap();

    let viewer = create!(User::factory() {
        email: "viewer@hermes.local",
    })
    .await
    .unwrap();
    viewer.assign_role("viewer").await.unwrap();

    app.post("/alerts/bulk-resolve")
        .acting_as(&viewer)
        .json(json!({ "alert_ids": [a1.id, a2.id] }))
        .await
        .assert_forbidden();

    let owner = create!(User::factory() {
        email: "owner@hermes.local",
    })
    .await
    .unwrap();
    owner.assign_role("owner").await.unwrap();

    app.post("/alerts/bulk-resolve")
        .acting_as(&owner)
        .json(json!({ "alert_ids": [a1.id, a2.id] }))
        .await
        .assert_redirect();

    assert_eq!(Alert::find(a1.id).await.unwrap().unwrap().state, "resolved");
    assert_eq!(Alert::find(a2.id).await.unwrap().unwrap().state, "resolved");

    let audit = AuditLog::query()
        .filter(AuditLog::action.eq("alert.bulk_resolved"))
        .first()
        .await
        .unwrap();
    assert!(audit.is_some());
}

mod approval_callbacks {
    use app::notifications::{
        ApprovalDecision, CALLBACK_DATA_MAX_BYTES, approval_callback_data, callback_token_matches,
        parse_approval_callback,
    };

    // Ops and transfer nonces are 64 hex characters, Access Control's 32.
    const OPS_NONCE: &str = "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08";
    const ACCESS_NONCE: &str = "0123456789abcdef0123456789abcdef";

    #[test]
    fn every_button_fits_telegrams_callback_data_limit() {
        let long_nonce = "f".repeat(200);
        for nonce in [OPS_NONCE, ACCESS_NONCE, long_nonce.as_str()] {
            for decision in [ApprovalDecision::Approve, ApprovalDecision::Reject] {
                let data = approval_callback_data(i64::MAX, nonce, decision);
                assert!(data.len() <= CALLBACK_DATA_MAX_BYTES, "{} bytes: {data}", data.len());
            }
        }
    }

    #[test]
    fn a_button_is_read_back_as_its_request_and_decision() {
        let approve = approval_callback_data(27, OPS_NONCE, ApprovalDecision::Approve);
        assert_eq!(approve, "27:9f86d081884c7d65:a");
        let (id, token, decision) = parse_approval_callback(&approve).unwrap();
        assert_eq!((id, decision), (27, ApprovalDecision::Approve));
        assert!(callback_token_matches(OPS_NONCE, token));

        let reject = approval_callback_data(27, OPS_NONCE, ApprovalDecision::Reject);
        assert_eq!(parse_approval_callback(&reject).unwrap().2, ApprovalDecision::Reject);

        // Buttons already sent in the long form keep working.
        let old = format!("12:{ACCESS_NONCE}:approve");
        let (id, token, decision) = parse_approval_callback(&old).unwrap();
        assert_eq!((id, decision), (12, ApprovalDecision::Approve));
        assert!(callback_token_matches(ACCESS_NONCE, token));
    }

    #[test]
    fn a_forged_or_cut_short_button_is_refused() {
        assert!(!callback_token_matches(OPS_NONCE, "0000000000000000"));
        assert!(!callback_token_matches(OPS_NONCE, "9f86"));
        assert!(!callback_token_matches(OPS_NONCE, ""));
        assert!(!callback_token_matches(ACCESS_NONCE, &OPS_NONCE[..16]));
        for data in [
            "27:9f86d081884c7d65:x",
            "27:9f86d081884c7d65",
            "abc:9f86d081884c7d65:a",
            "",
        ] {
            assert!(parse_approval_callback(data).is_none(), "{data}");
        }
    }
}
