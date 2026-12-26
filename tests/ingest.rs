use app::actions::seed_check_definitions;
use app::http::handlers::ingest::hmac_sha256_hex;
use app::models::{DomainEvent, IngestToken, RulePolicy, Server};
use laravel::model::create;
use laravel::testing::prelude::*;
use laravel::time::SignedDuration;
use sha2::{Digest, Sha256};

fn current_unix_ts() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

fn sign_request(raw_secret: &str, ts: i64, body: &str) -> String {
    let secret_hash = hex::encode(Sha256::digest(raw_secret.as_bytes()));
    let signed = format!("{ts}.{body}");
    format!("sha256={}", hmac_sha256_hex(secret_hash.as_bytes(), signed.as_bytes()))
}

async fn setup_ingest_server(raw_secret: &str, scopes: serde_json::Value) -> Server {
    let server = create!(Server::factory() {
        label: "Ingest Test Server",
        lifecycle_status: "active",
        public_domains: json!(["example.test"]),
    })
    .await
    .unwrap();

    let secret_hash = hex::encode(Sha256::digest(raw_secret.as_bytes()));
    create!(IngestToken {
        server_id: server.id,
        name: "test-token".to_owned(),
        secret_hash,
        scopes,
        last_used_at: None,
        revoked_at: None,
        created_at: laravel::now(),
    })
    .await
    .unwrap();

    server
}

#[test]
fn test_vector_signature_matches_spec() {
    let secret = "test-secret";
    let ts = 1796567999i64;
    let body =
        r#"{"domain":"example.test","kind":"login_failed","message":"boom 42","occurred_at":"2026-12-06T14:00:00Z"}"#;

    let key = hex::encode(Sha256::digest(secret.as_bytes()));
    assert_eq!(key, "9caf06bb4436cdbfa20af9121a626bc1093c4f54b31c0fa937957856135345b6");

    let signed = format!("{ts}.{body}");
    let sig = hmac_sha256_hex(key.as_bytes(), signed.as_bytes());
    assert_eq!(sig, "1506b3644a8937627d6c4a02cc35dda2183f65c89aba2c628824c335ccde6b44");
}

#[laravel::test]
async fn replay_same_request_returns_deduplicated(app: Application) {
    seed_check_definitions().await.unwrap();
    let secret = "test-secret";
    let server = setup_ingest_server(secret, json!(["events"])).await;
    let ts = current_unix_ts();
    let occurred_at = (laravel::now() - SignedDuration::from_hours(1)).to_string();
    let body = json!({
        "domain": "example.test",
        "kind": "login_failed",
        "occurred_at": occurred_at,
        "user_ref": "user:42",
        "ip": "203.0.113.10",
        "message": "Invalid credentials"
    })
    .to_string();
    let sig = sign_request(secret, ts, &body);

    let res1 = app
        .post("/api/ingest/events")
        .header("content-type", "application/json")
        .header("user-agent", "JagaServer-Ingest/1.0")
        .header("x-jaga-server", server.id.to_string())
        .header("x-jaga-timestamp", ts.to_string())
        .header("x-jaga-signature", sig.clone())
        .body(body.clone())
        .await;
    res1.assert_status(201);

    let res2 = app
        .post("/api/ingest/events")
        .header("content-type", "application/json")
        .header("user-agent", "JagaServer-Ingest/1.0")
        .header("x-jaga-server", server.id.to_string())
        .header("x-jaga-timestamp", ts.to_string())
        .header("x-jaga-signature", sig)
        .body(body)
        .await;
    res2.assert_ok()
        .assert_json(json!({ "ok": true, "deduplicated": true }));

    let count = DomainEvent::query()
        .filter(DomainEvent::server_id.eq(server.id))
        .count()
        .await
        .unwrap();
    assert_eq!(count, 1);
}

#[laravel::test]
async fn same_body_different_timestamp_creates_new_event(app: Application) {
    seed_check_definitions().await.unwrap();
    let secret = "test-secret";
    let server = setup_ingest_server(secret, json!(["events"])).await;
    let ts1 = current_unix_ts() - 10;
    let ts2 = ts1 + 1;
    let body = json!({
        "domain": "example.test",
        "kind": "login_failed",
        "user_ref": "user:7",
        "ip": "203.0.113.11",
        "message": "Invalid password"
    })
    .to_string();

    app.post("/api/ingest/events")
        .header("content-type", "application/json")
        .header("x-jaga-server", server.id.to_string())
        .header("x-jaga-timestamp", ts1.to_string())
        .header("x-jaga-signature", sign_request(secret, ts1, &body))
        .body(body.clone())
        .await
        .assert_status(201);

    app.post("/api/ingest/events")
        .header("content-type", "application/json")
        .header("x-jaga-server", server.id.to_string())
        .header("x-jaga-timestamp", ts2.to_string())
        .header("x-jaga-signature", sign_request(secret, ts2, &body))
        .body(body)
        .await
        .assert_status(201);

    let count = DomainEvent::query()
        .filter(DomainEvent::server_id.eq(server.id))
        .count()
        .await
        .unwrap();
    assert_eq!(count, 2);
}

