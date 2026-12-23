use laravel::db;

use crate::models::{Endpoint, ProbeResult, Server, ServerPort};
use crate::probes::ports::{ports_to_check, scan};
use crate::probes::ssh::resolve_ssh_target;

pub async fn refresh_server_ports(server: &Server) -> laravel::Result<()> {
    let (ssh_port, _) = resolve_ssh_target(server).await;
    let endpoints = Endpoint::query()
        .filter(Endpoint::server_id.eq(server.id) & Endpoint::enabled.eq(true))
        .get()
        .await?;
    let listeners = ProbeResult::query()
        .filter(ProbeResult::server_id.eq(server.id) & ProbeResult::status.eq("success"))
        .order_by(ProbeResult::observed_at.desc())
        .limit(24)
        .get()
        .await?
        .into_iter()
        .find_map(|probe| probe.metrics.get("listeners").cloned())
        .unwrap_or_default();

    let configured = endpoints
        .iter()
        .filter_map(|endpoint| u16::try_from(endpoint.port).ok())
        .chain([ssh_port]);
    let results = scan(&server.hostname, ports_to_check(configured, &listeners)).await;

    let server_id = server.id;
    let checked_at: laravel::time::Timestamp = laravel::now().into();
    for (port, status) in results {
        let port = i32::from(port);
        let status = status.as_str();
        db::query!(
            "INSERT INTO server_ports (server_id, port, status, checked_at)
             VALUES ({server_id}, {port}, {status}, {checked_at})
             ON CONFLICT (server_id, port) DO UPDATE SET
                status = EXCLUDED.status,
                checked_at = EXCLUDED.checked_at"
        )
        .insert()
        .await?;
    }

    ServerPort::query()
        .filter(ServerPort::server_id.eq(server.id) & ServerPort::checked_at.lt(checked_at))
        .delete()
        .await?;

    Ok(())
}
