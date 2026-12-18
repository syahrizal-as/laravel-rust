use app::actions::seed_rbac;
use app::models::{AuditLog, Endpoint, MaintenanceWindow, Server, User};
use app::probes::ssh::resolve_ssh_target;
use laravel::model::create;
use laravel::testing::prelude::*;

#[laravel::test]
async fn owner_can_register_server_and_duplicates_or_raw_secrets_are_rejected(app: Application) {
    seed_rbac().await.unwrap();

    let owner = create!(User::factory() {
        email: "owner@hermes.local",
    })
    .await
    .unwrap();
    owner.assign_role("owner").await.unwrap();

    app.post("/servers")
        .acting_as(&owner)
        .json(json!({
            "label": "Sumopod Syahrizaldev",
            "hostname": "103.10.10.5",
            "provider": "sumopod",
            "environment": "production",
            "lifecycle_status": "active",
            "timezone": "Asia/Jakarta",
            "collector_type": "ssh",
            "secret_reference": "file:///run/secrets/sentinel-sumopod-key",
            "tags": ["pilot"],
        }))
        .await
        .assert_redirect();

    let server = Server::query()
        .filter(Server::label.eq("Sumopod Syahrizaldev"))
        .first()
        .await
        .unwrap()
        .expect("server should exist");

    assert!(!server.is_retired());

    // Duplicate label rejected
    app.post("/servers")
        .acting_as(&owner)
        .json(json!({
            "label": "Sumopod Syahrizaldev",
            "hostname": "103.10.10.6",
            "provider": "sumopod",
            "environment": "production",
            "lifecycle_status": "active",
            "timezone": "Asia/Jakarta",
            "collector_type": "ssh",
        }))
        .await
        .assert_invalid(&["label"]);

    // Raw private key rejected
    app.post("/servers")
        .acting_as(&owner)
        .json(json!({
            "label": "Ciputat",
            "hostname": "103.10.10.7",
            "provider": "local",
            "environment": "production",
            "lifecycle_status": "active",
            "timezone": "Asia/Jakarta",
            "collector_type": "ssh",
            "secret_reference": "-----BEGIN OPENSSH PRIVATE KEY-----\nabc",
        }))
        .await
        .assert_invalid(&["secret_reference"]);

    let audit = AuditLog::query()
        .filter(AuditLog::action.eq("server.created"))
        .first()
        .await
        .unwrap();
    assert!(audit.is_some());
}

#[laravel::test]
async fn viewer_and_operator_cannot_manage_servers_or_endpoints(app: Application) {
    seed_rbac().await.unwrap();

    let server = create!(Server::factory() {
        label: "Ciputat",
    })
    .await
    .unwrap();

    let viewer = create!(User::factory() {
        email: "viewer@hermes.local",
    })
    .await
    .unwrap();
    viewer.assign_role("viewer").await.unwrap();

    app.get("/servers")
        .acting_as(&viewer)
        .await
        .assert_ok()
        .assert_inertia()
        .component("Servers/Index");

    app.get(format!("/servers/{}", server.id))
        .acting_as(&viewer)
        .await
        .assert_ok()
        .assert_inertia()
        .component("Servers/Show");

    app.post("/servers")
        .acting_as(&viewer)
        .json(json!({
            "label": "Unauthorized",
            "hostname": "10.0.0.2",
            "provider": "sumopod",
            "environment": "production",
            "lifecycle_status": "active",
            "timezone": "Asia/Jakarta",
            "collector_type": "ssh",
        }))
        .await
        .assert_forbidden();

    let operator = create!(User::factory() {
        email: "operator@hermes.local",
    })
    .await
    .unwrap();
    operator.assign_role("operator").await.unwrap();

    app.post(format!("/servers/{}/endpoints", server.id))
        .acting_as(&operator)
        .json(json!({
            "endpoint_type": "https",
            "host": "ciputat.example.com",
            "port": 443,
            "path": "/",
        }))
        .await
        .assert_forbidden();
}

