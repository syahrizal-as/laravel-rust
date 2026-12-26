pub mod classify;
pub mod credentials;
pub mod sigv4;
pub mod xml;

use std::net::IpAddr;
use std::str::FromStr;
use std::time::{Duration, Instant};

use chrono::{DateTime, Utc};
use laravel::http::client::{self, reqwest::redirect::Policy};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::models::{Server, ServerCheck};
use crate::probes::ProbeOutcome;
use crate::sanitization::sanitize_evidence_json;

use self::credentials::S3Credentials;
use self::sigv4::{canonical_query, canonical_uri, sign_request};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct S3Config {
    pub region: String,
    pub bucket: String,
    pub prefix: String,
    pub addressing_style: String,
    pub port: u16,
    pub max_object_age_seconds: i64,
    pub min_object_count: usize,
    pub list_limit: usize,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct S3RequestTargets {
    pub base_endpoint: String,
    pub host_header: String,
    pub head_url: String,
    pub head_path: String,
    pub list_url: String,
    pub list_path: String,
    pub list_query_params: Vec<(&'static str, String)>,
}

pub fn validate_bucket_name(bucket: &str) -> Result<(), String> {
    if bucket.len() < 3 || bucket.len() > 63 {
        return Err("Nama bucket S3 harus 3–63 karakter.".to_owned());
    }
    if bucket.contains("..") {
        return Err("Nama bucket S3 tidak boleh mengandung '..'.".to_owned());
    }
    if IpAddr::from_str(bucket).is_ok() {
        return Err("Nama bucket S3 tidak boleh berbentuk alamat IP.".to_owned());
    }
    let bytes = bucket.as_bytes();
    let first = bytes[0];
    let last = bytes[bytes.len() - 1];
    if !(first.is_ascii_lowercase() || first.is_ascii_digit()) || !(last.is_ascii_lowercase() || last.is_ascii_digit())
    {
        return Err("Nama bucket S3 harus diawali dan diakhiri huruf kecil atau angka.".to_owned());
    }
    if !bucket
        .bytes()
        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'.' || b == b'-')
    {
        return Err("Nama bucket S3 hanya boleh berisi huruf kecil, angka, titik, dan hyphen.".to_owned());
    }
    Ok(())
}

pub fn validate_region(region: &str) -> Result<(), String> {
    if region.is_empty() || region.len() > 32 {
        return Err("Region S3 harus 1–32 karakter.".to_owned());
    }
    if !region
        .bytes()
        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
    {
        return Err("Region S3 hanya boleh berisi huruf kecil, angka, dan hyphen.".to_owned());
    }
    Ok(())
}

#[expect(clippy::result_large_err, reason = "built once per probe, so boxing gains nothing")]
pub fn parse_s3_config(raw: &Value) -> Result<S3Config, ProbeOutcome> {
    parse_s3_config_str(raw).map_err(|msg| classify::config_invalid_outcome(&msg))
}

pub fn parse_s3_config_str(raw: &Value) -> Result<S3Config, String> {
    let obj = raw
        .as_object()
        .ok_or_else(|| "s3_config harus berupa JSON object.".to_owned())?;

    let region = obj
        .get("region")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("us-east-1")
        .to_owned();
    validate_region(&region)?;

    let bucket = obj
        .get("bucket")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "Bucket S3 wajib diisi.".to_owned())?
        .to_owned();
    validate_bucket_name(&bucket)?;

    let prefix = obj
        .get("prefix")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .unwrap_or("")
        .to_owned();
    if prefix.len() > 512 {
        return Err("Prefix S3 maksimal 512 karakter.".to_owned());
    }
    if prefix.starts_with('/') {
        return Err("Prefix S3 tidak boleh diawali '/'.".to_owned());
    }

    let addressing_style = obj
        .get("addressing_style")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("path")
        .to_owned();
    if addressing_style != "path" && addressing_style != "virtual" {
        return Err("addressing_style harus 'path' atau 'virtual'.".to_owned());
    }

    let port_i64 = obj.get("port").and_then(|v| v.as_i64()).unwrap_or(443);
    if !(1..=65535).contains(&port_i64) {
        return Err("Port S3 harus antara 1 dan 65535.".to_owned());
    }
    let port = port_i64 as u16;

    let max_object_age_seconds = obj
        .get("max_object_age_seconds")
        .and_then(|v| v.as_i64())
        .unwrap_or(172_800);
    if !(300..=2_592_000).contains(&max_object_age_seconds) {
        return Err("max_object_age_seconds harus antara 300 dan 2592000.".to_owned());
    }

    let min_object_count_i64 = obj.get("min_object_count").and_then(|v| v.as_i64()).unwrap_or(1);
    if !(0..=10_000).contains(&min_object_count_i64) {
        return Err("min_object_count harus antara 0 dan 10000.".to_owned());
    }

    let list_limit_i64 = obj.get("list_limit").and_then(|v| v.as_i64()).unwrap_or(10);
    if !(1..=100).contains(&list_limit_i64) {
        return Err("list_limit harus antara 1 dan 100.".to_owned());
    }

    Ok(S3Config {
        region,
        bucket,
        prefix,
        addressing_style,
        port,
        max_object_age_seconds,
        min_object_count: min_object_count_i64 as usize,
        list_limit: list_limit_i64 as usize,
    })
}

