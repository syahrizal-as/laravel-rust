use std::time::{Duration, Instant};

use laravel::http::client::{self, Backoff};
use laravel::prelude::*;
use serde_json::json;

use crate::probes::ProbeOutcome;
use crate::sanitization::sanitize_evidence_json;

pub async fn run(host: &str, port: u16, timeout_seconds: u64) -> ProbeOutcome {
    let started = Instant::now();
    let timeout = Duration::from_secs(timeout_seconds.max(1));
    let url = format!("https://{host}:{port}/");

    let result = client::head(&url)
        .timeout(timeout)
        .retry(2, Backoff::exponential(200.milliseconds()))
        .await;

    let duration_ms = started.elapsed().as_millis().min(i32::MAX as u128) as i32;

    match result {
        Ok(response) => ProbeOutcome {
            status: "success".to_owned(),
            reason_code: None,
            duration_ms,
            metrics: json!({
                "tls_valid": true,
                "http_status": response.status().as_u16(),
                "latency_ms": duration_ms,
            }),
            evidence: sanitize_evidence_json(json!({
                "host": host,
                "port": port,
                "tls_verified": true,
            })),
        },
        Err(err) => {
            let msg = err.to_string();
            let is_cert_error = msg.to_lowercase().contains("certificate")
                || msg.to_lowercase().contains("tls")
                || msg.to_lowercase().contains("ssl");

            ProbeOutcome {
                status: if is_cert_error {
                    "critical".to_owned()
                } else {
                    "unreachable".to_owned()
                },
                reason_code: Some(if is_cert_error {
                    "TLS_CERTIFICATE_INVALID".to_owned()
                } else {
                    "TLS_CONNECTION_FAILED".to_owned()
                }),
                duration_ms,
                metrics: json!({
                    "tls_valid": false,
                    "latency_ms": duration_ms,
                }),
                evidence: sanitize_evidence_json(json!({
                    "host": host,
                    "port": port,
                    "error": msg,
                })),
            }
        }
    }
}
