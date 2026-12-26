use app::actions::seed_rbac;
use app::models::{EventCheck, EventView, RawRequestEvent, Server, User};
use laravel::db::{self, values};
use laravel::model::create;
use laravel::testing::prelude::*;
use laravel::time::{SignedDuration, Timestamp};
use serde_json::Value;

struct Visit<'a> {
    ip: &'a str,
    method: &'a str,
    path: &'a str,
    status: i16,
    country: Option<&'a str>,
    minutes_ago: i64,
}

impl Default for Visit<'_> {
    fn default() -> Self {
        Self {
            ip: "203.0.113.9",
            method: "GET",
            path: "/",
            status: 200,
            country: Some("ID"),
            minutes_ago: 5,
        }
    }
}

fn minutes_ago(minutes: i64) -> Timestamp {
    (laravel::now() - SignedDuration::from_mins(minutes)).into()
}

async fn viewer() -> User {
    seed_rbac().await.unwrap();
    let user = create!(User::factory() {}).await.unwrap();
    user.assign_role("viewer").await.unwrap();
    user
}

async fn visit(server: &Server, visit: Visit<'_>) {
    create!(RawRequestEvent {
        server_id: server.id,
        domain: "shop.test",
        ip: visit.ip,
        path: visit.path,
        method: visit.method,
        status: visit.status,
        user_agent: Some("=HYPERLINK(\"http://evil.test\")".to_owned()),
        country_code: visit.country.map(str::to_owned),
        asn_number: Some(7713),
        asn_org: Some("Telkom, PT".to_owned()),
        verdict: if visit.status == 403 { "checked" } else { "logged" },
        occurred_at: minutes_ago(visit.minutes_ago),
        received_at: minutes_ago(visit.minutes_ago),
    })
    .await
    .unwrap();
}

async fn summary(server: &Server, requests: i32, collected_minutes_ago: i64) {
    db::table("domain_log_summaries")
        .insert(values! {
            server_id: server.id,
            domain: "shop.test",
            source: "nginx",
            window_start: minutes_ago(collected_minutes_ago),
            window_seconds: 900,
            requests: requests,
            collected_at: minutes_ago(collected_minutes_ago),
        })
        .await
        .unwrap();
}

async fn get_json(app: &Application, user: &User, uri: String) -> Value {
    let response = app.get(uri).acting_as(user).await;
    response.assert_ok();
    response.json()
}

#[laravel::test]
async fn visitor_data_requires_access_to_the_server(app: Application) {
    seed_rbac().await.unwrap();
    let server = create!(Server::factory() {}).await.unwrap();
    let outsider = create!(User::factory() {}).await.unwrap();

    for path in ["traffic", "attacks-summary?by=ip", "events", "events/export"] {
        let uri = format!("/api/servers/{}/{path}", server.id);
        app.get(uri.clone()).await.assert_redirect();
        app.get(uri).acting_as(&outsider).await.assert_status(403);
    }
}

#[laravel::test]
async fn traffic_counts_every_request_and_masks_visitors(app: Application) {
    let user = viewer().await;
    let server = create!(Server::factory() {}).await.unwrap();
    let other = create!(Server::factory() {}).await.unwrap();
    summary(&server, 900, 120).await;
    summary(&server, 100, 2).await;
    summary(&other, 5000, 2).await;
    visit(&server, Visit::default()).await;
    visit(
        &server,
        Visit {
            country: Some("SG"),
            ..Visit::default()
        },
    )
    .await;
    visit(
        &server,
        Visit {
            country: Some("GB"),
            path: "/.env",
            ip: "2001:db8::1",
            ..Visit::default()
        },
    )
    .await;
    visit(&other, Visit::default()).await;

    let opened_at = minutes_ago(10);
    let base = format!("/api/servers/{}/traffic?opened_at={opened_at}", server.id);
    let all = get_json(&app, &user, base.clone()).await;

    assert_eq!(all["requests_in_range"], 1000);
    assert_eq!(all["since_opened"], 100);
    assert_eq!(all["sampled_requests"], 3);
    assert_eq!(
        all["by_continent"],
        json!([{ "continent": "AS", "count": 2 }, { "continent": "EU", "count": 1 }])
    );
    assert_eq!(all["live"].as_array().unwrap().len(), 3);
    assert!(!all.to_string().contains("203.0.113.9"));

    let attacks = get_json(&app, &user, format!("{base}&attacks_only=true")).await;
    assert_eq!(attacks["live"].as_array().unwrap().len(), 1);
    assert_eq!(attacks["live"][0]["masked_ip"], "2001:*");
}

