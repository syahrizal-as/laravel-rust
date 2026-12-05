use std::time::{Duration, Instant};

use laravel::http::client::{self, Backoff};
use laravel::prelude::*;
use serde_json::json;

use crate::probes::ProbeOutcome;
use crate::sanitization::sanitize_evidence_json;

pub async fn run(url: &str, timeout_seconds: u64) -> ProbeOutcome {
    let started = Instant::now();
    let timeout = Duration::from_secs(timeout_seconds.max(1));

    let result = client::get(url)
        .timeout(timeout)
        .retry(3, Backoff::exponential(200.milliseconds()))
        .await;

    let duration_ms = started.elapsed().as_millis().min(i32::MAX as u128) as i32;

    match result {
        Ok(response) => classify_http_response(url, response.status().as_u16(), duration_ms),
        Err(err) => {
            if let Some(response) = err.response() {
                return classify_http_response(url, response.status().as_u16(), duration_ms);
            }

            ProbeOutcome {
                status: "unreachable".to_owned(),
                reason_code: Some(if err.is_timeout() {
                    "HTTP_TIMEOUT".to_owned()
                } else {
                    "HTTP_CONNECTION_ERROR".to_owned()
                }),
                duration_ms,
                metrics: json!({
                    "latency_ms": duration_ms,
                }),
                evidence: sanitize_evidence_json(json!({
                    "url": url,
                    "error": err.to_string(),
                })),
            }
        }
    }
}

fn classify_http_response(url: &str, status_code: u16, duration_ms: i32) -> ProbeOutcome {
    let (status, reason_code) = if status_code >= 500 {
        ("critical", Some("HTTP_5XX"))
    } else if status_code >= 400 {
        ("warning", Some("HTTP_4XX"))
    } else {
        ("success", None)
    };

    ProbeOutcome {
        status: status.to_owned(),
        reason_code: reason_code.map(str::to_owned),
        duration_ms,
        metrics: json!({
            "http_status": status_code,
            "latency_ms": duration_ms,
        }),
        evidence: sanitize_evidence_json(json!({
            "url": url,
            "http_status": status_code,
        })),
    }
}