#[laravel::test]
async fn operator_can_schedule_maintenance_window_while_viewer_is_denied(app: Application) {
    seed_rbac().await.unwrap();

    let server = create!(Server::factory() {
        label: "Sumopod Asabisa",
    })
    .await
    .unwrap();

    let viewer = create!(User::factory() {
        email: "viewer@hermes.local",
    })
    .await
    .unwrap();
    viewer.assign_role("viewer").await.unwrap();

    app.post(format!("/servers/{}/maintenance", server.id))
        .acting_as(&viewer)
        .json(json!({
            "reason": "Kernel upgrade",
            "starts_at": "2026-12-02T01:00:00Z",
            "ends_at": "2026-12-02T02:00:00Z",
        }))
        .await
        .assert_forbidden();

    let operator = create!(User::factory() {
        email: "operator@hermes.local",
    })
    .await
    .unwrap();
    operator.assign_role("operator").await.unwrap();

    app.post(format!("/servers/{}/maintenance", server.id))
        .acting_as(&operator)
        .json(json!({
            "reason": "Kernel upgrade",
            "starts_at": "2026-12-02T01:00:00Z",
            "ends_at": "2026-12-02T02:00:00Z",
        }))
        .await
        .assert_redirect();

    let window = MaintenanceWindow::query()
        .filter(MaintenanceWindow::server_id.eq(server.id))
        .first()
        .await
        .unwrap();
    assert!(window.is_some());
}

#[laravel::test]
async fn owner_can_add_endpoint_and_retire_server(app: Application) {
    seed_rbac().await.unwrap();

    let owner = create!(User::factory() {
        email: "owner@hermes.local",
    })
    .await
    .unwrap();
    owner.assign_role("owner").await.unwrap();

    let server = create!(Server::factory() {
        label: "Old Jump Host",
    })
    .await
    .unwrap();

    app.post(format!("/servers/{}/endpoints", server.id))
        .acting_as(&owner)
        .json(json!({
            "endpoint_type": "https",
            "host": "old.example.com",
            "port": 443,
            "path": "/up",
        }))
        .await
        .assert_redirect();

    let endpoint = Endpoint::query()
        .filter(Endpoint::server_id.eq(server.id))
        .first()
        .await
        .unwrap();
    assert!(endpoint.is_some());

    app.patch(format!("/servers/{}", server.id))
        .acting_as(&owner)
        .json(json!({
            "hostname": server.hostname,
            "provider": server.provider,
            "environment": server.environment,
            "lifecycle_status": "retired",
            "timezone": server.timezone,
            "collector_type": server.collector_type,
        }))
        .await
        .assert_redirect();

    let reloaded = Server::find(server.id).await.unwrap().unwrap();
    assert!(reloaded.is_retired());
}

#[laravel::test]
async fn owner_can_trigger_manual_probe_from_server_detail(app: Application) {
    seed_rbac().await.unwrap();

    let owner = create!(User::factory() {
        email: "owner@hermes.local",
    })
    .await
    .unwrap();
    owner.assign_role("owner").await.unwrap();

    let server = create!(Server::factory() {
        label: "Probe Target",
        hostname: "127.0.0.1",
        collector_type: "ssh",
    })
    .await
    .unwrap();

    app.post(format!("/servers/{}/probe", server.id))
        .acting_as(&owner)
        .await
        .assert_redirect();

    let audit = AuditLog::query()
        .filter(AuditLog::action.eq("server.probe_triggered"))
        .first()
        .await
        .unwrap();
    assert!(audit.is_some());
}

#[laravel::test]
async fn owner_can_update_server_label_and_provider(app: Application) {
    seed_rbac().await.unwrap();

    let owner = create!(User::factory() {
        email: "owner@hermes.local",
    })
    .await
    .unwrap();
    owner.assign_role("owner").await.unwrap();

    let server = create!(Server::factory() {
        label: "Initial Name",
        provider: "sumopod",
    })
    .await
    .unwrap();

    let other = create!(Server::factory() {
        label: "Existing Name",
        provider: "aws",
    })
    .await
    .unwrap();

    // Duplicate label rejected
    app.patch(format!("/servers/{}", server.id))
        .acting_as(&owner)
        .json(json!({
            "label": other.label,
            "hostname": server.hostname,
            "provider": "digitalocean",
            "environment": server.environment,
            "lifecycle_status": server.lifecycle_status,
            "timezone": server.timezone,
            "collector_type": server.collector_type,
        }))
        .await
        .assert_invalid(&["label"]);

    // Valid label & provider update
    app.patch(format!("/servers/{}", server.id))
        .acting_as(&owner)
        .json(json!({
            "label": "Renamed Prod Server",
            "hostname": server.hostname,
            "provider": "digitalocean",
            "environment": server.environment,
            "lifecycle_status": server.lifecycle_status,
            "timezone": server.timezone,
            "collector_type": server.collector_type,
        }))
        .await
        .assert_redirect();

    let reloaded = Server::find(server.id).await.unwrap().unwrap();
    assert_eq!(reloaded.label, "Renamed Prod Server");
    assert_eq!(reloaded.provider, "digitalocean");
}