#[laravel::test]
async fn attacks_are_ranked_by_each_dimension(app: Application) {
    let user = viewer().await;
    let server = create!(Server::factory() {}).await.unwrap();
    visit(&server, Visit::default()).await;
    for _ in 0..2 {
        visit(
            &server,
            Visit {
                path: "/.git/config",
                ..Visit::default()
            },
        )
        .await;
    }
    visit(
        &server,
        Visit {
            path: "/login",
            method: "POST",
            status: 403,
            ip: "198.51.100.1",
            ..Visit::default()
        },
    )
    .await;
    visit(
        &server,
        Visit {
            path: "/admin",
            status: 403,
            country: None,
            ..Visit::default()
        },
    )
    .await;

    let ranking = async |by: &str| {
        get_json(
            &app,
            &user,
            format!("/api/servers/{}/attacks-summary?by={by}", server.id),
        )
        .await
    };

    let by_ip = ranking("ip").await;
    assert_eq!(by_ip["total"], 4);
    assert_eq!(
        by_ip["items"][0],
        json!({ "key": "203.0.113.9", "label": "203.0.113.9", "count": 3, "percentage": 75.0 })
    );
    let by_rule = ranking("rule").await;
    let rules: Vec<_> = by_rule["items"]
        .as_array()
        .unwrap()
        .iter()
        .map(|item| (item["key"].as_str().unwrap(), item["count"].as_i64().unwrap()))
        .collect();
    assert_eq!(
        rules,
        [("harmful_content", 2), ("login_attempts", 1), ("refused_by_status", 1)]
    );
    assert_eq!(ranking("network").await["items"][0]["label"], "Telkom, PT");
    assert_eq!(ranking("site").await["items"][0]["key"], "shop.test");
    assert_eq!(ranking("page").await["items"][0]["key"], "/.git/config");
    assert_eq!(ranking("country").await["items"][1]["key"], Value::Null);
}

#[laravel::test]
async fn events_are_grouped_filtered_and_bucketed_by_hour(app: Application) {
    let user = viewer().await;
    let server = create!(Server::factory() {}).await.unwrap();
    for minutes_ago in [5, 6, 7] {
        visit(
            &server,
            Visit {
                path: "/.git/config",
                status: 403,
                minutes_ago,
                ..Visit::default()
            },
        )
        .await;
    }
    visit(
        &server,
        Visit {
            path: "/WP-LOGIN.php",
            method: "POST",
            country: Some("SG"),
            ..Visit::default()
        },
    )
    .await;
    visit(
        &server,
        Visit {
            path: "/login",
            ..Visit::default()
        },
    )
    .await;
    visit(
        &server,
        Visit {
            path: "/old",
            minutes_ago: 60 * 30,
            ..Visit::default()
        },
    )
    .await;

    let events = async |query: &str| get_json(&app, &user, format!("/api/servers/{}/events?{query}", server.id)).await;

    let all = events("").await;
    assert_eq!(
        (&all["matching_requests"], &all["matching_events"]),
        (&json!(5), &json!(3))
    );
    let hours = all["histogram"].as_array().unwrap();
    assert_eq!(hours.len(), 25);
    assert_eq!(
        hours.iter().map(|hour| hour["checked"].as_i64().unwrap()).sum::<i64>(),
        3
    );

    let git = events("filter[path]=/.git&filter[verdict]=checked").await;
    assert_eq!(git["events"].as_array().unwrap().len(), 1);
    assert_eq!(git["events"][0]["count"], 3);
    assert_eq!(
        events("filter[path]=/.git&group=false").await["events"]
            .as_array()
            .unwrap()
            .len(),
        3
    );

    assert_eq!(
        events("filter[preset]=login_attempts").await["events"][0]["path"],
        "/WP-LOGIN.php"
    );
    assert_eq!(events("filter[preset]=harmful_content").await["matching_requests"], 3);
    assert_eq!(events("filter[preset]=logged_only").await["matching_requests"], 2);
    assert_eq!(events("filter[country]=sg").await["matching_requests"], 1);
    assert_eq!(events("filter[ip]=203.0.113").await["matching_requests"], 0);
    assert_eq!(events("filter[path]=%25").await["matching_requests"], 0);
    assert_eq!(events("range=48h").await["matching_requests"], 6);
    assert_eq!(events("per_page=1&page=2").await["events"].as_array().unwrap().len(), 1);
}

#[laravel::test]
async fn unknown_filters_are_rejected_instead_of_ignored(app: Application) {
    let user = viewer().await;
    let server = create!(Server::factory() {}).await.unwrap();

    for (query, field) in [
        ("filter[preset]=high_score", "filter.preset"),
        ("filter[verdict]=bogus", "filter.verdict"),
    ] {
        for path in ["events", "events/export"] {
            app.get(format!("/api/servers/{}/{path}?{query}", server.id))
                .header("accept", "application/json")
                .acting_as(&user)
                .await
                .assert_invalid(&[field]);
        }
    }
}

