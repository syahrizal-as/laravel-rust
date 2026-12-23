use app::actions::{dispatch_monitoring_run, refresh_server_ports, seed_rbac};
use app::models::{Endpoint, Server, ServerPort, User};
use laravel::model::create;
use laravel::testing::prelude::*;
use tokio::net::TcpListener;

async fn status_of(server: &Server, port: u16) -> Option<String> {
    ServerPort::query()
        .filter(ServerPort::server_id.eq(server.id) & ServerPort::port.eq(i32::from(port)))
        .first()
        .await
        .unwrap()
        .map(|row| row.status)
}

async fn local_server_with_endpoint(label: &str, port: u16) -> Server {
    let server = create!(Server::factory() {
        label: label,
        hostname: "127.0.0.1",
    })
    .await
    .unwrap();
    create!(Endpoint {
        server_id: server.id,
        endpoint_type: "tcp",
        host: "127.0.0.1",
        port: i32::from(port),
        path: None,
        enabled: true,
    })
    .await
    .unwrap();
    server
}

#[laravel::test]
async fn port_status_follows_the_server_and_is_shown_on_the_detail_page(app: Application) {
    seed_rbac().await.unwrap();
    let viewer = create!(User::factory() {}).await.unwrap();
    viewer.assign_role("viewer").await.unwrap();

    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let server = local_server_with_endpoint("Port Box", port).await;

    dispatch_monitoring_run("manual", Some(server.id), laravel::now().into())
        .await
        .unwrap();
    assert_eq!(status_of(&server, port).await.as_deref(), Some("open"));

    app.get(format!("/servers/{}", server.id))
        .acting_as(&viewer)
        .await
        .assert_ok()
        .assert_inertia()
        .component("Servers/Show")
        .has("serverPorts");

    drop(listener);
    refresh_server_ports(&server).await.unwrap();
    assert_eq!(status_of(&server, port).await.as_deref(), Some("closed"));
}

#[laravel::test]
async fn ports_no_longer_checked_are_removed(_app: Application) {
    let server = local_server_with_endpoint("Stale Box", 45_678).await;
    refresh_server_ports(&server).await.unwrap();
    assert!(status_of(&server, 45_678).await.is_some());

    Endpoint::query()
        .filter(Endpoint::server_id.eq(server.id))
        .delete()
        .await
        .unwrap();
    refresh_server_ports(&server).await.unwrap();

    assert!(status_of(&server, 45_678).await.is_none());
    assert!(status_of(&server, 443).await.is_some());
}

#[laravel::test]
async fn s3_and_retired_servers_are_not_scanned(_app: Application) {
    let s3 = create!(Server::factory() {
        label: "Bucket",
        hostname: "127.0.0.1",
        collector_type: "s3",
    })
    .await
    .unwrap();
    let retired = create!(Server::factory().retired() {
        label: "Old Box",
        hostname: "127.0.0.1",
    })
    .await
    .unwrap();

    dispatch_monitoring_run("scheduler", None, laravel::now().into())
        .await
        .unwrap();

    assert!(status_of(&s3, 22).await.is_none());
    assert!(status_of(&retired, 22).await.is_none());
}
