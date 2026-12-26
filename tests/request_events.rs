use app::actions::{prune_request_events, record_recent_requests, take_recent_requests};
use app::models::{RawRequestEvent, Server};
use app::probes::ssh::parse_collector_output;
use laravel::model::create;
use laravel::testing::prelude::*;
use laravel::time::Timestamp;
use serde_json::Value;

fn with_test_databases() -> Application {
    app::testing::configure()
        .with_env(
            "GEOLITE_PATH",
            concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures/geolite"),
        )
        .create()
}

fn without_databases() -> Application {
    app::testing::configure()
        .with_env("GEOLITE_PATH", "/nonexistent")
        .create()
}

fn request(ip: &str, path: &str, status: i64) -> Value {
    let now: Timestamp = laravel::now().into();
    json!({
        "ip": ip,
        "path": path,
        "method": "GET",
        "status": status,
        "user_agent": "curl/8.0",
        "ts": now.as_second() - 60,
    })
}

fn snapshot_metrics(recent_requests: Vec<Value>) -> Value {
    let raw = json!({
        "schema_version": "1.0",
        "hostname": "web-1",
        "uptime_seconds": 60,
        "memory": { "total_mb": 1024, "available_mb": 512 },
        "load_avg": { "one": 0.1, "five": 0.1, "fifteen": 0.1 },
        "web_domains": [{
            "domain": "shop.test",
            "source": "nginx",
            "requests": 1,
            "recent_requests": recent_requests,
        }],
    });
    let outcome = parse_collector_output(&raw.to_string(), 10);
    assert_eq!(outcome.status, "success");
    outcome.metrics
}

async fn record(server: &Server, recent_requests: Vec<Value>) -> Vec<RawRequestEvent> {
    let requests = take_recent_requests(&mut snapshot_metrics(recent_requests));
    record_recent_requests(server.id, requests).await.unwrap();

    RawRequestEvent::query()
        .filter(RawRequestEvent::server_id.eq(server.id))
        .order_by(RawRequestEvent::id.asc())
        .get()
        .await
        .unwrap()
}

#[laravel::test(app = with_test_databases)]
async fn requests_are_stored_with_their_origin_and_verdict(_app: Application) {
    let server = create!(Server::factory() {}).await.unwrap();

    let events = record(
        &server,
        vec![
            request("81.2.69.142", "/checkout?card=4111", 200),
            request("1.128.0.1", "/.git/config", 403),
            request("10.0.0.5", "/api", 429),
        ],
    )
    .await;

    assert_eq!(events.len(), 3);
    assert_eq!(events[0].domain, "shop.test");
    assert_eq!(events[0].path, "/checkout");
    assert_eq!(events[0].country_code.as_deref(), Some("GB"));
    assert_eq!(events[0].verdict, "logged");
    assert_eq!(events[1].asn_number, Some(1221));
    assert_eq!(events[1].asn_org.as_deref(), Some("Telstra Pty Ltd"));
    assert_eq!(events[1].verdict, "checked");
    assert_eq!(events[2].country_code, None);
    assert_eq!(events[2].verdict, "checked");
}

#[laravel::test(app = without_databases)]
async fn requests_are_stored_without_origin_when_databases_are_missing(_app: Application) {
    let server = create!(Server::factory() {}).await.unwrap();

    let events = record(&server, vec![request("81.2.69.142", "/", 200)]).await;

    assert_eq!(events.len(), 1);
    assert_eq!(events[0].country_code, None);
}

#[laravel::test]
async fn invalid_requests_are_skipped_without_losing_the_rest(_app: Application) {
    let server = create!(Server::factory() {}).await.unwrap();
    let mut stale = request("203.0.113.9", "/", 200);
    stale["ts"] = json!(1_000_000);
    let mut odd_method = request("203.0.113.9", "/", 200);
    odd_method["method"] = json!("TRACE");

    let events = record(
        &server,
        vec![
            request("not-an-ip", "/", 200),
            request("203.0.113.9", "/", 999),
            json!("garbage"),
            stale,
            odd_method,
            request("::ffff:203.0.113.9", &format!("/a\u{0}{}", "é".repeat(400)), 200),
        ],
    )
    .await;

    assert_eq!(events.len(), 1);
    assert_eq!(events[0].ip, "203.0.113.9");
    assert!(events[0].path.starts_with("/aé"));
}

#[laravel::test]
async fn visitor_requests_are_removed_from_probe_metrics(_app: Application) {
    let mut metrics = snapshot_metrics(vec![request("203.0.113.9", "/", 200); 250]);

    let requests = take_recent_requests(&mut metrics);

    assert_eq!(requests.len(), 200);
    assert!(!metrics.to_string().contains("203.0.113.9"));
    assert_eq!(metrics["web_domains"][0]["requests"], 1);
}

#[laravel::test]
async fn request_events_are_pruned_after_48_hours(app: Application) {
    let server = create!(Server::factory() {}).await.unwrap();
    record(&server, vec![request("203.0.113.9", "/old", 200)]).await;
    app.travel(49.hours());
    record(&server, vec![request("203.0.113.9", "/new", 200)]).await;

    assert_eq!(prune_request_events(48).await.unwrap(), 1);

    let remaining = RawRequestEvent::query().get().await.unwrap();
    assert_eq!(remaining.len(), 1);
    assert_eq!(remaining[0].path, "/new");
}