#[laravel::test]
async fn ssh_server_requires_secret_and_stores_custom_port_and_user(app: Application) {
    seed_rbac().await.unwrap();

    let owner = create!(User::factory() {
        email: "owner@hermes.local",
    })
    .await
    .unwrap();
    owner.assign_role("owner").await.unwrap();

    let payload = |extra: serde_json::Value| {
        let mut base = json!({
            "label": "Custom Port Host",
            "hostname": "103.10.10.9",
            "provider": "sumopod",
            "environment": "production",
            "lifecycle_status": "active",
            "timezone": "Asia/Jakarta",
            "collector_type": "ssh",
        });
        base.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
        base
    };

    app.post("/servers")
        .acting_as(&owner)
        .json(payload(json!({})))
        .await
        .assert_invalid(&["secret_reference"]);

    app.post("/servers")
        .acting_as(&owner)
        .json(payload(json!({
            "secret_reference": "file:///run/secrets/sentinel-key",
            "ssh_user": "-oProxyCommand=evil",
        })))
        .await
        .assert_invalid(&["ssh_user"]);

    app.post("/servers")
        .acting_as(&owner)
        .json(payload(json!({
            "secret_reference": "file:///run/secrets/sentinel-key",
            "ssh_port": 3456,
            "ssh_user": "deploy",
        })))
        .await
        .assert_redirect();

    let server = Server::query()
        .filter(Server::label.eq("Custom Port Host"))
        .first()
        .await
        .unwrap()
        .expect("server should exist");

    assert_eq!(resolve_ssh_target(&server).await, (3456, "deploy".to_owned()));
}

#[laravel::test]
async fn http_only_server_does_not_need_secret(app: Application) {
    seed_rbac().await.unwrap();

    let owner = create!(User::factory() {
        email: "owner@hermes.local",
    })
    .await
    .unwrap();
    owner.assign_role("owner").await.unwrap();

    app.post("/servers")
        .acting_as(&owner)
        .json(json!({
            "label": "Web Only",
            "hostname": "web.example.com",
            "provider": "sumopod",
            "environment": "production",
            "lifecycle_status": "active",
            "timezone": "Asia/Jakarta",
            "collector_type": "http_only",
        }))
        .await
        .assert_redirect();

    assert!(
        Server::query()
            .filter(Server::label.eq("Web Only"))
            .first()
            .await
            .unwrap()
            .is_some()
    );
}

#[laravel::test]
async fn owner_can_delete_server_only_with_matching_label(app: Application) {
    seed_rbac().await.unwrap();

    let owner = create!(User::factory() {
        email: "owner@hermes.local",
    })
    .await
    .unwrap();
    owner.assign_role("owner").await.unwrap();

    let operator = create!(User::factory() {
        email: "operator@hermes.local",
    })
    .await
    .unwrap();
    operator.assign_role("operator").await.unwrap();

    let server = create!(Server::factory() {
        label: "Decommissioned",
    })
    .await
    .unwrap();

    create!(Endpoint {
        server_id: server.id,
        endpoint_type: "https",
        host: "old.example.com",
        port: 443,
        path: "/",
    })
    .await
    .unwrap();

    app.delete(format!("/servers/{}", server.id))
        .acting_as(&operator)
        .json(json!({ "confirm_label": "Decommissioned" }))
        .await
        .assert_forbidden();

    app.delete(format!("/servers/{}", server.id))
        .acting_as(&owner)
        .json(json!({ "confirm_label": "Wrong" }))
        .await
        .assert_invalid(&["confirm_label"]);

    assert!(Server::find(server.id).await.unwrap().is_some());

    app.delete(format!("/servers/{}", server.id))
        .acting_as(&owner)
        .json(json!({ "confirm_label": "Decommissioned" }))
        .await
        .assert_redirect();

    assert!(Server::find(server.id).await.unwrap().is_none());
    assert!(
        Endpoint::query()
            .filter(Endpoint::server_id.eq(server.id))
            .first()
            .await
            .unwrap()
            .is_none()
    );
    assert!(
        AuditLog::query()
            .filter(AuditLog::action.eq("server.deleted"))
            .first()
            .await
            .unwrap()
            .is_some()
    );
}
