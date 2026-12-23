use app::actions::seed_rbac;
use app::models::{Server, TransferRun, User};
use app::transfers::{
    HostTransfer, TransferCatalog, TransferPlan, has_recent_dry_run, parse_helper_reply, record_outcome,
};
use laravel::model::create;
use laravel::testing::prelude::*;
use laravel::time::civil::Date;

const CATALOG: &str = r#"{
    "ok": true,
    "sources": [{"id": "panen", "path": "/srv/panen", "remotes": ["gdrive"]}],
    "remotes": [{"id": "gdrive", "target": "gdrive:"}, {"id": "arsip", "target": "arsip:lama"}],
    "file_lists": [{"id": "sisa", "path": "/etc/jagaserver/sisa.txt"}]
}"#;

fn catalog() -> TransferCatalog {
    parse_helper_reply(CATALOG).unwrap()
}

fn date(raw: &str) -> Option<Date> {
    Some(raw.parse().unwrap())
}

fn january() -> TransferPlan {
    TransferPlan::resolve(
        &catalog(),
        "panen",
        "gdrive",
        None,
        date("2025-01-01"),
        date("2025-01-31"),
    )
    .unwrap()
}

async fn record_run(server: &Server, plan: &TransferPlan, mode: &str, status: &str) -> TransferRun {
    create!(TransferRun {
        server_id: server.id,
        user_id: None,
        run_id: format!("{mode}-{status}"),
        mode: mode.to_owned(),
        source_id: plan.source_id.clone(),
        source_path: plan.source_path.clone(),
        remote_id: plan.remote_id.clone(),
        remote_target: plan.remote_target.clone(),
        file_list_id: plan.file_list_id.clone(),
        date_from: plan.date_from,
        date_to: plan.date_to,
        status: status.to_owned(),
        exit_code: None,
        log_tail: None,
        started_at: laravel::now(),
        finished_at: None,
    })
    .await
    .unwrap()
}

#[laravel::test]
async fn plan_only_accepts_allowlisted_and_compatible_choices() {
    let resolve = |source, remote, list, from, to| TransferPlan::resolve(&catalog(), source, remote, list, from, to);

    assert!(resolve("panen", "gdrive", Some("sisa"), None, None).is_ok());
    assert!(resolve("lain", "gdrive", None, None, None).is_err());
    assert!(resolve("panen", "lain", None, None, None).is_err());
    assert!(resolve("panen", "arsip", None, None, None).is_err());
    assert!(resolve("panen", "gdrive", Some("lain"), None, None).is_err());
    assert!(resolve("panen", "gdrive", Some("sisa"), date("2025-01-01"), None).is_err());
    assert!(resolve("panen", "gdrive", None, date("2025-02-01"), date("2025-01-01")).is_err());
}