fn is_blocked_ip(ip: IpAddr, allow_private: bool) -> Result<(), String> {
    let is_blocked_always = match ip {
        IpAddr::V4(v4) => {
            v4.is_loopback()
                || v4.is_unspecified()
                || v4.is_link_local()
                || v4.is_multicast()
                || v4.octets() == [169, 254, 169, 254]
        }
        IpAddr::V6(v6) => v6.is_loopback() || v6.is_unspecified() || v6.is_multicast(),
    };
    if is_blocked_always {
        return Err("Alamat IP loopback/link-local/metadata tidak diizinkan.".to_owned());
    }
    let is_private = match ip {
        IpAddr::V4(v4) => v4.is_private(),
        IpAddr::V6(v6) => (v6.segments()[0] & 0xfe00) == 0xfc00,
    };
    if is_private && !allow_private {
        return Err(
            "Alamat IP privat RFC1918 ditolak (aktifkan S3_ALLOW_PRIVATE_ENDPOINTS=true jika diperlukan).".to_owned(),
        );
    }
    Ok(())
}

pub fn validate_endpoint_hostname(hostname: &str, allow_private: bool) -> Result<String, String> {
    let clean = hostname.trim().to_ascii_lowercase();
    if clean.is_empty()
        || clean.len() > 253
        || clean.contains("://")
        || clean.contains('@')
        || clean.contains('%')
        || clean.contains('/')
        || clean.contains('?')
        || clean.contains('#')
        || clean.contains(':')
        || clean.contains("..")
        || clean.ends_with('.')
        || clean.starts_with('.')
        || clean.chars().any(char::is_whitespace)
    {
        return Err(
            "Hostname endpoint S3 harus berupa hostname murni tanpa scheme, userinfo, port, atau path.".to_owned(),
        );
    }

    if clean == "localhost" || clean == "metadata.google.internal" || clean.ends_with(".internal") {
        return Err("Hostname endpoint S3 tidak diizinkan (SSRF guard).".to_owned());
    }

    if let Ok(ip) = IpAddr::from_str(&clean) {
        is_blocked_ip(ip, allow_private)?;
        return Ok(clean);
    }

    // Reject non-standard numeric/hex/octal IPv4 forms such as 127.1 or 0x7f000001
    let labels: Vec<&str> = clean.split('.').collect();
    let all_numeric_or_hex = labels.iter().all(|lbl| {
        !lbl.is_empty()
            && (lbl.bytes().all(|b| b.is_ascii_digit())
                || lbl
                    .strip_prefix("0x")
                    .is_some_and(|hex| !hex.is_empty() && hex.bytes().all(|b| b.is_ascii_hexdigit())))
    });
    if all_numeric_or_hex {
        return Err("Format alamat IP non-standar tidak diizinkan (SSRF guard).".to_owned());
    }

    // Validate strict DNS hostname labels
    for lbl in &labels {
        if lbl.is_empty()
            || lbl.len() > 63
            || lbl.starts_with('-')
            || lbl.ends_with('-')
            || !lbl.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
        {
            return Err("Format hostname endpoint S3 tidak valid.".to_owned());
        }
    }

    let parsed = client::reqwest::Url::parse(&format!("https://{clean}/"))
        .map_err(|_| "Hostname endpoint S3 gagal diparse sebagai URL.".to_owned())?;
    if !parsed.username().is_empty() || parsed.password().is_some() || parsed.host_str() != Some(clean.as_str()) {
        return Err("Hostname endpoint S3 tidak valid (SSRF guard).".to_owned());
    }

    Ok(clean)
}

async fn validate_resolved_ips(hostname: &str, port: u16, allow_private: bool) -> Result<(), String> {
    let addrs = tokio::net::lookup_host((hostname, port))
        .await
        .map_err(|err| format!("Gagal resolve DNS endpoint S3 '{hostname}': {err}"))?;
    for addr in addrs {
        is_blocked_ip(addr.ip(), allow_private)?;
    }
    Ok(())
}

