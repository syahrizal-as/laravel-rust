use chrono::{DateTime, Utc};
use serde_json::{Value, json};

use crate::probes::ProbeOutcome;
use crate::sanitization::sanitize_evidence_json;

use super::xml::{S3ErrorResponse, S3ListResult};

const SLOW_THRESHOLD_MS: i32 = 3000;

fn truncate_str(s: &str, max: usize) -> String {
    if s.chars().count() <= max {
        s.to_owned()
    } else {
        s.chars().take(max).collect()
    }
}

pub fn config_invalid_outcome(message: &str) -> ProbeOutcome {
    ProbeOutcome {
        status: "collector_error".to_owned(),
        reason_code: Some("S3_CONFIG_INVALID".to_owned()),
        duration_ms: 0,
        metrics: json!({}),
        evidence: sanitize_evidence_json(json!({
            "error": truncate_str(message, 512),
        })),
    }
}

pub fn transport_error_outcome(
    endpoint: &str,
    bucket: &str,
    prefix: &str,
    duration_ms: i32,
    is_timeout: bool,
    err_msg: &str,
) -> ProbeOutcome {
    let lower = err_msg.to_lowercase();
    let is_tls = !is_timeout
        && (lower.contains("tls") || lower.contains("ssl") || lower.contains("certificate") || lower.contains("x509"));

    let (status, reason_code) = if is_tls {
        ("critical", "S3_TLS_ERROR")
    } else if is_timeout {
        ("unreachable", "S3_TIMEOUT")
    } else {
        ("unreachable", "S3_CONNECTION_ERROR")
    };

    ProbeOutcome {
        status: status.to_owned(),
        reason_code: Some(reason_code.to_owned()),
        duration_ms,
        metrics: json!({
            "endpoint": endpoint,
            "bucket": bucket,
            "prefix": prefix,
            "latency_ms": duration_ms,
            "bucket_reachable": false,
        }),
        evidence: sanitize_evidence_json(json!({
            "endpoint": endpoint,
            "bucket": bucket,
            "prefix": prefix,
            "message": truncate_str(err_msg, 512),
        })),
    }
}

#[allow(clippy::too_many_arguments)]
pub fn head_failure_outcome(
    endpoint: &str,
    bucket: &str,
    prefix: &str,
    http_status: u16,
    duration_ms: i32,
    bucket_region: Option<&str>,
    header_request_id: Option<&str>,
    s3_err: &S3ErrorResponse,
) -> ProbeOutcome {
    let code = s3_err.code.as_deref().unwrap_or("");
    let request_id = s3_err.request_id.as_deref().or(header_request_id).map(str::to_owned);

    let (status, reason_code) = if (http_status == 301 || http_status == 400) && bucket_region.is_some() {
        ("warning", "S3_WRONG_REGION")
    } else if http_status == 401 || http_status == 403 {
        if matches!(
            code,
            "InvalidAccessKeyId" | "SignatureDoesNotMatch" | "ExpiredToken" | "InvalidToken"
        ) {
            ("critical", "S3_AUTH_FAILED")
        } else if code == "AccessDenied" {
            ("critical", "S3_ACCESS_DENIED")
        } else {
            ("critical", "S3_AUTH_FAILED")
        }
    } else if http_status == 404 || code == "NoSuchBucket" {
        ("critical", "S3_BUCKET_NOT_FOUND")
    } else if http_status == 429 {
        ("warning", "S3_RATE_LIMITED")
    } else if http_status >= 500 {
        ("critical", "S3_ENDPOINT_5XX")
    } else {
        ("critical", "S3_ACCESS_DENIED")
    };

    let mut metrics = json!({
        "endpoint": endpoint,
        "bucket": bucket,
        "prefix": prefix,
        "http_status": http_status,
        "latency_ms": duration_ms,
        "bucket_reachable": false,
    });
    if let Some(code_val) = s3_err.code.as_deref() {
        metrics["s3_code"] = json!(code_val);
    }
    if let Some(req_id) = request_id.as_deref() {
        metrics["request_id"] = json!(req_id);
    }
    if let Some(br) = bucket_region {
        metrics["bucket_region"] = json!(br);
    }

    let mut evidence = json!({
        "endpoint": endpoint,
        "bucket": bucket,
        "method": "HEAD",
        "http_status": http_status,
    });
    if let Some(code_val) = s3_err.code.as_deref() {
        evidence["s3_code"] = json!(code_val);
    }
    if let Some(req_id) = request_id.as_deref() {
        evidence["request_id"] = json!(req_id);
    }
    if let Some(msg) = s3_err.message.as_deref() {
        evidence["message"] = json!(truncate_str(msg, 512));
    }
    if let Some(br) = bucket_region {
        evidence["bucket_region"] = json!(br);
    }

    ProbeOutcome {
        status: status.to_owned(),
        reason_code: Some(reason_code.to_owned()),
        duration_ms,
        metrics,
        evidence: sanitize_evidence_json(evidence),
    }
}

