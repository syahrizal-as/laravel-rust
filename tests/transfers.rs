use app::actions::seed_rbac;
use app::models::{ChangeRequest, Server, TransferFile, TransferRun, User};
use app::transfers::{
    CHANGE_REQUEST_KIND, FileEventPage, HostTransfer, ListedFile, RemoteCheck, SourceAccess, TransferCatalog,
    TransferPlan, TransferPreview, apply_file_events, has_recent_dry_run, parse_helper_reply, preview_command,
    record_listed_files, record_outcome,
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
        None,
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
        file_limit: plan.limit.map(|limit| limit as i32),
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
    let resolve =
        |source, remote, list, from, to| TransferPlan::resolve(&catalog(), source, remote, list, from, to, None);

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

/// As `rclone lsjson` prints them: nanoseconds and the host's own offset.
fn listed(json: &str) -> Vec<ListedFile> {
    serde_json::from_str(json).unwrap()
}

async fn files_of(run: &TransferRun) -> Vec<(String, String, Option<String>, bool)> {
    let mut files = TransferFile::query()
        .filter(TransferFile::transfer_run_id.eq(run.id))
        .get()
        .await
        .unwrap();
    files.sort_by(|a, b| a.relative_path.cmp(&b.relative_path));
    files
        .into_iter()
        .map(|f| (f.relative_path, f.status, f.error, f.sent_at.is_some()))
        .collect()
}

const LISTING: &str = r#"[
    {"path": "panen.csv", "size": 120, "modtime": "2025-01-31T23:30:00.123456789+07:00"},
    {"path": "arsip/panen.csv", "size": 80, "modtime": "2025-01-15T08:00:00+07:00"},
    {"path": "rusak.csv", "size": 5, "modtime": "2025-01-02T00:00:00Z"},
    {"path": "baris\nbaru.csv", "size": 1, "modtime": "2025-01-02T00:00:00Z", "skipped": "File name contains a control character"}
]"#;

#[laravel::test]
async fn each_listed_file_is_pending_until_the_host_reports_it(_app: Application) {
    let server = create!(Server::factory() { label: "Ciputat" }).await.unwrap();
    let run = record_run(&server, &january(), "move", "running").await;
    record_listed_files(&run, &listed(LISTING)).await.unwrap();

    let stored = TransferFile::query()
        .filter(TransferFile::relative_path.eq("panen.csv"))
        .first()
        .await
        .unwrap()
        .unwrap();
    assert_eq!(
        (stored.size, stored.modtime.to_string().as_str()),
        (120, "2025-01-31T16:30:00.123456Z")
    );

    let page: FileEventPage = parse_helper_reply(
        r#"{"ok": true, "next": 4, "more": false, "events": [
            {"path": "arsip/panen.csv", "status": "failed", "error": "rate limit", "at": "2026-01-02T03:04:05+07:00"},
            {"path": "panen.csv", "status": "sent", "error": null, "at": "2026-01-02T03:04:06+07:00"},
            {"path": "arsip/panen.csv", "status": "sent", "error": null, "at": "2026-01-02T03:05:00+07:00"},
            {"path": "rusak.csv", "status": "failed", "error": "permission denied", "at": "2026-01-02T03:05:01+07:00"}
        ]}"#,
    )
    .unwrap();
    apply_file_events(&run, &page.events).await.unwrap();

    assert_eq!(
        files_of(&run).await,
        vec![
            ("arsip/panen.csv".to_owned(), "sent".to_owned(), None, true),
            (
                "baris\nbaru.csv".to_owned(),
                "skipped".to_owned(),
                Some("File name contains a control character".to_owned()),
                false
            ),
            ("panen.csv".to_owned(), "sent".to_owned(), None, true),
            (
                "rusak.csv".to_owned(),
                "failed".to_owned(),
                Some("permission denied".to_owned()),
                false
            ),
        ]
    );
}