pub fn build_targets(hostname: &str, cfg: &S3Config, use_http: bool) -> S3RequestTargets {
    let scheme = if use_http { "http" } else { "https" };
    let target_host = if cfg.addressing_style == "virtual" {
        format!("{}.{}", cfg.bucket, hostname)
    } else {
        hostname.to_owned()
    };

    let default_port = if use_http { 80 } else { 443 };
    let host_with_port = if cfg.port == default_port {
        target_host.clone()
    } else {
        format!("{}:{}", target_host, cfg.port)
    };
    let host_header = if (cfg.port == 443 && !use_http) || (cfg.port == 80 && use_http) {
        target_host.clone()
    } else {
        format!("{target_host}:{}", cfg.port)
    };

    let base_endpoint = format!("{scheme}://{host_with_port}");
    let bucket_path = if cfg.addressing_style == "virtual" {
        "/".to_owned()
    } else {
        format!("/{}", cfg.bucket)
    };

    let mut list_query_params: Vec<(&'static str, String)> =
        vec![("list-type", "2".to_owned()), ("max-keys", cfg.list_limit.to_string())];
    if !cfg.prefix.is_empty() {
        list_query_params.push(("prefix", cfg.prefix.clone()));
    }

    let query_refs: Vec<(&str, &str)> = list_query_params.iter().map(|(k, v)| (*k, v.as_str())).collect();
    let canonical_q = canonical_query(&query_refs);

    let head_url = format!("{base_endpoint}{bucket_path}");
    let list_url = format!("{base_endpoint}{bucket_path}?{canonical_q}");

    S3RequestTargets {
        base_endpoint,
        host_header,
        head_url,
        head_path: bucket_path.clone(),
        list_url,
        list_path: bucket_path,
        list_query_params,
    }
}

#[expect(
    clippy::too_many_arguments,
    reason = "each argument is a separate part of the signed request"
)]
async fn send_signed_request(
    method: &str,
    url: &str,
    host_header: &str,
    path: &str,
    query_params: &[(&str, &str)],
    region: &str,
    creds: &S3Credentials,
    timeout: Duration,
) -> Result<client::Response, client::Error> {
    let mut attempt = 0;
    loop {
        attempt += 1;
        let signed = sign_request(method, host_header, path, query_params, region, creds, Utc::now());

        let mut req = if method == "HEAD" {
            client::head(url)
        } else {
            client::get(url)
        };

        req = req
            .timeout(timeout)
            .configure_transport(|transport| transport.redirect(Policy::none()))
            .header("User-Agent", "JagaServer-S3Probe/1.0")
            .header("Host", &signed.host)
            .header("x-amz-date", &signed.amz_date)
            .header("x-amz-content-sha256", &signed.content_sha256)
            .header("Authorization", &signed.authorization);

        if let Some(token) = signed.security_token.as_deref() {
            req = req.header("x-amz-security-token", token);
        }

        let res = req.await;
        match &res {
            Ok(resp) if (resp.status().as_u16() == 429 || resp.status().is_server_error()) && attempt == 1 => {
                tokio::time::sleep(Duration::from_millis(200)).await;
                continue;
            }
            Err(err)
                if attempt == 1
                    && err
                        .response()
                        .is_some_and(|r| r.status().as_u16() == 429 || r.status().is_server_error()) =>
            {
                tokio::time::sleep(Duration::from_millis(200)).await;
                continue;
            }
            _ => return res,
        }
    }
}

pub async fn run(server: &Server, _server_check: &ServerCheck, timeout_seconds: u64) -> ProbeOutcome {
    let cfg = match parse_s3_config(&server.s3_config) {
        Ok(c) => c,
        Err(outcome) => return outcome,
    };

    let allow_private = std::env::var("S3_ALLOW_PRIVATE_ENDPOINTS")
        .map(|v| v == "true" || v == "1")
        .unwrap_or(false);
    let allow_insecure = std::env::var("S3_ALLOW_INSECURE")
        .map(|v| v == "true" || v == "1")
        .unwrap_or(false);

    let hostname = match validate_endpoint_hostname(&server.hostname, allow_private) {
        Ok(h) => h,
        Err(msg) => return classify::config_invalid_outcome(&msg),
    };

    let target_host = if cfg.addressing_style == "virtual" {
        format!("{}.{}", cfg.bucket, hostname)
    } else {
        hostname.clone()
    };
    if let Err(msg) = validate_resolved_ips(&target_host, cfg.port, allow_private).await {
        return classify::transport_error_outcome(
            &format!(
                "{}://{target_host}:{}",
                if allow_insecure { "http" } else { "https" },
                cfg.port
            ),
            &cfg.bucket,
            &cfg.prefix,
            0,
            false,
            &msg,
        );
    }

    let creds = match credentials::load(server.secret_reference.as_deref()) {
        Ok(c) => c,
        Err(outcome) => return outcome,
    };

    let is_public_sentinel = is_public_sentinel_server(&server.tags, &cfg.prefix);

    execute_probe_with_options(
        &hostname,
        &cfg,
        &creds,
        timeout_seconds,
        allow_insecure,
        is_public_sentinel,
    )
    .await
}

