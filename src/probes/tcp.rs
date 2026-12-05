use std::time::{Duration, Instant};

use serde_json::json;
use tokio::net::TcpStream;

use crate::probes::ProbeOutcome;
use crate::sanitization::sanitize_evidence_json;

pub async fn run(host: &str, port: u16, timeout_seconds: u64) -> ProbeOutcome {
    let started = Instant::now();
    let timeout = Duration::from_secs(timeout_seconds.max(1));
    let addr = format!("{host}:{port}");

    let mut last_error = String::new();
    for attempt in 0..3 {
        match tokio::time::timeout(timeout, TcpStream::connect(&addr)).await {
            Ok(Ok(_stream)) => {
                let duration_ms = started.elapsed().as_millis().min(i32::MAX as u128) as i32;
                return ProbeOutcome {
                    status: "success".to_owned(),
                    reason_code: None,
                    duration_ms,
                    metrics: json!({
                        "tcp_reachable": true,
                        "latency_ms": duration_ms,
                    }),
                    evidence: sanitize_evidence_json(json!({
                        "target": addr,
                        "attempt": attempt + 1,
                    })),
                };
            }
            Ok(Err(err)) => last_error = err.to_string(),
            Err(_) => last_error = "TCP connect timed out".to_owned(),
        }

        if attempt < 2 {
            let backoff_ms = 100 * (1_u64 << attempt);
            tokio::time::sleep(Duration::from_millis(backoff_ms)).await;
        }
    }

    let duration_ms = started.elapsed().as_millis().min(i32::MAX as u128) as i32;
    ProbeOutcome {
        status: "unreachable".to_owned(),
        reason_code: Some("TCP_UNREACHABLE".to_owned()),
        duration_ms,
        metrics: json!({
            "tcp_reachable": false,
            "latency_ms": duration_ms,
        }),
        evidence: sanitize_evidence_json(json!({
            "target": addr,
            "error": last_error,
        })),
    }
}