#[laravel::test]
async fn helper_errors_are_reported() {
    let reply = parse_helper_reply::<HostTransfer>(r#"{"ok":false,"error":"Another transfer is still running"}"#);
    assert_eq!(reply.unwrap_err(), "Another transfer is still running");
    assert!(parse_helper_reply::<HostTransfer>("not json").is_err());
}

#[laravel::test]
async fn move_needs_a_successful_dry_run_of_the_same_plan(_app: Application) {
    let server = create!(Server::factory() { label: "Ciputat" }).await.unwrap();
    let plan = january();

    record_run(&server, &plan, "dry-run", "failed").await;
    record_run(&server, &plan, "move", "ok").await;
    assert!(!has_recent_dry_run(server.id, &plan).await.unwrap());

    record_run(&server, &plan, "dry-run", "ok").await;
    assert!(has_recent_dry_run(server.id, &plan).await.unwrap());

    let wider = TransferPlan {
        date_to: None,
        ..plan.clone()
    };
    assert!(!has_recent_dry_run(server.id, &wider).await.unwrap());
    let repointed = TransferPlan {
        source_path: "/srv/lain".to_owned(),
        ..plan
    };
    assert!(!has_recent_dry_run(server.id, &repointed).await.unwrap());
}

#[laravel::test]
async fn finished_and_lost_runs_are_closed(_app: Application) {
    let server = create!(Server::factory() { label: "Ciputat" }).await.unwrap();
    let run = record_run(&server, &january(), "dry-run", "running").await;
    let host = |json: &str| parse_helper_reply::<HostTransfer>(json).unwrap();
    let reload = async || TransferRun::find(run.id).await.unwrap().unwrap();

    let still_running = host(r#"{"ok":true,"run_id":"dry-run-running","status":"running"}"#);
    record_outcome(&server, reload().await, &still_running).await.unwrap();
    assert_eq!(reload().await.status, "running");

    let finished = host(
        r#"{"ok":true,"run_id":"dry-run-running","status":"failed","exit_code":1,"log":"quota exceeded","finished_at":"2026-01-02T03:04:05Z"}"#,
    );
    record_outcome(&server, reload().await, &finished).await.unwrap();
    let closed = reload().await;
    assert_eq!(
        (closed.status.as_str(), closed.exit_code, closed.log_tail.as_deref()),
        ("failed", Some(1), Some("quota exceeded"))
    );

    let orphan = record_run(&server, &january(), "move", "running").await;
    record_outcome(&server, orphan.clone(), &host(r#"{"ok":true,"status":"idle"}"#))
        .await
        .unwrap();
    assert_eq!(
        TransferRun::find(orphan.id).await.unwrap().unwrap().status,
        "interrupted"
    );
}

#[laravel::test]
async fn transfer_routes_require_permission_and_confirmation(app: Application) {
    seed_rbac().await.unwrap();
    let server = create!(Server::factory() { label: "Ciputat" }).await.unwrap();
    let viewer = create!(User::factory() { email: "viewer@hermes.local" }).await.unwrap();
    viewer.assign_role("viewer").await.unwrap();
    let operator = create!(User::factory() { email: "operator@hermes.local" })
        .await
        .unwrap();
    operator.assign_role("operator").await.unwrap();

    let url = format!("/servers/{}/transfers", server.id);
    let body = json!({ "source_id": "panen", "remote_id": "gdrive", "mode": "move" });

    app.get(&url).await.assert_redirect_to("/login");
    app.get(&url).acting_as(&viewer).await.assert_status(403);
    app.post(&url).acting_as(&viewer).json(&body).await.assert_status(403);
    app.delete(format!("{url}/current"))
        .acting_as(&viewer)
        .await
        .assert_status(403);

    app.get(&url)
        .acting_as(&operator)
        .await
        .assert_ok()
        .assert_inertia()
        .component("Servers/Transfers");
    app.post(&url)
        .acting_as(&operator)
        .json(&body)
        .await
        .assert_invalid(&["confirm"]);
    app.post(&url)
        .acting_as(&operator)
        .json(json!({ "source_id": "panen", "remote_id": "gdrive", "mode": "sync" }))
        .await
        .assert_invalid(&["mode"]);
}

#[laravel::test]
async fn transfer_settings_are_owner_only_and_keep_secrets_out_of_the_session(app: Application) {
    seed_rbac().await.unwrap();
    let server = create!(Server::factory() { label: "Ciputat" }).await.unwrap();
    let operator = create!(User::factory() {
        email: "operator@hermes.local"
    })
    .await
    .unwrap();
    operator.assign_role("operator").await.unwrap();
    let owner = create!(User::factory() {
        email: "owner@hermes.local"
    })
    .await
    .unwrap();
    owner.assign_role("owner").await.unwrap();

    let page = format!("/servers/{}/transfers", server.id);
    let source = json!({ "path": "/var/www/html" });
    let remote = json!({ "name": "gdrive" });
    let bad_name = json!({ "name": "nama salah", "client_id": "id", "client_secret": "s3cret", "token": "t0ken" });

    for (url, body) in [("sources", &source), ("remotes", &remote)] {
        let url = format!("{page}/{url}");
        app.post(&url).acting_as(&operator).json(body).await.assert_status(403);
        app.delete(format!("{url}/satu"))
            .acting_as(&operator)
            .await
            .assert_status(403);
    }
    app.get(format!("{page}/remotes/satu"))
        .acting_as(&operator)
        .await
        .assert_status(403);

    app.post(format!("{page}/sources"))
        .acting_as(&owner)
        .json(json!({ "path": "var/www" }))
        .await
        .assert_invalid(&["path"]);
    app.post(format!("{page}/remotes"))
        .acting_as(&owner)
        .from(&page)
        .form(&bad_name)
        .await
        .assert_invalid(&["name"])
        .assert_session_has_input("client_id", "id")
        .assert_session_missing_input("client_secret")
        .assert_session_missing_input("token");
}
