use laravel::db;
use laravel::model::create;
use laravel::queue::{Queueable, job};
use laravel::time::Timestamp;

use crate::alerts;
use crate::models::{CheckDefinition, Endpoint, ProbeResult, Server, ServerCheck};
use crate::probes::{self, ProbeOutcome};
use crate::rules::evaluate_probe_result;

#[derive(Queueable)]
pub struct RunProbeJob {
    pub monitoring_run_id: i64,
    pub server_id: i64,
    pub server_check_id: i64,
    pub scheduled_window_start: Timestamp,
}

#[job]
impl RunProbeJob {
    pub async fn handle(self) -> laravel::Result<()> {
        let existing = ProbeResult::query()
            .filter(
                ProbeResult::server_check_id.eq(self.server_check_id)
                    & ProbeResult::scheduled_window_start.eq(self.scheduled_window_start),
            )
            .first()
            .await?;

        if existing.is_some() {
            return Ok(());
        }

        let Some(server) = Server::find(self.server_id).await? else {
            return Ok(());
        };
        if server.is_retired() {
            return Ok(());
        }

        let Some(server_check) = ServerCheck::find(self.server_check_id).await? else {
            return Ok(());
        };
        if !server_check.enabled {
            return Ok(());
        }

        let Some(definition) = CheckDefinition::find(server_check.check_definition_id).await? else {
            return Ok(());
        };

        let timeout_secs = server_check.timeout_seconds.max(1) as u64;
        let outcome = execute_probe(&server, &server_check, &definition, timeout_secs).await;

        let probe_result = create!(ProbeResult {
            monitoring_run_id: self.monitoring_run_id,
            server_id: server.id,
            server_check_id: server_check.id,
            scheduled_window_start: self.scheduled_window_start,
            status: outcome.status,
            reason_code: outcome.reason_code,
            duration_ms: outcome.duration_ms,
            metrics: outcome.metrics,
            sanitized_evidence: outcome.evidence,
            observed_at: laravel::now(),
        })
        .await?;

        let evaluations = evaluate_probe_result(
            &definition.probe_type,
            &probe_result.status,
            probe_result.reason_code.as_deref(),
            &probe_result.metrics,
        );
        alerts::process_evaluations(&server, &probe_result, &evaluations).await?;

        let run_id = self.monitoring_run_id;
        let finished_at = laravel::now();
        db::query!(
            "UPDATE monitoring_runs
             SET completed_jobs = completed_jobs + 1,
                 status = CASE
                     WHEN completed_jobs + 1 >= expected_jobs THEN 'completed'
                     ELSE status
                 END,
                 finished_at = CASE
                     WHEN completed_jobs + 1 >= expected_jobs THEN {finished_at}
                     ELSE finished_at
                 END
             WHERE id = {run_id}"
        )
        .update()
        .await?;

        Ok(())
    }
}

async fn execute_probe(
    server: &Server,
    server_check: &ServerCheck,
    definition: &CheckDefinition,
    timeout_secs: u64,
) -> ProbeOutcome {
    let endpoint = Endpoint::query()
        .filter(Endpoint::server_id.eq(server.id) & Endpoint::enabled.eq(true))
        .order_by(Endpoint::id.asc())
        .first()
        .await
        .ok()
        .flatten();

    match definition.probe_type.as_str() {
        "http" => {
            let url = server_check
                .config
                .get("url")
                .and_then(|v| v.as_str())
                .map(str::to_owned)
                .unwrap_or_else(|| {
                    if let Some(ep) = endpoint {
                        let scheme = if ep.endpoint_type == "http" { "http" } else { "https" };
                        let path = ep.path.as_deref().unwrap_or("/");
                        format!("{scheme}://{}:{}{path}", ep.host, ep.port)
                    } else {
                        format!("https://{}/", server.hostname)
                    }
                });
            probes::http::run(&url, timeout_secs).await
        }
        "tls" => {
            let (host, port) = endpoint
                .map(|ep| (ep.host, ep.port as u16))
                .unwrap_or_else(|| (server.hostname.clone(), 443));
            probes::tls::run(&host, port, timeout_secs).await
        }
        "tcp" => {
            let port = server_check
                .config
                .get("port")
                .and_then(|v| v.as_i64())
                .map(|p| p as u16)
                .or_else(|| endpoint.as_ref().map(|ep| ep.port as u16))
                .unwrap_or(22);
            let host = endpoint.map(|ep| ep.host).unwrap_or_else(|| server.hostname.clone());
            probes::tcp::run(&host, port, timeout_secs).await
        }
        "ssh" => {
            let port = server_check
                .config
                .get("ssh_port")
                .and_then(|v| v.as_i64())
                .map(|p| p as u16)
                .unwrap_or(22);
            let username = server_check
                .config
                .get("ssh_user")
                .and_then(|v| v.as_str())
                .unwrap_or("sentinel_ro");

            probes::ssh::run(
                &server.hostname,
                port,
                username,
                server.secret_reference.as_deref(),
                timeout_secs,
            )
            .await
        }
        other => ProbeOutcome {
            status: "collector_error".to_owned(),
            reason_code: Some(format!("UNSUPPORTED_PROBE_TYPE_{}", other.to_uppercase())),
            duration_ms: 0,
            metrics: serde_json::json!({}),
            evidence: serde_json::json!({ "probe_type": other }),
        },
    }
}