#[laravel::test]
async fn occurred_at_persisted_and_clamped(app: Application) {
    seed_check_definitions().await.unwrap();
    let secret = "test-secret";
    let server = setup_ingest_server(secret, json!(["events"])).await;
    let ts = current_unix_ts();

    // The database keeps microseconds.
    let two_hours_ago = laravel::time::Timestamp::from_microsecond(
        (laravel::now() - SignedDuration::from_hours(2))
            .timestamp()
            .as_microsecond(),
    )
    .unwrap();
    let valid_body = json!({
        "domain": "example.test",
        "kind": "login_success",
        "occurred_at": two_hours_ago.to_string(),
        "user_ref": "user:100",
        "ip": "203.0.113.20"
    })
    .to_string();

    app.post("/api/ingest/events")
        .header("content-type", "application/json")
        .header("x-jaga-server", server.id.to_string())
        .header("x-jaga-timestamp", ts.to_string())
        .header("x-jaga-signature", sign_request(secret, ts, &valid_body))
        .body(valid_body)
        .await
        .assert_status(201);

    let first_event = DomainEvent::query()
        .filter(DomainEvent::server_id.eq(server.id))
        .order_by(DomainEvent::id.asc())
        .first()
        .await
        .unwrap()
        .unwrap();
    assert_eq!(first_event.occurred_at, two_hours_ago);

    let out_of_range_body = json!({
        "domain": "example.test",
        "kind": "exception",
        "occurred_at": "2020-01-01T00:00:00Z",
        "message": "Old timestamp test"
    })
    .to_string();

    app.post("/api/ingest/events")
        .header("content-type", "application/json")
        .header("x-jaga-server", server.id.to_string())
        .header("x-jaga-timestamp", (ts + 1).to_string())
        .header("x-jaga-signature", sign_request(secret, ts + 1, &out_of_range_body))
        .body(out_of_range_body)
        .await
        .assert_status(201);

    let second_event = DomainEvent::query()
        .filter(DomainEvent::server_id.eq(server.id))
        .order_by(DomainEvent::id.desc())
        .first()
        .await
        .unwrap()
        .unwrap();
    let min_allowed: laravel::time::Timestamp = (laravel::now() - SignedDuration::from_hours(24)).into();
    let max_allowed: laravel::time::Timestamp = (laravel::now() + SignedDuration::from_secs(5 * 60)).into();
    assert!(second_event.occurred_at >= min_allowed && second_event.occurred_at <= max_allowed);
}

#[laravel::test]
async fn ingest_enforces_token_scope_and_server_domain_ownership(app: Application) {
    let secret = "scoped-secret";
    let server = setup_ingest_server(secret, json!(["read_only"])).await;
    let ts = current_unix_ts();
    let body = json!({
        "domain": "example.test",
        "kind": "login_failed",
        "message": "bad scope"
    })
    .to_string();

    app.post("/api/ingest/events")
        .header("content-type", "application/json")
        .header("x-jaga-server", server.id.to_string())
        .header("x-jaga-timestamp", ts.to_string())
        .header("x-jaga-signature", sign_request(secret, ts, &body))
        .body(body)
        .await
        .assert_status(401);

    let secret2 = "events-secret";
    let secret2_hash = hex::encode(Sha256::digest(secret2.as_bytes()));
    create!(IngestToken {
        server_id: server.id,
        name: "events-token".to_owned(),
        secret_hash: secret2_hash,
        scopes: json!(["events"]),
        last_used_at: None,
        revoked_at: None,
        created_at: laravel::now(),
    })
    .await
    .unwrap();

    let foreign_domain_body = json!({
        "domain": "not-owned.test",
        "kind": "login_failed",
        "message": "foreign domain"
    })
    .to_string();

    app.post("/api/ingest/events")
        .header("content-type", "application/json")
        .header("x-jaga-server", server.id.to_string())
        .header("x-jaga-timestamp", ts.to_string())
        .header("x-jaga-signature", sign_request(secret2, ts, &foreign_domain_body))
        .body(foreign_domain_body)
        .await
        .assert_status(403);
}

#[laravel::test]
async fn seed_rule_policies_is_idempotent(_app: Application) {
    seed_check_definitions().await.unwrap();
    let count1 = RulePolicy::query().count().await.unwrap();
    assert_eq!(count1, 29);

    seed_check_definitions().await.unwrap();
    let count2 = RulePolicy::query().count().await.unwrap();
    assert_eq!(count2, count1);

    for code in [
        "APP_LOGIN_FAILED_BURST",
        "APP_LOGIN_NEW_IP",
        "APP_EXCEPTION_NEW",
        "APP_EXCEPTION_SPIKE",
    ] {
        let exists = RulePolicy::query()
            .filter(RulePolicy::code.eq(code) & RulePolicy::version.eq(1))
            .first()
            .await
            .unwrap()
            .is_some();
        assert!(exists, "missing rule policy {code}");
    }
}
