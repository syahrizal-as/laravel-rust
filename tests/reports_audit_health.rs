use app::actions::{build_weekly_report, prune_old_probe_results, seed_rbac};
use app::models::{CheckDefinition, MonitoringRun, ProbeResult, Server, ServerCheck, User};
use app::probes::cloudflare;
use laravel::http::client;
use laravel::model::create;
use laravel::testing::prelude::*;

#[laravel::test]
async fn health_endpoints_report_live_ready_and_protected_deep(app: Application) {
    seed_rbac().await.unwrap();

    app.get("/health/live")
        .await
        .assert_ok()
        .assert_json(json!({ "status": "live" }));

    app.get("/health/ready")
        .await
        .assert_ok()
        .assert_json(json!({ "status": "ready", "database": "ok" }));

    app.get("/health/deep").await.assert_redirect_to("/login");

    let viewer = create!(User::factory() {
        email: "viewer@hermes.local",
    })
    .await
    .unwrap();
    viewer.assign_role("viewer").await.unwrap();

    app.get("/health/deep").acting_as(&viewer).await.assert_ok();
}

#[laravel::test]
async fn weekly_report_and_audit_logs_enforce_rbac_and_render(app: Application) {
    seed_rbac().await.unwrap();

    let _active = create!(Server::factory() {
        label: "Ciputat",
    })
    .await
    .unwrap();
    let _retired = create!(Server::factory().retired() {
        label: "Retired Box",
    })
    .await
    .unwrap();

    let viewer = create!(User::factory() {
        email: "viewer@hermes.local",
    })
    .await
    .unwrap();
    viewer.assign_role("viewer").await.unwrap();

    app.get("/reports/weekly")
        .acting_as(&viewer)
        .await
        .assert_ok()
        .assert_inertia()
        .component("Reports/Weekly")
        .has("report.servers.1");

    // Viewer and operator cannot view audit logs
    app.get("/audit-logs").acting_as(&viewer).await.assert_forbidden();

    let operator = create!(User::factory() {
        email: "operator@hermes.local",
    })
    .await
    .unwrap();
    operator.assign_role("operator").await.unwrap();

    app.get("/audit-logs").acting_as(&operator).await.assert_forbidden();

    let owner = create!(User::factory() {
        email: "owner@hermes.local",
    })
    .await
    .unwrap();
    owner.assign_role("owner").await.unwrap();

    app.get("/audit-logs")
        .acting_as(&owner)
        .await
        .assert_ok()
        .assert_inertia()
        .component("AuditLogs/Index");
}

#[laravel::test]
async fn cloudflare_collector_handles_ok_and_missing_token(_app: Application) {
    let missing = cloudflare::fetch_zone_summary("zone-1", None).await;
    assert!(!missing.available);
    assert_eq!(missing.reason_code.as_deref(), Some("CLOUDFLARE_TOKEN_MISSING"));

    let _http = client::fake().with(
        "api.cloudflare.com/*",
        json!({
            "data": {
                "viewer": {
                    "zones": [{
                        "httpRequests1dGroups": [{
                            "dimensions": { "date": "2026-12-01" },
                            "sum": { "requests": 12000, "cachedRequests": 9000, "threats": 42, "bytes": 104857600 }
                        }]
                    }]
                }
            }
        }),
    );

    let ok = cloudflare::fetch_zone_summary("zone-1", Some("cf-ro-token")).await;
    assert!(ok.available);
    assert_eq!(ok.requests_total, Some(12000));
    assert_eq!(ok.cached_requests, Some(9000));
    assert_eq!(ok.threats_flagged, Some(42));
    assert_eq!(ok.daily.len(), 1);
}

#[laravel::test]
async fn retention_prune_deletes_results_older_than_30_days_and_keeps_recent(_app: Application) {
    let server = create!(Server::factory() {
        label: "Retention Host",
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

    let old_time = laravel::now() - laravel::time::SignedDuration::from_hours(24 * 35);
    create!(ProbeResult {
        monitoring_run_id: run.id,
        server_id: server.id,
        server_check_id: check.id,
        scheduled_window_start: old_time.clone(),
        status: "success",
        observed_at: old_time,
    })
    .await
    .unwrap();

    let recent_time = laravel::now();
    create!(ProbeResult {
        monitoring_run_id: run.id,
        server_id: server.id,
        server_check_id: check.id,
        scheduled_window_start: recent_time.clone(),
        status: "success",
        observed_at: recent_time,
    })
    .await
    .unwrap();

    let deleted = prune_old_probe_results(30).await.unwrap();
    assert_eq!(deleted, 1);

    let remaining = ProbeResult::query()
        .filter(ProbeResult::server_check_id.eq(check.id))
        .get()
        .await
        .unwrap();
    assert_eq!(remaining.len(), 1);
}

#[laravel::test]
async fn weekly_report_excludes_s3_collectors(_app: Application) {
    create!(Server::factory() {
        label: "Host Server",
        collector_type: "ssh",
    })
    .await
    .unwrap();
    create!(Server::factory() {
        label: "S3 Bucket",
        collector_type: "s3",
    })
    .await
    .unwrap();

    let report = build_weekly_report().await.unwrap();
    let labels: Vec<&str> = report.servers.iter().map(|row| row.label.as_str()).collect();

    assert_eq!(labels, vec!["Host Server"]);
}