#[allow(clippy::too_many_arguments)]
pub fn evaluate_list_response(
    endpoint: &str,
    bucket: &str,
    region: &str,
    addressing_style: &str,
    port: u16,
    prefix: &str,
    head_status: u16,
    list_status: u16,
    list_body: &str,
    duration_ms: i32,
    max_object_age_seconds: i64,
    min_object_count: usize,
    request_id: Option<&str>,
    bucket_region: Option<&str>,
    now: DateTime<Utc>,
) -> ProbeOutcome {
    let mut base_metrics = json!({
        "endpoint": endpoint,
        "bucket": bucket,
        "region": region,
        "addressing_style": addressing_style,
        "port": port,
        "prefix": prefix,
        "http_status": head_status,
        "list_status": list_status,
        "latency_ms": duration_ms,
        "bucket_reachable": true,
    });
    if let Some(rid) = request_id {
        base_metrics["request_id"] = json!(rid);
    }
    if let Some(br) = bucket_region {
        base_metrics["bucket_region"] = json!(br);
    }

    if list_status == 403 {
        base_metrics["freshness_verified"] = json!(false);
        return ProbeOutcome {
            status: "warning".to_owned(),
            reason_code: Some("S3_LIST_DENIED".to_owned()),
            duration_ms,
            metrics: base_metrics,
            evidence: sanitize_evidence_json(json!({
                "endpoint": endpoint,
                "bucket": bucket,
                "method": "GET",
                "http_status": list_status,
                "message": "HeadBucket succeeded, but s3:ListBucket was denied (403).",
            })),
        };
    }

    if list_status == 404 {
        base_metrics["freshness_verified"] = json!(false);
        return ProbeOutcome {
            status: "critical".to_owned(),
            reason_code: Some("S3_BUCKET_NOT_FOUND".to_owned()),
            duration_ms,
            metrics: base_metrics,
            evidence: sanitize_evidence_json(json!({
                "endpoint": endpoint,
                "bucket": bucket,
                "method": "GET",
                "http_status": list_status,
                "message": "Bucket returned 404 during ListObjectsV2.",
            })),
        };
    }

    if list_status == 429 {
        base_metrics["freshness_verified"] = json!(false);
        return ProbeOutcome {
            status: "warning".to_owned(),
            reason_code: Some("S3_RATE_LIMITED".to_owned()),
            duration_ms,
            metrics: base_metrics,
            evidence: sanitize_evidence_json(json!({
                "endpoint": endpoint,
                "bucket": bucket,
                "method": "GET",
                "http_status": list_status,
                "message": "Rate limited (429) during ListObjectsV2.",
            })),
        };
    }

    if list_status >= 500 {
        base_metrics["freshness_verified"] = json!(false);
        return ProbeOutcome {
            status: "critical".to_owned(),
            reason_code: Some("S3_ENDPOINT_5XX".to_owned()),
            duration_ms,
            metrics: base_metrics,
            evidence: sanitize_evidence_json(json!({
                "endpoint": endpoint,
                "bucket": bucket,
                "method": "GET",
                "http_status": list_status,
                "message": "S3 endpoint returned 5xx during ListObjectsV2.",
            })),
        };
    }

    if list_status != 200 {
        base_metrics["freshness_verified"] = json!(false);
        return ProbeOutcome {
            status: "warning".to_owned(),
            reason_code: Some("S3_RESPONSE_INVALID".to_owned()),
            duration_ms,
            metrics: base_metrics,
            evidence: sanitize_evidence_json(json!({
                "endpoint": endpoint,
                "bucket": bucket,
                "method": "GET",
                "http_status": list_status,
                "message": "Unexpected HTTP status from ListObjectsV2.",
            })),
        };
    }

    let parsed: S3ListResult = match super::xml::parse_list_bucket_result(list_body) {
        Ok(res) => res,
        Err(err) => {
            base_metrics["freshness_verified"] = json!(false);
            return ProbeOutcome {
                status: "warning".to_owned(),
                reason_code: Some("S3_RESPONSE_INVALID".to_owned()),
                duration_ms,
                metrics: base_metrics,
                evidence: sanitize_evidence_json(json!({
                    "endpoint": endpoint,
                    "bucket": bucket,
                    "method": "GET",
                    "http_status": list_status,
                    "message": truncate_str(&err, 512),
                })),
            };
        }
    };

    evaluate_parsed_list(
        base_metrics,
        endpoint,
        bucket,
        prefix,
        &parsed,
        duration_ms,
        max_object_age_seconds,
        min_object_count,
        now,
    )
}

