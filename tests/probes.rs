use app::actions::{dispatch_monitoring_run, seed_check_definitions};
use app::models::{CheckDefinition, MonitoringRun, ProbeResult, Server, ServerCheck};
use app::probes;
use app::sanitization::{sanitize_evidence_json, sanitize_probe_text};
use laravel::http::client;
use laravel::model::create;
use laravel::testing::prelude::*;

#[laravel::test]
async fn sanitizer_redacts_private_keys_tokens_and_truncates_oversized_output() {
    let raw = "line1 ok\nAuthorization: Bearer super_secret_jwt\npassword=my_db_pass\n-----BEGIN OPENSSH PRIVATE KEY-----\nabc123\n-----END OPENSSH PRIVATE KEY-----\nline_after";
    let sanitized = sanitize_probe_text(raw, 4096, 50);

    assert!(!sanitized.contains("super_secret_jwt"));
    assert!(!sanitized.contains("my_db_pass"));
    assert!(!sanitized.contains("abc123"));
    assert!(sanitized.contains("[REDACTED_PRIVATE_KEY]"));
    assert!(sanitized.contains("line_after"));

    let oversized = "a".repeat(200);
    let truncated = sanitize_probe_text(&oversized, 50, 10);
    assert!(truncated.ends_with("...[truncated]"));
    assert!(truncated.len() <= 50 + "...[truncated]".len());

    let json_val = sanitize_evidence_json(json!({
        "token": "abc",
        "nested": { "msg": "Bearer xyz123" }
    }));
    assert_eq!(json_val["token"], "[REDACTED]");
    assert_eq!(json_val["nested"]["msg"], "Bearer [REDACTED]");
}

#[laravel::test]
async fn http_probe_handles_ok_5xx_and_fake_errors(_app: Application) {
    let _fake = client::fake()
        .with("healthy.test/*", 200)
        .with("down.test/*", 503)
        .with("unreachable.test/*", client::failed_connection());

    let ok_outcome = probes::http::run("https://healthy.test/up", 5).await;
    assert_eq!(ok_outcome.status, "success");
    assert_eq!(ok_outcome.metrics["http_status"], 200);

    let err_outcome = probes::http::run("https://down.test/up", 5).await;
    assert_eq!(err_outcome.status, "critical");
    assert_eq!(err_outcome.reason_code.as_deref(), Some("HTTP_5XX"));

    let unreachable_outcome = probes::http::run("https://unreachable.test/up", 5).await;
    assert_eq!(unreachable_outcome.status, "unreachable");
    assert_eq!(
        unreachable_outcome.reason_code.as_deref(),
        Some("HTTP_CONNECTION_ERROR")
    );
}

#[laravel::test]
async fn dispatch_skips_retired_servers_and_is_idempotent_per_window(_app: Application) {
    seed_check_definitions().await.unwrap();

    let _fake = client::fake().with("pilot.test/*", 200);

    let http_def = CheckDefinition::query()
        .filter(CheckDefinition::code.eq("http_status"))
        .first()
        .await
        .unwrap()
        .unwrap();

    let retired = create!(Server::factory().retired() {
        label: "Retired Box",
        hostname: "retired.test",
    })
    .await
    .unwrap();

    create!(ServerCheck {
        server_id: retired.id,
        check_definition_id: http_def.id,
        enabled: true,
        interval_seconds: 300,
        timeout_seconds: 5,
        config: json!({ "url": "https://retired.test/up" }),
    })
    .await
    .unwrap();

    let active = create!(Server::factory() {
        label: "Pilot Box",
        hostname: "pilot.test",
    })
    .await
    .unwrap();

    let active_check = create!(ServerCheck {
        server_id: active.id,
        check_definition_id: http_def.id,
        enabled: true,
        interval_seconds: 300,
        timeout_seconds: 5,
        config: json!({ "url": "https://pilot.test/up" }),
    })
    .await
    .unwrap();

    let window = laravel::now().into();
    let run1 = dispatch_monitoring_run("scheduler", None, window).await.unwrap();
    assert_eq!(run1.expected_jobs, 1);

    let reloaded_run = MonitoringRun::find(run1.id).await.unwrap().unwrap();
    assert_eq!(reloaded_run.status, "completed");
    assert_eq!(reloaded_run.completed_jobs, 1);

    let results = ProbeResult::query()
        .filter(ProbeResult::server_check_id.eq(active_check.id))
        .get()
        .await
        .unwrap();
    assert_eq!(results.len(), 1);
    assert_eq!(results[0].status, "success");

    // Re-dispatching for the same window must not create duplicate ProbeResult
    let _run2 = dispatch_monitoring_run("scheduler", None, window).await.unwrap();
    let results_after = ProbeResult::query()
        .filter(ProbeResult::server_check_id.eq(active_check.id))
        .get()
        .await
        .unwrap();
    assert_eq!(results_after.len(), 1);
}