const MAX_LIST_PAGES: usize = 10;
const MAX_TOTAL_OBJECTS: usize = 1000;
const MAX_MANIFEST_BYTES: usize = 16 * 1024;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PublicManifestMetadata {
    pub object_count: Option<u64>,
    pub total_size_bytes: Option<u64>,
    pub generated_at: Option<String>,
    pub size_verified: Option<bool>,
}

pub fn is_public_sentinel_server(tags: &Value, prefix: &str) -> bool {
    let has_public_tag = tags
        .as_array()
        .is_some_and(|arr| arr.iter().any(|t| t.as_str() == Some("public")));
    has_public_tag && prefix.ends_with("/.backup_manifest.json")
}

pub fn parse_public_manifest(body: &str) -> Result<PublicManifestMetadata, String> {
    if body.len() > MAX_MANIFEST_BYTES {
        return Err(format!("Manifest public melebihi batas {} byte.", MAX_MANIFEST_BYTES));
    }

    let val: Value = serde_json::from_str(body).map_err(|err| format!("Manifest JSON tidak valid: {err}"))?;
    let obj = val
        .as_object()
        .ok_or_else(|| "Manifest JSON harus berupa object.".to_owned())?;

    let object_count = match obj.get("object_count") {
        None | Some(Value::Null) => None,
        Some(v) => Some(
            v.as_u64()
                .ok_or_else(|| "Field object_count pada manifest harus integer >= 0.".to_owned())?,
        ),
    };

    let total_size_bytes = match obj.get("total_size_bytes") {
        None | Some(Value::Null) => None,
        Some(v) => Some(
            v.as_u64()
                .ok_or_else(|| "Field total_size_bytes pada manifest harus integer >= 0.".to_owned())?,
        ),
    };

    let generated_at = match obj.get("generated_at") {
        None | Some(Value::Null) => None,
        Some(v) => {
            let s = v
                .as_str()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .ok_or_else(|| "Field generated_at pada manifest harus string RFC3339.".to_owned())?;
            DateTime::parse_from_rfc3339(s).map_err(|err| format!("Field generated_at bukan RFC3339 valid: {err}"))?;
            Some(s.to_owned())
        }
    };

    let size_verified = match obj.get("size_verified") {
        None | Some(Value::Null) => None,
        Some(v) => Some(
            v.as_bool()
                .ok_or_else(|| "Field size_verified pada manifest harus boolean.".to_owned())?,
        ),
    };

    Ok(PublicManifestMetadata {
        object_count,
        total_size_bytes,
        generated_at,
        size_verified,
    })
}

pub async fn execute_probe(
    hostname: &str,
    cfg: &S3Config,
    creds: &S3Credentials,
    timeout_seconds: u64,
    use_http: bool,
) -> ProbeOutcome {
    execute_probe_with_options(hostname, cfg, creds, timeout_seconds, use_http, false).await
}

