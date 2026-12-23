use laravel::model::{create, update};
use laravel::time::Timestamp;

use crate::jobs::{RunProbeJob, ScanServerPortsJob};
use crate::models::{CheckDefinition, MonitoringRun, Server, ServerCheck};
use crate::rules::seed_rule_policies;

const DEFAULT_CHECKS: &[(&str, &str, i32, i32)] = &[
    ("http_status", "http", 300, 10),
    ("tls_validity", "tls", 300, 10),
    ("tcp_reachability", "tcp", 300, 10),
    ("ssh_host_snapshot", "ssh", 300, 15),
    ("s3_bucket", "s3", 300, 15),
];

pub async fn seed_check_definitions() -> laravel::Result<()> {
    for (code, probe_type, interval, timeout) in DEFAULT_CHECKS {
        if CheckDefinition::query()
            .filter(CheckDefinition::code.eq(*code))
            .first()
            .await?
            .is_none()
        {
            create!(CheckDefinition {
                code: (*code).to_owned(),
                probe_type: (*probe_type).to_owned(),
                default_interval_seconds: *interval,
                default_timeout_seconds: *timeout,
                output_schema: serde_json::json!({}),
            })
            .await?;
        }
    }

    seed_rule_policies().await?;
    Ok(())
}

pub async fn dispatch_monitoring_run(
    trigger: &str,
    server_id_filter: Option<i64>,
    window_start: Timestamp,
) -> laravel::Result<MonitoringRun> {
    let mut query = Server::query().filter(Server::lifecycle_status.ne("retired"));
    if let Some(id) = server_id_filter {
        query = query.filter(Server::id.eq(id));
    }

    let servers = query.get().await?;
    let port_scan_server_ids: Vec<i64> = servers
        .iter()
        .filter(|server| server.collector_type != "s3")
        .map(|server| server.id)
        .collect();
    let mut jobs_to_dispatch = Vec::new();

    for server in servers {
        let checks = ServerCheck::query()
            .filter(ServerCheck::server_id.eq(server.id) & ServerCheck::enabled.eq(true))
            .get()
            .await?;

        for check in checks {
            jobs_to_dispatch.push((server.id, check.id));
        }
    }

    let expected_jobs = jobs_to_dispatch.len() as i32;
    let mut run = create!(MonitoringRun {
        trigger: trigger.to_owned(),
        status: if expected_jobs == 0 {
            "completed".to_owned()
        } else {
            "running".to_owned()
        },
        started_at: laravel::now(),
        finished_at: if expected_jobs == 0 { Some(laravel::now()) } else { None },
        expected_jobs,
        completed_jobs: 0,
    })
    .await?;

    for (server_id, server_check_id) in jobs_to_dispatch {
        RunProbeJob {
            monitoring_run_id: run.id,
            server_id,
            server_check_id,
            scheduled_window_start: window_start,
        }
        .dispatch()
        .await?;
    }

    for server_id in port_scan_server_ids {
        ScanServerPortsJob { server_id }.dispatch().await?;
    }

    if expected_jobs == 0 {
        update!(run {
            status: "completed",
            finished_at: Some(laravel::now()),
        })
        .await?;
    }

    Ok(run)
}
