use serde_json::Value;

use crate::models::sanitize_json_value;

pub const DEFAULT_MAX_EVIDENCE_BYTES: usize = 4096;
pub const DEFAULT_MAX_EVIDENCE_LINES: usize = 50;

pub fn sanitize_probe_text(input: &str, max_bytes: usize, max_lines: usize) -> String {
    let mut lines = Vec::new();
    let mut in_private_key = false;

    for raw_line in input.lines().take(max_lines) {
        if raw_line.contains("-----BEGIN") && raw_line.contains("PRIVATE KEY") {
            in_private_key = true;
            lines.push("[REDACTED_PRIVATE_KEY]".to_owned());
            continue;
        }
        if in_private_key {
            if raw_line.contains("-----END") {
                in_private_key = false;
            }
            continue;
        }

        lines.push(redact_inline_secrets(raw_line));
    }

    let joined = lines.join("\n");
    if joined.len() <= max_bytes {
        return joined;
    }

    let mut end = max_bytes;
    while !joined.is_char_boundary(end) && end > 0 {
        end -= 1;
    }
    format!("{}...[truncated]", &joined[..end])
}

pub fn sanitize_evidence_json(value: Value) -> Value {
    sanitize_strings(sanitize_json_value(value))
}

fn sanitize_strings(value: Value) -> Value {
    match value {
        Value::String(s) => Value::String(sanitize_probe_text(
            &s,
            DEFAULT_MAX_EVIDENCE_BYTES,
            DEFAULT_MAX_EVIDENCE_LINES,
        )),
        Value::Object(map) => Value::Object(map.into_iter().map(|(k, v)| (k, sanitize_strings(v))).collect()),
        Value::Array(items) => Value::Array(items.into_iter().map(sanitize_strings).collect()),
        other => other,
    }
}

fn redact_inline_secrets(line: &str) -> String {
    let mut out = line.to_owned();

    for prefix in ["Bearer ", "bearer "] {
        if let Some(idx) = out.find(prefix) {
            let start = idx + prefix.len();
            let rest = &out[start..];
            let token_len = rest.find(char::is_whitespace).unwrap_or(rest.len());
            out.replace_range(start..start + token_len, "[REDACTED]");
        }
    }

    for key in ["password=", "token=", "secret=", "api_key=", "APP_KEY="] {
        if let Some(idx) = out.to_lowercase().find(&key.to_lowercase()) {
            let start = idx + key.len();
            let rest = &out[start..];
            let val_len = rest.find(char::is_whitespace).unwrap_or(rest.len());
            out.replace_range(start..start + val_len, "[REDACTED]");
        }
    }

    out
}