#[allow(clippy::too_many_arguments)]
pub fn evaluate_parsed_list(
    mut metrics: Value,
    endpoint: &str,
    bucket: &str,
    prefix: &str,
    parsed: &S3ListResult,
    duration_ms: i32,
    max_object_age_seconds: i64,
    min_object_count: usize,
    now: DateTime<Utc>,
) -> ProbeOutcome {
    let object_count = parsed.objects.len();
    let total_size_bytes: u64 = parsed.objects.iter().map(|o| o.size_bytes).sum();
    let latest = parsed.objects.iter().max_by_key(|o| o.last_modified);

    metrics["freshness_verified"] = json!(!parsed.is_truncated);
    metrics["object_count"] = json!(object_count);
    metrics["truncated"] = json!(parsed.is_truncated);
    metrics["total_size_bytes"] = json!(total_size_bytes);

    let mut latest_age_seconds: Option<i64> = None;
    if let Some(obj) = latest {
        let age = (now - obj.last_modified).num_seconds().max(0);
        latest_age_seconds = Some(age);
        metrics["latest_key"] = json!(truncate_str(&obj.key, 512));
        metrics["latest_last_modified"] = json!(obj.last_modified.to_rfc3339());
        metrics["latest_age_seconds"] = json!(age);
        metrics["latest_size_bytes"] = json!(obj.size_bytes);
    }

    if parsed.is_truncated {
        return ProbeOutcome {
            status: "warning".to_owned(),
            reason_code: Some("S3_FRESHNESS_UNVERIFIED".to_owned()),
            duration_ms,
            metrics,
            evidence: sanitize_evidence_json(json!({
                "endpoint": endpoint,
                "bucket": bucket,
                "prefix": prefix,
                "object_count": object_count,
                "truncated": true,
                "message": "ListObjectsV2 remained truncated after pagination limit; freshness cannot be guaranteed.",
            })),
        };
    }

    if object_count < min_object_count || (object_count == 0 && min_object_count > 0) {
        return ProbeOutcome {
            status: "critical".to_owned(),
            reason_code: Some("S3_EMPTY".to_owned()),
            duration_ms,
            metrics,
            evidence: sanitize_evidence_json(json!({
                "endpoint": endpoint,
                "bucket": bucket,
                "prefix": prefix,
                "object_count": object_count,
                "min_object_count": min_object_count,
                "message": "S3 prefix has fewer objects than min_object_count.",
            })),
        };
    }

    if let Some(age) = latest_age_seconds
        && age > max_object_age_seconds
    {
        return ProbeOutcome {
            status: "critical".to_owned(),
            reason_code: Some("S3_OBJECT_STALE".to_owned()),
            duration_ms,
            metrics,
            evidence: sanitize_evidence_json(json!({
                "endpoint": endpoint,
                "bucket": bucket,
                "prefix": prefix,
                "latest_age_seconds": age,
                "max_object_age_seconds": max_object_age_seconds,
                "message": "Latest object in S3 prefix is older than max_object_age_seconds.",
            })),
        };
    }

    if duration_ms > SLOW_THRESHOLD_MS {
        return ProbeOutcome {
            status: "warning".to_owned(),
            reason_code: Some("S3_SLOW".to_owned()),
            duration_ms,
            metrics,
            evidence: sanitize_evidence_json(json!({
                "endpoint": endpoint,
                "bucket": bucket,
                "latency_ms": duration_ms,
                "threshold_ms": SLOW_THRESHOLD_MS,
            })),
        };
    }

    ProbeOutcome {
        status: "success".to_owned(),
        reason_code: None,
        duration_ms,
        metrics,
        evidence: json!({}),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::Duration;

    fn sample_list_xml(age_secs: i64, now: DateTime<Utc>) -> String {
        let modified = (now - Duration::seconds(age_secs)).to_rfc3339();
        format!(
            r#"<ListBucketResult>
                <IsTruncated>false</IsTruncated>
                <KeyCount>1</KeyCount>
                <Contents>
                    <Key>ciputat/db/ekauto-latest.sql.gz</Key>
                    <LastModified>{modified}</LastModified>
                    <Size>1024</Size>
                </Contents>
            </ListBucketResult>"#
        )
    }

    #[test]
    fn head_error_mapping() {
        let auth = head_failure_outcome(
            "https://is3.cloudhost.id",
            "serverekauto",
            "ciputat/db/",
            403,
            90,
            None,
            None,
            &S3ErrorResponse {
                code: Some("InvalidAccessKeyId".to_owned()),
                message: Some("bad key".to_owned()),
                request_id: Some("REQ1".to_owned()),
            },
        );
        assert_eq!(auth.status, "critical");
        assert_eq!(auth.reason_code.as_deref(), Some("S3_AUTH_FAILED"));
        assert_eq!(auth.metrics["prefix"], "ciputat/db/");

        let denied = head_failure_outcome(
            "https://is3.cloudhost.id",
            "serverekauto",
            "ciputat/db/",
            403,
            90,
            None,
            None,
            &S3ErrorResponse {
                code: Some("AccessDenied".to_owned()),
                message: None,
                request_id: None,
            },
        );
        assert_eq!(denied.reason_code.as_deref(), Some("S3_ACCESS_DENIED"));

        let missing = head_failure_outcome(
            "https://is3.cloudhost.id",
            "serverekauto",
            "ciputat/db/",
            404,
            90,
            None,
            None,
            &S3ErrorResponse {
                code: Some("NoSuchBucket".to_owned()),
                message: None,
                request_id: None,
            },
        );
        assert_eq!(missing.reason_code.as_deref(), Some("S3_BUCKET_NOT_FOUND"));

        let rate = head_failure_outcome(
            "https://is3.cloudhost.id",
            "serverekauto",
            "ciputat/db/",
            429,
            90,
            None,
            None,
            &S3ErrorResponse {
                code: None,
                message: None,
                request_id: None,
            },
        );
        assert_eq!(rate.status, "warning");
        assert_eq!(rate.reason_code.as_deref(), Some("S3_RATE_LIMITED"));

        let srv = head_failure_outcome(
            "https://is3.cloudhost.id",
            "serverekauto",
            "ciputat/db/",
            500,
            90,
            None,
            None,
            &S3ErrorResponse {
                code: None,
                message: None,
                request_id: None,
            },
        );
        assert_eq!(srv.status, "critical");
        assert_eq!(srv.reason_code.as_deref(), Some("S3_ENDPOINT_5XX"));
    }

    #[test]
    fn truncated_list_does_not_false_stale() {
        let now = Utc::now();
        let old_modified = (now - Duration::seconds(200_000)).to_rfc3339();
        let truncated_xml = format!(
            r#"<ListBucketResult>
                <IsTruncated>true</IsTruncated>
                <KeyCount>1</KeyCount>
                <Contents>
                    <Key>ciputat/db/old.sql.gz</Key>
                    <LastModified>{old_modified}</LastModified>
                    <Size>1024</Size>
                </Contents>
            </ListBucketResult>"#
        );
        let outcome = evaluate_list_response(
            "https://is3.cloudhost.id",
            "serverekauto",
            "us-east-1",
            "path",
            443,
            "ciputat/db/",
            200,
            200,
            &truncated_xml,
            180,
            86400,
            1,
            None,
            None,
            now,
        );
        assert_eq!(outcome.status, "warning");
        assert_eq!(outcome.reason_code.as_deref(), Some("S3_FRESHNESS_UNVERIFIED"));
        assert_eq!(outcome.metrics["freshness_verified"], false);
    }

    #[test]
    fn list_evaluation_outcomes() {
        let now = Utc::now();
        let fresh_xml = sample_list_xml(3600, now);

        let ok = evaluate_list_response(
            "https://is3.cloudhost.id",
            "serverekauto",
            "us-east-1",
            "path",
            443,
            "ciputat/db/",
            200,
            200,
            &fresh_xml,
            180,
            86400,
            1,
            None,
            None,
            now,
        );
        assert_eq!(ok.status, "success");
        assert!(ok.reason_code.is_none());
        assert_eq!(ok.metrics["object_count"], 1);
        assert_eq!(ok.metrics["freshness_verified"], true);

        let list_403 = evaluate_list_response(
            "https://is3.cloudhost.id",
            "serverekauto",
            "us-east-1",
            "path",
            443,
            "ciputat/db/",
            200,
            403,
            "",
            180,
            86400,
            1,
            None,
            None,
            now,
        );
        assert_eq!(list_403.status, "warning");
        assert_eq!(list_403.reason_code.as_deref(), Some("S3_LIST_DENIED"));
        assert_eq!(list_403.metrics["freshness_verified"], false);

        let empty_xml = "<ListBucketResult><IsTruncated>false</IsTruncated></ListBucketResult>";
        let empty = evaluate_list_response(
            "https://is3.cloudhost.id",
            "serverekauto",
            "us-east-1",
            "path",
            443,
            "ciputat/db/",
            200,
            200,
            empty_xml,
            180,
            86400,
            1,
            None,
            None,
            now,
        );
        assert_eq!(empty.status, "critical");
        assert_eq!(empty.reason_code.as_deref(), Some("S3_EMPTY"));

        let stale_xml = sample_list_xml(100_000, now);
        let stale = evaluate_list_response(
            "https://is3.cloudhost.id",
            "serverekauto",
            "us-east-1",
            "path",
            443,
            "ciputat/db/",
            200,
            200,
            &stale_xml,
            180,
            86400,
            1,
            None,
            None,
            now,
        );
        assert_eq!(stale.status, "critical");
        assert_eq!(stale.reason_code.as_deref(), Some("S3_OBJECT_STALE"));

        let slow = evaluate_list_response(
            "https://is3.cloudhost.id",
            "serverekauto",
            "us-east-1",
            "path",
            443,
            "ciputat/db/",
            200,
            200,
            &fresh_xml,
            3500,
            86400,
            1,
            None,
            None,
            now,
        );
        assert_eq!(slow.status, "warning");
        assert_eq!(slow.reason_code.as_deref(), Some("S3_SLOW"));
    }
}