#[laravel::test]
async fn export_applies_the_filters_and_neutralizes_formulas(app: Application) {
    let user = viewer().await;
    let server = create!(Server::factory() {}).await.unwrap();
    visit(
        &server,
        Visit {
            path: "/.env",
            status: 403,
            ..Visit::default()
        },
    )
    .await;
    visit(
        &server,
        Visit {
            path: "/home",
            ..Visit::default()
        },
    )
    .await;

    let response = app
        .get(format!(
            "/api/servers/{}/events/export?filter[verdict]=checked",
            server.id
        ))
        .acting_as(&user)
        .await;
    response.assert_ok();
    let csv = response.text();

    assert_eq!(csv.lines().count(), 2);
    assert!(csv.contains(r#""Telkom, PT","GET","/.env","403","checked","'=HYPERLINK(""http://evil.test"")""#));
}

#[laravel::test]
async fn traffic_page_opens_only_for_users_who_can_view_the_server(app: Application) {
    let user = viewer().await;
    let outsider = create!(User::factory() {}).await.unwrap();
    let server = create!(Server::factory() {}).await.unwrap();
    let uri = format!("/servers/{}/traffic", server.id);

    app.get(uri.clone())
        .acting_as(&user)
        .await
        .assert_ok()
        .assert_inertia()
        .component("Servers/Traffic")
        .has("server");
    app.get(uri).acting_as(&outsider).await.assert_status(403);
}

#[laravel::test]
async fn attack_pages_open_only_for_users_who_can_view_the_server(app: Application) {
    let user = viewer().await;
    let outsider = create!(User::factory() {}).await.unwrap();
    let server = create!(Server::factory() {}).await.unwrap();
    visit(&server, Visit::default()).await;

    for (path, component) in [
        ("attacks", "Servers/Attacks"),
        ("events?filter[domain]=shop.test&filter[asn]=7713", "Servers/Events"),
    ] {
        let uri = format!("/servers/{}/{path}", server.id);
        app.get(uri.clone())
            .acting_as(&user)
            .await
            .assert_ok()
            .assert_inertia()
            .component(component)
            .has("server");
        app.get(uri).acting_as(&outsider).await.assert_status(403);
    }

    let count = async |filter: &str| {
        get_json(&app, &user, format!("/api/servers/{}/events?{filter}", server.id)).await["matching_requests"].clone()
    };
    assert_eq!(count("filter[domain]=shop.test&filter[asn]=7713").await, 1);
    assert_eq!(count("filter[domain]=blog.test").await, 0);
    assert_eq!(count("filter[asn]=1").await, 0);
}

#[laravel::test]
async fn a_flagged_event_outlives_the_raw_requests_until_it_is_removed(app: Application) {
    let operator = viewer().await;
    let viewer = create!(User::factory() {}).await.unwrap();
    viewer.assign_role("viewer").await.unwrap();
    operator.assign_role("operator").await.unwrap();
    let server = create!(Server::factory() {}).await.unwrap();
    let other = create!(Server::factory() {}).await.unwrap();
    for minutes_ago in [5, 9] {
        visit(
            &server,
            Visit {
                path: "/.env",
                status: 403,
                minutes_ago,
                ..Visit::default()
            },
        )
        .await;
    }

    let uri = format!("/servers/{}/event-checks", server.id);
    let event = json!({ "ip": "203.0.113.9", "path": "/.env", "verdict": "checked" });
    app.post(uri.clone())
        .json(event.clone())
        .acting_as(&viewer)
        .await
        .assert_status(403);
    app.post(format!("/servers/{}/event-checks", other.id))
        .json(event.clone())
        .acting_as(&operator)
        .await
        .assert_status(404);
    for _ in 0..2 {
        app.post(uri.clone())
            .json(event.clone())
            .acting_as(&operator)
            .await
            .assert_redirect();
    }

    RawRequestEvent::query().delete().await.unwrap();
    let check = EventCheck::query().sole().await.unwrap();
    assert_eq!((check.request_count, check.user_id), (2, Some(operator.id)));

    app.delete(format!("/servers/{}/event-checks/{}", other.id, check.id))
        .acting_as(&operator)
        .await
        .assert_status(404);
    app.delete(format!("{uri}/{}", check.id))
        .acting_as(&operator)
        .await
        .assert_redirect();
    assert_eq!(EventCheck::query().count().await.unwrap(), 0);
}

#[laravel::test]
async fn saved_views_belong_to_one_user_and_are_replaced_by_name(app: Application) {
    let user = viewer().await;
    let stranger = create!(User::factory() {}).await.unwrap();

    for query in ["range=24h", "range=1h&filter[path]=/.git"] {
        app.post("/event-views")
            .json(json!({ "name": "Git", "query_string": query }))
            .acting_as(&user)
            .await
            .assert_redirect();
    }
    let view = EventView::query().sole().await.unwrap();
    assert_eq!(view.query_string, "range=1h&filter[path]=/.git");

    let uri = format!("/event-views/{}", view.id);
    app.delete(uri.clone()).acting_as(&stranger).await.assert_status(404);
    app.delete(uri).acting_as(&user).await.assert_redirect();
    assert_eq!(EventView::query().count().await.unwrap(), 0);
}