#[laravel::test]
async fn files_still_pending_when_a_run_ends_are_closed(_app: Application) {
    let server = create!(Server::factory() { label: "Ciputat" }).await.unwrap();
    let host = |json: &str| parse_helper_reply::<HostTransfer>(json).unwrap();

    let moved = record_run(&server, &january(), "move", "running").await;
    record_listed_files(&moved, &listed(LISTING)).await.unwrap();
    let page: FileEventPage =
        parse_helper_reply(r#"{"ok": true, "next": 1, "events": [{"path": "panen.csv", "status": "sent"}]}"#).unwrap();
    apply_file_events(&moved, &page.events).await.unwrap();
    record_outcome(
        &server,
        moved.clone(),
        &host(r#"{"ok":true,"run_id":"move-running","status":"stopped","exit_code":143}"#),
    )
    .await
    .unwrap();

    let statuses: Vec<(String, String)> = files_of(&moved)
        .await
        .into_iter()
        .map(|(path, status, _, _)| (path, status))
        .collect();
    assert_eq!(
        statuses,
        vec![
            ("arsip/panen.csv".to_owned(), "failed".to_owned()),
            ("baris\nbaru.csv".to_owned(), "skipped".to_owned()),
            ("panen.csv".to_owned(), "sent".to_owned()),
            ("rusak.csv".to_owned(), "failed".to_owned()),
        ]
    );
    let (_, _, error, _) = &files_of(&moved).await[0];
    assert!(error.as_deref().unwrap().contains("`stopped`"));

    let dry = record_run(&server, &january(), "dry-run", "running").await;
    record_listed_files(&dry, &listed(LISTING)).await.unwrap();
    // A dry-run's rows are never marked sent, even if a report claimed so.
    record_outcome(
        &server,
        dry.clone(),
        &host(r#"{"ok":true,"run_id":"dry-run-running","status":"ok","exit_code":0}"#),
    )
    .await
    .unwrap();
    assert!(
        files_of(&dry)
            .await
            .iter()
            .all(|(_, status, _, sent)| status == "skipped" && !sent)
    );
}

#[laravel::test]
async fn run_file_log_is_listed_failures_first_for_the_runs_server_only(app: Application) {
    seed_rbac().await.unwrap();
    let server = create!(Server::factory() { label: "Ciputat" }).await.unwrap();
    let other = create!(Server::factory() { label: "Serpong" }).await.unwrap();
    let viewer = create!(User::factory() { email: "viewer@hermes.local" }).await.unwrap();
    viewer.assign_role("viewer").await.unwrap();
    let owner = create!(User::factory() { email: "owner@hermes.local" }).await.unwrap();
    owner.assign_role("owner").await.unwrap();

    let run = record_run(&server, &january(), "move", "running").await;
    record_listed_files(&run, &listed(LISTING)).await.unwrap();
    let page: FileEventPage = parse_helper_reply(
        r#"{"ok": true, "next": 1, "events": [{"path": "rusak.csv", "status": "failed", "error": "permission denied"}]}"#,
    )
    .unwrap();
    apply_file_events(&run, &page.events).await.unwrap();

    let url = format!("/servers/{}/transfers/{}/files", server.id, run.id);
    app.get(&url).acting_as(&viewer).await.assert_status(403);
    app.get(format!("/servers/{}/transfers/{}/files", other.id, run.id))
        .acting_as(&owner)
        .await
        .assert_status(404);

    app.get(&url)
        .acting_as(&owner)
        .await
        .assert_ok()
        .assert_json_path("total", 4)
        .assert_json_path("files.0.relative_path", "rusak.csv")
        .assert_json_path("files.0.status", "failed")
        .assert_json_path("files.0.error", "permission denied");

    app.get(format!("/servers/{}/transfers", server.id))
        .acting_as(&owner)
        .await
        .assert_ok()
        .assert_inertia()
        .component("Servers/Transfers")
        .equals(&format!("fileCounts.{}.pending", run.id), 2)
        .equals(&format!("fileCounts.{}.failed", run.id), 1)
        .equals(&format!("fileCounts.{}.skipped", run.id), 1);
}

#[test]
fn a_move_is_blocked_until_the_run_as_user_may_delete_from_the_source() {
    let blocked: SourceAccess = parse_helper_reply(
        r#"{"ok": true, "id": "pemanen", "writable": false, "run_as": "www-data", "path": "/var/www/panen/pemanen_images",
            "complete": true, "blocked_path": "/var/www/panen/pemanen_images", "owner": "root", "group": "root", "mode": "755",
            "fix": "chown -R www-data:www-data /var/www/panen/pemanen_images", "reason": "..."}"#,
    )
    .unwrap();
    let blocker = blocked.move_blocker().unwrap();
    assert!(blocker.contains("/var/www/panen/pemanen_images dimiliki root:root, bukan www-data"));
    assert!(blocker.contains("Jalankan dulu di server: chown -R www-data:www-data /var/www/panen/pemanen_images"));

    let writable: SourceAccess = parse_helper_reply(
        r#"{"ok": true, "id": "pemanen", "writable": true, "run_as": "www-data", "path": "/var/www/panen/pemanen_images", "complete": true}"#,
    )
    .unwrap();
    assert_eq!(writable.move_blocker(), None);

    let missing_user =
        parse_helper_reply::<SourceAccess>(r#"{"ok": false, "error": "run_as user does not exist: www-dat"}"#);
    assert_eq!(missing_user.unwrap_err(), "run_as user does not exist: www-dat");
}

#[laravel::test]
async fn source_access_needs_transfer_permission(app: Application) {
    seed_rbac().await.unwrap();
    let server = create!(Server::factory() { label: "Ciputat" }).await.unwrap();
    let viewer = create!(User::factory() { email: "viewer@hermes.local" }).await.unwrap();
    viewer.assign_role("viewer").await.unwrap();
    let url = format!("/servers/{}/transfers/sources/panen", server.id);

    app.get(&url).await.assert_redirect_to("/login");
    app.get(&url).acting_as(&viewer).await.assert_status(403);
}

async fn request_move(server: &Server, requester: &User, ip: &str) -> ChangeRequest {
    create!(ChangeRequest {
        kind: CHANGE_REQUEST_KIND,
        server_id: server.id,
        requested_by: Some(requester.id),
        requester_ip: ip,
        payload: serde_json::to_value(january()).unwrap(),
        status: "pending",
        nonce: format!("nonce-{ip}"),
        expires_at: laravel::time::Timestamp::from(laravel::now() + laravel::time::SignedDuration::from_secs(900)),
        telegram_message_id: None,
        decided_by_telegram: None,
        decided_at: None,
        applied_at: None,
        result: None,
    })
    .await
    .unwrap()
}

#[laravel::test]
async fn the_owner_decides_a_pending_move_on_the_transfers_page(app: Application) {
    seed_rbac().await.unwrap();
    let server = create!(Server::factory() { label: "Ciputat" }).await.unwrap();
    let owner = create!(User::factory() { email: "owner@hermes.local" }).await.unwrap();
    owner.assign_role("owner").await.unwrap();
    let operator = create!(User::factory() { email: "operator@hermes.local", name: "Operator Ciputat" })
        .await
        .unwrap();
    operator.assign_role("operator").await.unwrap();
    let here = request_move(&server, &operator, "127.0.0.1").await;
    let elsewhere = request_move(&server, &operator, "203.0.113.7").await;
    let url = format!("/servers/{}/transfers", server.id);

    let page = app.get(&url).acting_as(&owner).await;
    let props = page.assert_ok().assert_inertia();
    props
        .equals("pendingRequests.0.id", elsewhere.id)
        .equals("pendingRequests.0.can_decide", false)
        .equals("pendingRequests.1.id", here.id)
        .equals("pendingRequests.1.can_decide", true)
        .equals("pendingRequests.1.requested_by", "Operator Ciputat")
        .missing("pendingRequests.1.nonce");
    app.get(&url)
        .acting_as(&operator)
        .await
        .assert_inertia()
        .equals("pendingRequests.1.can_decide", false);

    app.post(format!("/access/change-requests/{}/reject", here.id))
        .acting_as(&owner)
        .from(&url)
        .await
        .assert_redirect_back();
    let here = ChangeRequest::find(here.id).await.unwrap().unwrap();
    assert_eq!(here.status, "rejected");
    app.get(&url)
        .acting_as(&owner)
        .await
        .assert_inertia()
        .equals("pendingRequests.0.id", elsewhere.id)
        .missing("pendingRequests.1");
}

fn oldest(limit: u32) -> TransferPlan {
    TransferPlan::resolve(
        &catalog(),
        "panen",
        "gdrive",
        None,
        None,
        date("2023-12-31"),
        Some(limit),
    )
    .unwrap()
}

#[test]
fn a_limit_is_sent_only_when_set_so_older_hosts_keep_working() {
    assert_eq!(
        january().start_command("move"),
        "transfer start panen gdrive - 2025-01-01 2025-01-31 move"
    );
    assert_eq!(
        oldest(500).start_command("dry-run"),
        "transfer start panen gdrive - - 2023-12-31 dry-run 500"
    );
    assert_eq!(
        oldest(500).filter_label(),
        "file diubah (modtime) sampai 2023-12-31, maks. 500 file tertua (modtime)"
    );

    // Approvals requested before the limit existed still read back as "no limit".
    let mut old_payload = serde_json::to_value(january()).unwrap();
    old_payload.as_object_mut().unwrap().remove("limit");
    let plan: TransferPlan = serde_json::from_value(old_payload).unwrap();
    assert_eq!(plan, january());
}

#[laravel::test]
async fn a_move_needs_a_dry_run_with_the_same_limit(_app: Application) {
    let server = create!(Server::factory() { label: "Ciputat" }).await.unwrap();
    record_run(&server, &oldest(5), "dry-run", "ok").await;

    assert!(has_recent_dry_run(server.id, &oldest(5)).await.unwrap());
    assert!(!has_recent_dry_run(server.id, &oldest(10)).await.unwrap());
    let mut unlimited = oldest(5);
    unlimited.limit = None;
    assert!(!has_recent_dry_run(server.id, &unlimited).await.unwrap());
}

#[laravel::test]
async fn a_limit_must_be_a_positive_number(app: Application) {
    seed_rbac().await.unwrap();
    let server = create!(Server::factory() { label: "Ciputat" }).await.unwrap();
    let operator = create!(User::factory() { email: "operator@hermes.local" })
        .await
        .unwrap();
    operator.assign_role("operator").await.unwrap();
    let url = format!("/servers/{}/transfers", server.id);

    for limit in [json!(0), json!(1_000_000), json!("banyak")] {
        app.post(&url)
            .acting_as(&operator)
            .json(json!({ "source_id": "panen", "remote_id": "gdrive", "mode": "dry-run", "limit": limit }))
            .await
            .assert_invalid(&["limit"]);
    }
}

#[test]
fn a_preview_sends_the_filters_and_reads_an_empty_result() {
    assert_eq!(
        preview_command("panen", None, date("2023-12-31"), Some(5)).unwrap(),
        "transfer preview panen - 2023-12-31 5"
    );
    assert_eq!(
        preview_command("panen", None, None, None).unwrap(),
        "transfer preview panen - - -"
    );
    assert!(preview_command("panen; id", None, None, None).is_err());

    let empty: TransferPreview = parse_helper_reply(
        r#"{"ok": true, "file_count": 0, "total_size_bytes": 0, "oldest_modtime": null, "newest_modtime": null}"#,
    )
    .unwrap();
    assert_eq!((empty.file_count, empty.oldest_modtime), (0, None));
}

#[laravel::test]
async fn a_preview_needs_permission_and_never_requests_approval(app: Application) {
    seed_rbac().await.unwrap();
    let server = create!(Server::factory() { label: "Ciputat", secret_reference: None })
        .await
        .unwrap();
    let viewer = create!(User::factory() { email: "viewer@hermes.local" }).await.unwrap();
    viewer.assign_role("viewer").await.unwrap();
    let owner = create!(User::factory() { email: "owner@hermes.local" }).await.unwrap();
    owner.assign_role("owner").await.unwrap();
    let url = format!("/servers/{}/transfers/preview", server.id);
    let body = json!({ "source_id": "panen", "date_from": null, "date_to": "2023-12-31", "limit": 5 });

    app.post(&url).acting_as(&viewer).json(&body).await.assert_status(403);
    app.post(&url)
        .acting_as(&owner)
        .json(json!({ "source_id": "panen", "limit": 0 }))
        .await
        .assert_invalid(&["limit"]);

    // The server has no SSH key, so the host's failure must come back as an answer, not a 500.
    let reply = app.post(&url).acting_as(&owner).json(&body).await;
    reply.assert_ok().assert_json_missing_path("preview");
    assert_eq!(ChangeRequest::query().count().await.unwrap(), 0);
    assert_eq!(TransferRun::query().count().await.unwrap(), 0);
}

#[laravel::test]
async fn only_an_answer_from_google_marks_an_account_valid_or_not(_app: Application) {
    let check = |raw: &str| RemoteCheck::from_reply(&parse_helper_reply(raw));

    let valid = check(r#"{"ok": true, "id": "gdrive", "total": null, "free": null}"#).unwrap();
    assert_eq!((valid.ok, valid.error), (true, None));
    let refused = check(r#"{"ok": false, "error": "rclone: invalid_grant"}"#).unwrap();
    assert_eq!(
        (refused.ok, refused.error.as_deref()),
        (false, Some("rclone: invalid_grant"))
    );
    assert_eq!(
        check(r#"{"ok": false, "error": "rclone did not answer within 45s"}"#),
        None
    );
    assert_eq!(RemoteCheck::from_reply(&Err("SSH timeout".to_owned())), None);
}