pub async fn execute_probe_with_options(
    hostname: &str,
    cfg: &S3Config,
    creds: &S3Credentials,
    timeout_seconds: u64,
    use_http: bool,
    is_public_sentinel: bool,
) -> ProbeOutcome {
    let started = Instant::now();
    let timeout = Duration::from_secs(timeout_seconds.max(1));
    let targets = build_targets(hostname, cfg, use_http);

    let head_res = send_signed_request(
        "HEAD",
        &targets.head_url,
        &targets.host_header,
        &targets.head_path,
        &[],
        &cfg.region,
        creds,
        timeout,
    )
    .await;

    let head_resp = match head_res {
        Ok(resp) => resp,
        Err(err) => {
            let duration_ms = started.elapsed().as_millis().min(i32::MAX as u128) as i32;
            if let Some(resp) = err.response() {
                let status = resp.status().as_u16();
                let region_hdr = resp.header("x-amz-bucket-region").map(str::to_owned);
                let req_id_hdr = resp.header("x-amz-request-id").map(str::to_owned);
                let s3_err = xml::parse_error_xml(&resp.text());
                return classify::head_failure_outcome(
                    &targets.base_endpoint,
                    &cfg.bucket,
                    &cfg.prefix,
                    status,
                    duration_ms,
                    region_hdr.as_deref(),
                    req_id_hdr.as_deref(),
                    &s3_err,
                );
            }
            return classify::transport_error_outcome(
                &targets.base_endpoint,
                &cfg.bucket,
                &cfg.prefix,
                duration_ms,
                err.is_timeout(),
                &err.to_string(),
            );
        }
    };

    let head_status = head_resp.status().as_u16();
    let head_region = head_resp.header("x-amz-bucket-region").map(str::to_owned);
    let head_req_id = head_resp.header("x-amz-request-id").map(str::to_owned);
    let head_body = head_resp.text().into_owned();

    if head_status != 200 {
        let duration_ms = started.elapsed().as_millis().min(i32::MAX as u128) as i32;
        let s3_err = xml::parse_error_xml(&head_body);
        return classify::head_failure_outcome(
            &targets.base_endpoint,
            &cfg.bucket,
            &cfg.prefix,
            head_status,
            duration_ms,
            head_region.as_deref(),
            head_req_id.as_deref(),
            &s3_err,
        );
    }

    let mut combined_objects = Vec::new();
    let mut continuation_token: Option<String> = None;
    let mut final_truncated = false;
    let mut last_req_id = head_req_id.clone();

    for _page in 0..MAX_LIST_PAGES {
        let mut page_params = targets.list_query_params.clone();
        if let Some(tok) = continuation_token.as_deref() {
            page_params.push(("continuation-token", tok.to_owned()));
        }
        let query_refs: Vec<(&str, &str)> = page_params.iter().map(|(k, v)| (*k, v.as_str())).collect();
        let canonical_q = canonical_query(&query_refs);
        let page_url = format!("{}{}?{canonical_q}", targets.base_endpoint, targets.list_path);

        let list_res = send_signed_request(
            "GET",
            &page_url,
            &targets.host_header,
            &targets.list_path,
            &query_refs,
            &cfg.region,
            creds,
            timeout,
        )
        .await;

        let duration_ms = started.elapsed().as_millis().min(i32::MAX as u128) as i32;

        let list_resp = match list_res {
            Ok(resp) => resp,
            Err(err) => {
                if let Some(resp) = err.response() {
                    return classify::evaluate_list_response(
                        &targets.base_endpoint,
                        &cfg.bucket,
                        &cfg.region,
                        &cfg.addressing_style,
                        cfg.port,
                        &cfg.prefix,
                        head_status,
                        resp.status().as_u16(),
                        &resp.text(),
                        duration_ms,
                        cfg.max_object_age_seconds,
                        cfg.min_object_count,
                        last_req_id.as_deref(),
                        head_region.as_deref(),
                        Utc::now(),
                    );
                }
                return classify::transport_error_outcome(
                    &targets.base_endpoint,
                    &cfg.bucket,
                    &cfg.prefix,
                    duration_ms,
                    err.is_timeout(),
                    &err.to_string(),
                );
            }
        };

        let list_status = list_resp.status().as_u16();
        if let Some(rid) = list_resp.header("x-amz-request-id") {
            last_req_id = Some(rid.to_owned());
        }
        let list_body = list_resp.text().into_owned();

        if list_status != 200 {
            return classify::evaluate_list_response(
                &targets.base_endpoint,
                &cfg.bucket,
                &cfg.region,
                &cfg.addressing_style,
                cfg.port,
                &cfg.prefix,
                head_status,
                list_status,
                &list_body,
                duration_ms,
                cfg.max_object_age_seconds,
                cfg.min_object_count,
                last_req_id.as_deref(),
                head_region.as_deref(),
                Utc::now(),
            );
        }

        let parsed = match xml::parse_list_bucket_result(&list_body) {
            Ok(p) => p,
            Err(_) => {
                return classify::evaluate_list_response(
                    &targets.base_endpoint,
                    &cfg.bucket,
                    &cfg.region,
                    &cfg.addressing_style,
                    cfg.port,
                    &cfg.prefix,
                    head_status,
                    list_status,
                    &list_body,
                    duration_ms,
                    cfg.max_object_age_seconds,
                    cfg.min_object_count,
                    last_req_id.as_deref(),
                    head_region.as_deref(),
                    Utc::now(),
                );
            }
        };

        combined_objects.extend(parsed.objects);
        final_truncated = parsed.is_truncated;

        if !parsed.is_truncated
            || parsed.next_continuation_token.is_none()
            || combined_objects.len() >= MAX_TOTAL_OBJECTS
        {
            break;
        }
        continuation_token = parsed.next_continuation_token;
    }

    let duration_ms = started.elapsed().as_millis().min(i32::MAX as u128) as i32;
    let mut metrics = serde_json::json!({
        "endpoint": targets.base_endpoint,
        "bucket": cfg.bucket,
        "region": cfg.region,
        "addressing_style": cfg.addressing_style,
        "port": cfg.port,
        "prefix": cfg.prefix,
        "http_status": head_status,
        "list_status": 200,
        "latency_ms": duration_ms,
        "bucket_reachable": true,
    });
    if let Some(rid) = last_req_id.as_deref() {
        metrics["request_id"] = serde_json::json!(rid);
    }
    if let Some(br) = head_region.as_deref() {
        metrics["bucket_region"] = serde_json::json!(br);
    }

    let merged = xml::S3ListResult {
        is_truncated: final_truncated,
        key_count: Some(combined_objects.len()),
        next_continuation_token: None,
        objects: combined_objects,
    };

    let manifest_key = if is_public_sentinel && !merged.is_truncated {
        merged
            .objects
            .iter()
            .max_by_key(|o| o.last_modified)
            .map(|o| o.key.clone())
    } else {
        None
    };

    let mut outcome = classify::evaluate_parsed_list(
        metrics,
        &targets.base_endpoint,
        &cfg.bucket,
        &cfg.prefix,
        &merged,
        duration_ms,
        cfg.max_object_age_seconds,
        cfg.min_object_count,
        Utc::now(),
    );

    if is_public_sentinel {
        if let Some(key) = manifest_key {
            enrich_public_manifest_outcome(&mut outcome, &targets, cfg, creds, &key, timeout, started).await;
        }
    } else if is_daily_group_prefix(&cfg.prefix, is_public_sentinel) {
        if let Some(obj) = outcome.metrics.as_object_mut() {
            obj.insert("display_mode".to_owned(), json!("daily_group"));
            if let Some(summary) = compute_daily_group_summary(&cfg.prefix, &merged.objects) {
                obj.insert("group_key".to_owned(), json!(summary.group_key));
                obj.insert("group_size_bytes".to_owned(), json!(summary.group_size_bytes));
                obj.insert("group_object_count".to_owned(), json!(summary.group_object_count));
            }
        }
    } else if let Some(obj) = outcome.metrics.as_object_mut() {
        obj.insert("display_mode".to_owned(), json!("flat"));
    }

    outcome
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DailyGroupSummary {
    pub group_key: String,
    pub group_size_bytes: u64,
    pub group_object_count: usize,
}

pub fn is_daily_group_prefix(prefix: &str, is_public_sentinel: bool) -> bool {
    !is_public_sentinel && (prefix == "daily/" || prefix.ends_with("/daily/"))
}

fn extract_group_segment(prefix: &str, key: &str) -> String {
    let rest = key.strip_prefix(prefix).unwrap_or(key).trim_start_matches('/');
    if let Some((seg, _)) = rest.split_once('/') {
        format!("{seg}/")
    } else {
        rest.to_owned()
    }
}

pub fn compute_daily_group_summary(prefix: &str, objects: &[xml::S3ObjectSummary]) -> Option<DailyGroupSummary> {
    let latest = objects.iter().max_by_key(|o| o.last_modified)?;
    let group_key = extract_group_segment(prefix, &latest.key);
    let mut group_size_bytes = 0u64;
    let mut group_object_count = 0usize;

    for obj in objects {
        if extract_group_segment(prefix, &obj.key) == group_key {
            group_size_bytes = group_size_bytes.saturating_add(obj.size_bytes);
            group_object_count += 1;
        }
    }

    Some(DailyGroupSummary {
        group_key,
        group_size_bytes,
        group_object_count,
    })
}

async fn enrich_public_manifest_outcome(
    outcome: &mut ProbeOutcome,
    targets: &S3RequestTargets,
    cfg: &S3Config,
    creds: &S3Credentials,
    manifest_key: &str,
    timeout: Duration,
    started: Instant,
) {
    if let Some(obj) = outcome.metrics.as_object_mut() {
        obj.remove("latest_key");
        obj.remove("latest_size_bytes");
        obj.remove("object_count");
        obj.remove("total_size_bytes");
        obj.insert("manifest_key".to_owned(), json!(manifest_key));
    }

    let clean_key = manifest_key.trim_start_matches('/');
    let raw_path = if cfg.addressing_style == "virtual" {
        format!("/{clean_key}")
    } else {
        format!("/{}/{clean_key}", cfg.bucket)
    };
    let object_url = format!("{}{}", targets.base_endpoint, canonical_uri(&raw_path));

    let resp = match send_signed_request(
        "GET",
        &object_url,
        &targets.host_header,
        &raw_path,
        &[],
        &cfg.region,
        creds,
        timeout,
    )
    .await
    {
        Ok(r) => r,
        Err(err) => {
            let err_msg = err.to_string();
            mark_manifest_invalid(outcome, manifest_key, &err_msg, started);
            return;
        }
    };

    let status = resp.status().as_u16();
    if status != 200 {
        mark_manifest_invalid(
            outcome,
            manifest_key,
            &format!("GET manifest returned HTTP {status}"),
            started,
        );
        return;
    }

    let raw_bytes = resp.bytes();
    if raw_bytes.len() > MAX_MANIFEST_BYTES {
        mark_manifest_invalid(
            outcome,
            manifest_key,
            &format!("Manifest body exceeded {} bytes", MAX_MANIFEST_BYTES),
            started,
        );
        return;
    }

    let body = String::from_utf8_lossy(raw_bytes);
    match parse_public_manifest(&body) {
        Ok(meta) => {
            if let Some(obj) = outcome.metrics.as_object_mut() {
                if let Some(gen_at) = meta.generated_at {
                    obj.insert("manifest_generated_at".to_owned(), json!(gen_at));
                }
                if meta.size_verified != Some(false) {
                    if let Some(count) = meta.object_count {
                        obj.insert("object_count".to_owned(), json!(count));
                    }
                    if let Some(bytes) = meta.total_size_bytes {
                        obj.insert("total_size_bytes".to_owned(), json!(bytes));
                    }
                }
            }
            outcome.duration_ms = started.elapsed().as_millis().min(i32::MAX as u128) as i32;
            if let Some(obj) = outcome.metrics.as_object_mut() {
                obj.insert("latency_ms".to_owned(), json!(outcome.duration_ms));
            }
        }
        Err(err) => {
            mark_manifest_invalid(outcome, manifest_key, &err, started);
        }
    }
}

fn mark_manifest_invalid(outcome: &mut ProbeOutcome, manifest_key: &str, err: &str, started: Instant) {
    outcome.duration_ms = started.elapsed().as_millis().min(i32::MAX as u128) as i32;
    if let Some(obj) = outcome.metrics.as_object_mut() {
        obj.insert("latency_ms".to_owned(), json!(outcome.duration_ms));
    }
    if outcome.status != "critical" && outcome.status != "unreachable" {
        outcome.status = "warning".to_owned();
        outcome.reason_code = Some("S3_MANIFEST_INVALID".to_owned());
        outcome.evidence = sanitize_evidence_json(json!({
            "manifest_key": manifest_key,
            "message": err,
        }));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn builds_path_and_virtual_urls() {
        let path_cfg = parse_s3_config_str(&json!({
            "region": "us-east-1",
            "bucket": "serverekauto",
            "prefix": "ciputat/db/",
            "addressing_style": "path",
            "port": 443,
            "max_object_age_seconds": 129600,
            "min_object_count": 1,
            "list_limit": 10
        }))
        .unwrap();
        let path_targets = build_targets("is3.cloudhost.id", &path_cfg, false);
        assert_eq!(path_targets.head_url, "https://is3.cloudhost.id/serverekauto");
        assert_eq!(
            path_targets.list_url,
            "https://is3.cloudhost.id/serverekauto?list-type=2&max-keys=10&prefix=ciputat%2Fdb%2F"
        );

        let virt_cfg = parse_s3_config_str(&json!({
            "region": "us-east-1",
            "bucket": "kencana",
            "prefix": "",
            "addressing_style": "virtual",
            "port": 443,
            "max_object_age_seconds": 172800,
            "min_object_count": 1,
            "list_limit": 10
        }))
        .unwrap();
        let virt_targets = build_targets("basic.box.cloudeka.id", &virt_cfg, false);
        assert_eq!(virt_targets.head_url, "https://kencana.basic.box.cloudeka.id/");
        assert_eq!(
            virt_targets.list_url,
            "https://kencana.basic.box.cloudeka.id/?list-type=2&max-keys=10"
        );
    }

    #[test]
    fn ssrf_blocks_metadata_loopback_and_bypass_attempts() {
        assert!(validate_endpoint_hostname("169.254.169.254", true).is_err());
        assert!(validate_endpoint_hostname("127.0.0.1", true).is_err());
        assert!(validate_endpoint_hostname("metadata.google.internal", true).is_err());
        assert!(validate_endpoint_hostname("foo@169.254.169.254", true).is_err());
        assert!(validate_endpoint_hostname("127.1", true).is_err());
        assert!(validate_endpoint_hostname("0x7f000001", true).is_err());
        assert!(validate_endpoint_hostname("localhost.", true).is_err());
        assert!(validate_endpoint_hostname("10.0.0.5", false).is_err());
        assert!(validate_endpoint_hostname("10.0.0.5", true).is_ok());
        assert!(validate_endpoint_hostname("is3.cloudhost.id", false).is_ok());
    }

    #[test]
    fn detects_public_sentinel_and_parses_manifest_with_size() {
        assert!(is_public_sentinel_server(
            &json!(["s3", "idcloud", "public", "serpong"]),
            "serpong/public/.backup_manifest.json"
        ));
        assert!(!is_public_sentinel_server(
            &json!(["s3", "idcloud", "db"]),
            "serpong/public/.backup_manifest.json"
        ));
        assert!(!is_public_sentinel_server(&json!(["db"]), "serpong/db/"));
        assert!(!is_public_sentinel_server(&json!(["public"]), "serpong/public/"));

        let fixture = r#"{
            "site": "serpong",
            "generated_at": "2026-12-09T13:33:31Z",
            "public_prefix": "serpong/public/",
            "producer": "ekauto-s3-backup.sh",
            "object_count": 121374,
            "total_size_bytes": 18187769142,
            "size_verified": true
        }"#;
        let parsed = parse_public_manifest(fixture).expect("should parse new manifest");
        assert_eq!(parsed.object_count, Some(121_374));
        assert_eq!(parsed.total_size_bytes, Some(18_187_769_142));
        assert_eq!(parsed.generated_at.as_deref(), Some("2026-12-09T13:33:31Z"));
        assert_eq!(parsed.size_verified, Some(true));
    }

    #[test]
    fn parses_legacy_manifest_and_rejects_invalid_or_oversized() {
        let legacy = r#"{
            "site": "ciputat",
            "generated_at": "2026-12-09T12:00:00Z",
            "public_prefix": "ciputat/public/"
        }"#;
        let parsed = parse_public_manifest(legacy).expect("legacy manifest should succeed");
        assert_eq!(parsed.object_count, None);
        assert_eq!(parsed.total_size_bytes, None);
        assert_eq!(parsed.size_verified, None);

        assert!(parse_public_manifest("{broken json").is_err());
        assert!(parse_public_manifest(r#"{"object_count": -1}"#).is_err());

        let oversized = "x".repeat(MAX_MANIFEST_BYTES + 1);
        assert!(parse_public_manifest(&oversized).is_err());
    }

    #[test]
    fn daily_group_detects_and_sums_latest_folder() {
        use chrono::TimeZone;

        assert!(is_daily_group_prefix("servers/syahrizaldev/db/daily/", false));
        assert!(is_daily_group_prefix("servers/keuangan/db/daily/", false));
        assert!(is_daily_group_prefix("daily/", false));
        assert!(!is_daily_group_prefix("servers/syahrizaldev/db/daily/", true));
        assert!(!is_daily_group_prefix("servers/keuangan/company-assets/", false));
        assert!(!is_daily_group_prefix("ciputat/db/", false));

        let prefix = "servers/syahrizaldev/db/daily/";
        let objects = vec![
            xml::S3ObjectSummary {
                key: format!("{prefix}2026-12-08/db.sql.gz"),
                last_modified: Utc.with_ymd_and_hms(2026, 12, 8, 22, 0, 0).unwrap(),
                size_bytes: 200_000_000,
            },
            xml::S3ObjectSummary {
                key: format!("{prefix}2026-12-09/db-part1.sql.gz"),
                last_modified: Utc.with_ymd_and_hms(2026, 12, 9, 22, 10, 0).unwrap(),
                size_bytes: 225_544_000,
            },
            xml::S3ObjectSummary {
                key: format!("{prefix}2026-12-09/manifest-20261209T221955-WIB.json"),
                last_modified: Utc.with_ymd_and_hms(2026, 12, 9, 22, 19, 55).unwrap(),
                size_bytes: 2_123,
            },
        ];

        let summary = compute_daily_group_summary(prefix, &objects).expect("should summarize");
        assert_eq!(summary.group_key, "2026-12-09/");
        assert_eq!(summary.group_size_bytes, 225_546_123);
        assert_eq!(summary.group_object_count, 2);

        // Timestamped folder format (keuangan)
        let keu_prefix = "servers/keuangan/db/daily/";
        let keu_objects = vec![xml::S3ObjectSummary {
            key: format!("{keu_prefix}2026-12-09_190117Z/keuangan.sql.gz"),
            last_modified: Utc.with_ymd_and_hms(2026, 12, 9, 19, 1, 17).unwrap(),
            size_bytes: 155_000_000,
        }];
        let keu_summary = compute_daily_group_summary(keu_prefix, &keu_objects).unwrap();
        assert_eq!(keu_summary.group_key, "2026-12-09_190117Z/");
        assert_eq!(keu_summary.group_size_bytes, 155_000_000);
        assert_eq!(keu_summary.group_object_count, 1);
    }
}
