use app::actions::seed_rbac;
use app::models::{Server, User};
use laravel::model::create;
use laravel::testing::prelude::*;

#[laravel::test]
async fn non_owner_receives_403_on_whitelist_delete_endpoints(app: Application) {
    seed_rbac().await.unwrap();

    let operator = create!(User::factory() {
        email: "operator@hermes.local",
    })
    .await
    .unwrap();
    operator.assign_role("operator").await.unwrap();

    let server = create!(Server::factory() {
        label: "Ciputat",
        lifecycle_status: "active",
    })
    .await
    .unwrap();

    app.post("/access/whitelist/delete")
        .acting_as(&operator)
        .json(json!({
            "server_id": server.id,
            "rule_number": 42,
            "port": 3306,
            "ip": "203.0.113.7",
        }))
        .await
        .assert_status(403);

    app.post("/access/whitelist/delete-all")
        .acting_as(&operator)
        .json(json!({
            "server_id": server.id,
            "port": 3306,
            "confirm": "HAPUS SEMUA 3306",
        }))
        .await
        .assert_status(403);
}

#[laravel::test]
async fn owner_whitelist_delete_rejects_port_22_and_bad_confirm_with_400(app: Application) {
    seed_rbac().await.unwrap();

    let owner = create!(User::factory() {
        email: "owner@hermes.local",
    })
    .await
    .unwrap();
    owner.assign_role("owner").await.unwrap();

    let server = create!(Server::factory() {
        label: "Ciputat",
        lifecycle_status: "active",
    })
    .await
    .unwrap();

    app.post("/access/whitelist/delete")
        .acting_as(&owner)
        .json(json!({
            "server_id": server.id,
            "rule_number": 1,
            "port": 22,
            "ip": "203.0.113.7",
        }))
        .await
        .assert_status(400);

    app.post("/access/whitelist/delete-all")
        .acting_as(&owner)
        .json(json!({
            "server_id": server.id,
            "port": 22,
            "confirm": "HAPUS SEMUA 22",
        }))
        .await
        .assert_status(400);

    app.post("/access/whitelist/delete-all")
        .acting_as(&owner)
        .json(json!({
            "server_id": server.id,
            "port": 3306,
            "confirm": "WRONG CONFIRM",
        }))
        .await
        .assert_status(400);
}
