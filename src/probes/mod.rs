pub mod cloudflare;
pub mod http;
pub mod ports;
pub mod s3;
pub mod security_scanner;
pub mod ssh;
pub mod tcp;
pub mod tls;

use serde_json::Value;

#[derive(Debug, Clone)]
pub struct ProbeOutcome {
    pub status: String,
    pub reason_code: Option<String>,
    pub duration_ms: i32,
    pub metrics: Value,
    pub evidence: Value,
}
