use std::net::IpAddr;
use std::time::Instant;

use crate::geoip::{self, GeoIpInfo};
use laravel::http::client;
use laravel::prelude::*;
use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
pub struct SecurityFinding {
    pub layer: String,
    pub severity: String, // critical | high | medium | low
    pub title: String,
    pub evidence: String,
    pub remediation: String,
    pub steps: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct LayerSummary {
    pub layer: String,
    pub label: String,
    pub score: i32,
    pub status: String, // pass | warn | fail | unknown
    pub summary: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct SecurityScanReport {
    pub domain: String,
    pub resolved_ip: Option<String>,
    pub server_location: Option<GeoIpInfo>,
    pub score: i32,
    pub band: String,
    pub duration_ms: u128,
    pub scanned_at: String,
    pub layers: Vec<LayerSummary>,
    pub findings: Vec<SecurityFinding>,
    pub detected_libraries: Vec<String>,
}

pub fn normalize_and_validate_domain(raw: &str) -> Result<String, &'static str> {
    let mut d = raw.trim().to_lowercase();
    if let Some(stripped) = d.strip_prefix("https://") {
        d = stripped.to_owned();
    } else if let Some(stripped) = d.strip_prefix("http://") {
        d = stripped.to_owned();
    }
    if let Some((host, _)) = d.split_once('/') {
        d = host.to_owned();
    }
    if let Some((host, _)) = d.split_once(':') {
        d = host.to_owned();
    }
    d = d.trim_end_matches('.').to_owned();

    if d.is_empty() || d.len() > 253 || !d.contains('.') {
        return Err("Enter a valid public domain name (e.g. app.example.com).");
    }
    if d.parse::<IpAddr>().is_ok() {
        return Err("Direct IP addresses are not allowed; enter a domain name.");
    }
    if d == "localhost" || d.ends_with(".localhost") || d.ends_with(".local") || d.ends_with(".internal") {
        return Err("Localhost and internal domains are blocked.");
    }
    if !d.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-') {
        return Err("Domain contains invalid characters.");
    }

    Ok(d)
}

fn severity_penalty(severity: &str) -> i32 {
    match severity {
        "critical" => 25,
        "high" => 12,
        "medium" => 5,
        "low" => 1,
        _ => 0,
    }
}

fn severity_rank(severity: &str) -> i32 {
    match severity {
        "critical" => 0,
        "high" => 1,
        "medium" => 2,
        "low" => 3,
        _ => 4,
    }
}

fn compute_layer_score(findings: &[SecurityFinding], layer: &str) -> i32 {
    let deduction: i32 = findings
        .iter()
        .filter(|f| f.layer == layer)
        .map(|f| severity_penalty(&f.severity))
        .sum();
    (100 - deduction.min(30)).max(0)
}

fn layer_status(score: i32, unknown: bool) -> &'static str {
    if unknown {
        "unknown"
    } else if score >= 90 {
        "pass"
    } else if score >= 70 {
        "warn"
    } else {
        "fail"
    }
}

fn organizational_domain(domain: &str) -> Option<String> {
    let parts: Vec<&str> = domain.split('.').collect();
    if parts.len() <= 2 {
        return None;
    }
    let last_two = format!("{}.{}", parts[parts.len() - 2], parts[parts.len() - 1]);
    let two_level_tlds = ["co.id", "my.id", "or.id", "ac.id", "web.id", "sch.id", "go.id", "co.uk"];
    if parts.len() >= 3 && two_level_tlds.contains(&last_two.as_str()) {
        if parts.len() == 3 {
            return None;
        }
        return Some(format!(
            "{}.{}.{}",
            parts[parts.len() - 3],
            parts[parts.len() - 2],
            parts[parts.len() - 1]
        ));
    }
    Some(last_two)
}

fn is_csrf_cookie(cookie_name: &str) -> bool {
    let lower = cookie_name.to_lowercase();
    lower.contains("xsrf") || lower.contains("csrf")
}

pub async fn scan_domain(domain: &str) -> SecurityScanReport {
    let started = Instant::now();
    let https_url = format!("https://{domain}/");
    let http_url = format!("http://{domain}/");
    let root_domain = organizational_domain(domain);

    let resolved_ip = tokio::net::lookup_host((domain, 443))
        .await
        .ok()
        .and_then(|mut addrs| addrs.next().map(|sa| sa.ip().to_string()));
    let server_location = if let Some(ref ip) = resolved_ip {
        geoip::resolve_many([ip.as_str()]).await.remove(ip)
    } else {
        None
    };

    if resolved_ip.is_none() {
        let findings = vec![SecurityFinding {
            layer: "dns".to_owned(),
            severity: "high".to_owned(),
            title: "Domain tidak terdaftar di DNS (NXDOMAIN)".to_owned(),
            evidence: format!("DNS lookup for `{domain}` returned no A/AAAA IP address."),
            remediation: format!(
                "Verify whether `{domain}` is an unused/stale vhost in Nginx/Caddy or create its DNS A record."
            ),
            steps: vec![
                format!("Cek apakah `{domain}` memang masih dipakai atau hanya sisa config vhost lama di Nginx/Caddy."),
                "Jika sudah tidak dipakai (misal sudah pindah ke subdomain baru), hapus/nonaktifkan config vhost lama di server.".to_owned(),
                format!("Jika memang seharusnya aktif, tambahkan A/CNAME record `{domain}` di panel DNS lalu scan ulang."),
            ],
        }];

        let layers = vec![
            LayerSummary {
                layer: "tls".to_owned(),
                label: "TLS & HTTPS".to_owned(),
                score: 100,
                status: "unknown".to_owned(),
                summary: "Skipped (NXDOMAIN)".to_owned(),
            },
            LayerSummary {
                layer: "headers".to_owned(),
                label: "Headers & Cookies".to_owned(),
                score: 100,
                status: "unknown".to_owned(),
                summary: "Skipped (NXDOMAIN)".to_owned(),
            },
            LayerSummary {
                layer: "dns".to_owned(),
                label: "DNS (SPF / DMARC / CAA)".to_owned(),
                score: 88,
                status: "fail".to_owned(),
                summary: "NXDOMAIN (no A/AAAA record)".to_owned(),
            },
            LayerSummary {
                layer: "sensitive_files".to_owned(),
                label: "Sensitive Files".to_owned(),
                score: 100,
                status: "unknown".to_owned(),
                summary: "Skipped (NXDOMAIN)".to_owned(),
            },
            LayerSummary {
                layer: "mixed_content".to_owned(),
                label: "Mixed Content".to_owned(),
                score: 100,
                status: "unknown".to_owned(),
                summary: "Skipped (NXDOMAIN)".to_owned(),
            },
            LayerSummary {
                layer: "libraries".to_owned(),
                label: "Frontend Libraries".to_owned(),
                score: 100,
                status: "unknown".to_owned(),
                summary: "Skipped (NXDOMAIN)".to_owned(),
            },
        ];

        return SecurityScanReport {
            domain: domain.to_owned(),
            resolved_ip: None,
            server_location: None,
            score: 88,
            band: "NXDOMAIN".to_owned(),
            duration_ms: started.elapsed().as_millis(),
            scanned_at: laravel::now().to_string(),
            layers,
            findings,
            detected_libraries: Vec::new(),
        };
    }

    let dmarc_name = format!("_dmarc.{domain}");
    let root_dmarc_name = root_domain.as_ref().map(|r| format!("_dmarc.{r}"));

    // Fetch main HTTPS & HTTP redirect + DNS + sensitive files concurrently.
    let (https_res, http_res, txt_res, dmarc_res, caa_res, root_txt_res, root_dmarc_res, root_caa_res) = tokio::join!(
        client::get(&https_url)
            .header("User-Agent", "JagaServer-SecurityScanner/1.0 (read-only)")
            .timeout(5.seconds()),
        client::get(&http_url)
            .header("User-Agent", "JagaServer-SecurityScanner/1.0 (read-only)")
            .timeout(4.seconds()),
        query_doh(domain, "TXT"),
        query_doh(&dmarc_name, "TXT"),
        query_doh(domain, "CAA"),
        async {
            match root_domain.as_deref() {
                Some(r) => query_doh(r, "TXT").await,
                None => None,
            }
        },
        async {
            match root_dmarc_name.as_deref() {
                Some(r) => query_doh(r, "TXT").await,
                None => None,
            }
        },
        async {
            match root_domain.as_deref() {
                Some(r) => query_doh(r, "CAA").await,
                None => None,
            }
        },
    );

    let mut findings: Vec<SecurityFinding> = Vec::new();
    let mut html_body = String::new();
    let mut tls_unknown = false;
    let mut headers_unknown = false;
    let mut behind_cloudflare = false;

    // 1. TLS & HTTPS + 2. Headers & Cookies
    match https_res {
        Ok(resp) => {
            let status_code = resp.status().as_u16();
            let headers = resp.headers();
            behind_cloudflare = headers.get("cf-ray").is_some()
                || headers
                    .get("server")
                    .and_then(|v| v.to_str().ok())
                    .is_some_and(|s| s.to_lowercase().contains("cloudflare"));

            let has_hsts = headers.get("strict-transport-security").is_some();
            if !has_hsts {
                findings.push(SecurityFinding {
                    layer: "tls".to_owned(),
                    severity: "medium".to_owned(),
                    title: "Missing Strict-Transport-Security (HSTS) header".to_owned(),
                    evidence: format!("GET {https_url} ({status_code}) returned no Strict-Transport-Security header"),
                    remediation: "add_header Strict-Transport-Security \"max-age=31536000; includeSubDomains\" always;".to_owned(),
                    steps: vec![
                        "Pastikan seluruh subdomain dan endpoint sudah mendukung HTTPS sebelum mengaktifkan HSTS.".to_owned(),
                        "Tambahkan header Strict-Transport-Security di konfigurasi Nginx (server block 443) atau Caddy.".to_owned(),
                        "Reload web server (`sudo nginx -t && sudo systemctl reload nginx`) lalu scan ulang.".to_owned(),
                    ],
                });
            }

            // Check HTTP -> HTTPS redirect
            if let Ok(http_resp) = http_res {
                let final_url = http_resp.url().to_string();
                if !final_url.starts_with("https://") && http_resp.status().is_success() {
                    findings.push(SecurityFinding {
                        layer: "tls".to_owned(),
                        severity: "medium".to_owned(),
                        title: "HTTP does not redirect to HTTPS".to_owned(),
                        evidence: format!("GET {http_url} stayed on {final_url} ({})", http_resp.status()),
                        remediation: "Redirect port 80 to HTTPS: return 301 https://$host$request_uri;".to_owned(),
                        steps: vec![
                            "Buka konfigurasi virtual host Nginx/Apache untuk port 80.".to_owned(),
                            "Tambahkan redirect permanen `return 301 https://$host$request_uri;`.".to_owned(),
                            "Reload web server dan pastikan akses http:// otomatis diarahkan ke https://.".to_owned(),
                        ],
                    });
                }
            }

            // Security Headers
            let required_headers = [
                (
                    "content-security-policy",
                    "medium",
                    "Missing Content-Security-Policy (CSP) header",
                    "add_header Content-Security-Policy \"default-src 'self'\" always;",
                ),
                (
                    "x-content-type-options",
                    "low",
                    "Missing X-Content-Type-Options header",
                    "add_header X-Content-Type-Options \"nosniff\" always;",
                ),
                (
                    "x-frame-options",
                    "medium",
                    "Missing X-Frame-Options header",
                    "add_header X-Frame-Options \"SAMEORIGIN\" always;",
                ),
                (
                    "referrer-policy",
                    "low",
                    "Missing Referrer-Policy header",
                    "add_header Referrer-Policy \"strict-origin-when-cross-origin\" always;",
                ),
                (
                    "permissions-policy",
                    "low",
                    "Missing Permissions-Policy header",
                    "add_header Permissions-Policy \"geolocation=(), microphone=(), camera=()\" always;",
                ),
            ];

            for (header_name, sev, title, fix) in required_headers {
                if headers.get(header_name).is_none() {
                    findings.push(SecurityFinding {
                        layer: "headers".to_owned(),
                        severity: sev.to_owned(),
                        title: title.to_owned(),
                        evidence: format!("Header `{header_name}` absent on {https_url}"),
                        remediation: fix.to_owned(),
                        steps: vec![
                            format!("Buka konfigurasi Nginx/Caddy/middleware aplikasi untuk `{domain}`."),
                            format!("Tambahkan response header `{header_name}` sesuai snippet perbaikan di atas."),
                            "Reload web server dan verifikasi header muncul di response HTTPS.".to_owned(),
                        ],
                    });
                }
            }

            if let Some(csp_val) = headers.get("content-security-policy").and_then(|v| v.to_str().ok()) {
                let lower_csp = csp_val.to_lowercase();
                if lower_csp.contains("'unsafe-inline'") || lower_csp.contains("'unsafe-eval'") {
                    findings.push(SecurityFinding {
                        layer: "headers".to_owned(),
                        severity: "medium".to_owned(),
                        title: "Content-Security-Policy allows 'unsafe-inline' or 'unsafe-eval'".to_owned(),
                        evidence: format!("CSP header contains permissive directive: {csp_val}"),
                        remediation: "Replace 'unsafe-inline' / 'unsafe-eval' with nonce or hash-based script-src after auditing inline scripts.".to_owned(),
                        steps: vec![
                            "Audit seluruh `<script>` inline dan event handler (`onclick=`, dll.) di aplikasi sebelum mengetatkan CSP.".to_owned(),
                            "Uji di mode `Content-Security-Policy-Report-Only` terlebih dahulu agar tidak memutus fungsi frontend.".to_owned(),
                            "Setelah aman, pindahkan ke nonce/hash dan hapus `'unsafe-inline'` serta `'unsafe-eval'`.".to_owned(),
                        ],
                    });
                }
            }

            // Cookie flags check
            for (name, val) in headers.iter() {
                if name.as_str().eq_ignore_ascii_case("set-cookie") {
                    if let Ok(cookie_str) = val.to_str() {
                        let lower = cookie_str.to_lowercase();
                        let cookie_name = cookie_str.split('=').next().unwrap_or("cookie").trim();
                        let csrf_cookie = is_csrf_cookie(cookie_name);
                        if !lower.contains("secure") {
                            findings.push(SecurityFinding {
                                layer: "headers".to_owned(),
                                severity: "high".to_owned(),
                                title: format!("Cookie `{cookie_name}` missing Secure flag"),
                                evidence: format!("Set-Cookie: {cookie_name}=... lacks `; Secure`"),
                                remediation: "Set `SESSION_SECURE_COOKIE=true` and add `; Secure` to cookies."
                                    .to_owned(),
                                steps: vec![
                                    "Buka konfigurasi session aplikasi (.env / config/session.php).".to_owned(),
                                    "Aktifkan `SESSION_SECURE_COOKIE=true` agar cookie hanya dikirim lewat HTTPS."
                                        .to_owned(),
                                    "Clear config cache aplikasi dan uji login ulang.".to_owned(),
                                ],
                            });
                        }
                        if !csrf_cookie && !lower.contains("httponly") {
                            findings.push(SecurityFinding {
                                layer: "headers".to_owned(),
                                severity: "high".to_owned(),
                                title: format!("Cookie `{cookie_name}` missing HttpOnly flag"),
                                evidence: format!("Set-Cookie: {cookie_name}=... lacks `; HttpOnly`"),
                                remediation: "Enable HttpOnly on session cookies to mitigate XSS token theft.".to_owned(),
                                steps: vec![
                                    "Periksa konfigurasi cookie aplikasi (misal `http_only => true` di config session).".to_owned(),
                                    "Catatan: jangan aktifkan HttpOnly pada cookie CSRF (`XSRF-TOKEN`) karena frontend membutuhkannya.".to_owned(),
                                ],
                            });
                        }
                        if !lower.contains("samesite") {
                            findings.push(SecurityFinding {
                                layer: "headers".to_owned(),
                                severity: "low".to_owned(),
                                title: format!("Cookie `{cookie_name}` missing SameSite attribute"),
                                evidence: format!("Set-Cookie: {cookie_name}=... lacks `SameSite=Lax|Strict`"),
                                remediation: "Add `SameSite=Lax` to session cookies.".to_owned(),
                                steps: vec![
                                    "Atur `same_site` pada konfigurasi session/cookie menjadi `lax` atau `strict`."
                                        .to_owned(),
                                    "Restart/reload aplikasi dan periksa ulang header `Set-Cookie`.".to_owned(),
                                ],
                            });
                        }
                    }
                }
            }

            html_body = resp.text().into_owned();
        }
        Err(err) => {
            tls_unknown = true;
            headers_unknown = true;
            findings.push(SecurityFinding {
                layer: "tls".to_owned(),
                severity: "critical".to_owned(),
                title: "HTTPS endpoint unreachable or TLS handshake failed".to_owned(),
                evidence: format!("GET {https_url} failed: {err}"),
                remediation: "Verify DNS A/AAAA record, port 443 firewall, and valid TLS certificate.".to_owned(),
                steps: vec![
                    format!("Buka panel DNS domain dan pastikan A/AAAA record `{domain}` sudah mengarah ke IP VPS."),
                    "Pastikan port 80 dan 443 terbuka di firewall VPS (`sudo ufw allow 80/tcp && sudo ufw allow 443/tcp`).".to_owned(),
                    format!("Pastikan virtual host Nginx/Caddy untuk `{domain}` aktif dan memiliki sertifikat TLS valid."),
                    format!("Verifikasi propagasi DNS dengan `dig +short A {domain}` lalu jalankan scan ulang."),
                ],
            });
        }
    }

    // 3. DNS (SPF, DMARC, CAA)
    let mut dns_unknown = false;
    match txt_res {
        Some(records) => {
            let has_spf = records.iter().any(|r| r.to_lowercase().contains("v=spf1"));
            let root_has_spf = root_txt_res
                .as_ref()
                .is_some_and(|r| r.iter().any(|item| item.to_lowercase().contains("v=spf1")));

            if !has_spf {
                let sev = if root_has_spf { "low" } else { "medium" };
                findings.push(SecurityFinding {
                    layer: "dns".to_owned(),
                    severity: sev.to_owned(),
                    title: if root_has_spf {
                        "No dedicated SPF TXT record on subdomain (optional)".to_owned()
                    } else {
                        "Missing SPF TXT record".to_owned()
                    },
                    evidence: if let Some(ref root) = root_domain {
                        format!("No `v=spf1` on `{domain}` (root `{root}` has SPF: {root_has_spf})")
                    } else {
                        format!("No `v=spf1` record found on {domain}")
                    },
                    remediation: format!("If `{domain}` never sends email: \"{domain} TXT v=spf1 -all\""),
                    steps: vec![
                        format!("Pastikan terlebih dahulu apakah `{domain}` pernah dipakai mengirim email (SMTP / notifikasi aplikasi)."),
                        "JIKA TIDAK mengirim email sama sekali, tambahkan TXT `\"v=spf1 -all\"` (jika iya, sertakan `include:` provider SMTP Anda agar email tidak ditolak).".to_owned(),
                    ],
                });
            }
        }
        None => dns_unknown = true,
    }
    match dmarc_res {
        Some(records) => {
            let has_dmarc = records.iter().any(|r| r.to_lowercase().contains("v=dmarc1"));
            let root_has_dmarc = root_dmarc_res
                .as_ref()
                .is_some_and(|r| r.iter().any(|item| item.to_lowercase().contains("v=dmarc1")));
            if !has_dmarc && !root_has_dmarc {
                findings.push(SecurityFinding {
                    layer: "dns".to_owned(),
                    severity: "medium".to_owned(),
                    title: "Missing DMARC TXT record".to_owned(),
                    evidence: format!("No `v=DMARC1` record found on _dmarc.{domain}"),
                    remediation: format!("Add TXT record on _dmarc.{domain}: \"v=DMARC1; p=quarantine; rua=mailto:dmarc@{domain}\""),
                    steps: vec![
                        "Cek terlebih dahulu apakah root domain sudah punya `_dmarc.<root_domain>` (subdomain otomatis mewarisi DMARC root).".to_owned(),
                        format!("Jika belum ada di root, tambahkan record Type `TXT` untuk `_dmarc.{domain}`."),
                        format!("Isi value `\"v=DMARC1; p=quarantine; rua=mailto:dmarc@{domain}\"`."),
                    ],
                });
            }
        }
        None => dns_unknown = true,
    }
    if let Some(caa_records) = caa_res {
        let root_has_caa = root_caa_res.as_ref().is_some_and(|r| !r.is_empty());
        if caa_records.is_empty() && !root_has_caa {
            let recommended_caa = if behind_cloudflare {
                "0 issue \"pki.goog\" and 0 issue \"letsencrypt.org\""
            } else {
                "0 issue \"letsencrypt.org\" (plus any other CA you use)"
            };
            findings.push(SecurityFinding {
                layer: "dns".to_owned(),
                severity: "low".to_owned(),
                title: "Missing CAA record (verify all active CAs before adding)".to_owned(),
                evidence: if behind_cloudflare {
                    format!("No CAA record on {domain}; Cloudflare edge detected (uses Google Trust Services / Let's Encrypt)")
                } else {
                    format!("No CAA record restricting certificate authorities on {domain}")
                },
                remediation: format!("Add CAA records for EVERY CA in use: {recommended_caa}"),
                steps: vec![
                    "PERINGATAN: Jangan pasang CAA secara sepihak sebelum mengecek CA penerbit sertifikat aktif (misal Cloudflare Universal SSL memakai `pki.goog`, sedangkan Certbot memakai `letsencrypt.org`).".to_owned(),
                    "Jika CAA tidak mencakup CA yang dipakai Cloudflare/CDN, renewal sertifikat otomatis bisa GAGAL dan situs mati saat expired.".to_owned(),
                    format!("Pastikan seluruh CA yang dipakai tercantum (`{recommended_caa}`) sebelum menyimpan record CAA di DNS."),
                ],
            });
        }
    }

    // 4. Sensitive files (Range: bytes=0-1023, content-verified)
    let sensitive_paths: &[(&str, &str, &[&str], &str)] = &[
        (
            "/.env",
            "critical",
            &["app_key=", "db_password=", "db_host="],
            "Block dotfiles in Nginx: location ~ /\\.(?!well-known) { deny all; }",
        ),
        (
            "/.env.local",
            "critical",
            &["app_key=", "db_password="],
            "Block dotfiles in Nginx: location ~ /\\.(?!well-known) { deny all; }",
        ),
        (
            "/.git/config",
            "critical",
            &["[core]", "[remote "],
            "Block .git directory in web server config.",
        ),
        (
            "/.git/HEAD",
            "critical",
            &["ref: refs/"],
            "Block .git directory in web server config.",
        ),
        (
            "/storage/logs/laravel.log",
            "high",
            &["[20", "stacktrace", "production.error"],
            "Ensure web root points to /public, not project root.",
        ),
        (
            "/phpinfo.php",
            "high",
            &["php version", "phpinfo()"],
            "Remove phpinfo.php from public web root.",
        ),
        (
            "/backup.zip",
            "high",
            &["pk\x03\x04"],
            "Remove backup archives from public web root.",
        ),
        (
            "/database.sql",
            "critical",
            &["create table", "insert into", "-- mysql dump"],
            "Remove SQL dumps from public web root.",
        ),
    ];

    let mut file_handles = Vec::with_capacity(sensitive_paths.len());
    for &(path, sev, markers, fix) in sensitive_paths {
        let url = format!("https://{domain}{path}");
        file_handles.push(laravel::task::spawn(async move {
            let res = client::get(&url)
                .header("Range", "bytes=0-1023")
                .header("User-Agent", "JagaServer-SecurityScanner/1.0 (read-only)")
                .timeout(3.seconds())
                .await;
            (path, sev, markers, fix, url, res)
        }));
    }

    for handle in file_handles {
        if let Ok((path, sev, markers, fix, url, Ok(resp))) = handle.await {
            if resp.status().as_u16() == 200 || resp.status().as_u16() == 206 {
                let ct = resp
                    .headers()
                    .get("content-type")
                    .and_then(|v| v.to_str().ok())
                    .unwrap_or("")
                    .to_lowercase();
                let snippet = resp.text().into_owned();
                let lower = snippet.to_lowercase();
                let is_html_fallback =
                    ct.contains("text/html") && (lower.contains("<!doctype") || lower.contains("<html"));
                let matched_marker = markers.iter().any(|m| lower.contains(m));

                if matched_marker && (!is_html_fallback || path == "/phpinfo.php") {
                    findings.push(SecurityFinding {
                        layer: "sensitive_files".to_owned(),
                        severity: sev.to_owned(),
                        title: format!("Exposed sensitive path `{path}`"),
                        evidence: format!("GET {url} returned {} ({} bytes matched signature)", resp.status(), snippet.len()),
                        remediation: fix.to_owned(),
                        steps: vec![
                            format!("Segera blokir akses publik ke `{path}` pada konfigurasi web server atau hapus file jika tidak diperlukan."),
                            "Pastikan document root web server mengarah ke direktori `/public`, bukan root proyek.".to_owned(),
                            "Jika `.env` atau kredensial sempat terbuka, segera rotate seluruh password database dan APP_KEY.".to_owned(),
                        ],
                    });
                }
            }
        }
    }

    // 5. Mixed Content & 6. Frontend Libraries
    let mut detected_libraries: Vec<String> = Vec::new();
    if !html_body.is_empty() {
        let lower_html = html_body.to_lowercase();
        for tag in ["<script", "<link", "<img"] {
            let pattern = format!("{tag}");
            for segment in lower_html.split(&pattern).skip(1) {
                let end = segment.find('>').unwrap_or(segment.len().min(220));
                let attrs = &segment[..end];
                if attrs.contains("http://") {
                    let sev = if tag == "<script" { "high" } else { "low" };
                    findings.push(SecurityFinding {
                        layer: "mixed_content".to_owned(),
                        severity: sev.to_owned(),
                        title: format!("Mixed content in `{tag}>` over HTTP"),
                        evidence: format!("Found `http://` reference inside {tag} ...> on {https_url}"),
                        remediation: "Update asset URLs to `https://` or protocol-relative paths.".to_owned(),
                        steps: vec![
                            format!("Cari tag `{tag}` yang masih memakai URL `http://` di template/view HTML."),
                            "Ubah URL aset tersebut menjadi `https://` atau path relatif (`/assets/...`).".to_owned(),
                            "Rebuild/deploy ulang dan verifikasi tidak ada peringatan mixed content di browser."
                                .to_owned(),
                        ],
                    });
                    break;
                }
            }
        }

        for lib in ["jquery", "bootstrap", "vue", "react", "angular", "lodash"] {
            if lower_html.contains(lib) {
                detected_libraries.push(lib.to_owned());
            }
        }
    }

    findings.sort_by_key(|f| severity_rank(&f.severity));

    let layer_defs = [
        ("tls", "TLS & HTTPS", tls_unknown),
        ("headers", "Headers & Cookies", headers_unknown),
        ("dns", "DNS (SPF / DMARC / CAA)", dns_unknown),
        ("sensitive_files", "Sensitive Files", false),
        ("mixed_content", "Mixed Content", html_body.is_empty()),
        ("libraries", "Frontend Libraries", html_body.is_empty()),
    ];

    let mut layers = Vec::with_capacity(layer_defs.len());
    let mut total_deduction = 0i32;

    for (key, label, unknown) in layer_defs {
        let l_score = compute_layer_score(&findings, key);
        total_deduction += 100 - l_score;
        let count = findings.iter().filter(|f| f.layer == key).count();
        let summary = if unknown {
            "Layer could not be evaluated".to_owned()
        } else if count == 0 {
            if key == "libraries" && !detected_libraries.is_empty() {
                format!("Detected: {}", detected_libraries.join(", "))
            } else {
                "No issues detected".to_owned()
            }
        } else {
            format!("{count} finding(s)")
        };

        layers.push(LayerSummary {
            layer: key.to_owned(),
            label: label.to_owned(),
            score: l_score,
            status: layer_status(l_score, unknown).to_owned(),
            summary,
        });
    }

    let overall_score = (100 - total_deduction).clamp(0, 100);
    let band = if overall_score >= 90 {
        "Baik"
    } else if overall_score >= 70 {
        "Perlu perhatian"
    } else if overall_score >= 50 {
        "Berisiko"
    } else {
        "Kritis"
    };

    SecurityScanReport {
        domain: domain.to_owned(),
        resolved_ip,
        server_location,
        score: overall_score,
        band: band.to_owned(),
        duration_ms: started.elapsed().as_millis(),
        scanned_at: laravel::now().to_string(),
        layers,
        findings,
        detected_libraries,
    }
}

async fn query_doh(name: &str, record_type: &str) -> Option<Vec<String>> {
    let url = format!("https://cloudflare-dns.com/dns-query?name={name}&type={record_type}");
    let res = client::get(&url)
        .header("Accept", "application/dns-json")
        .timeout(3.seconds())
        .await
        .ok()?;
    if !res.status().is_success() {
        return None;
    }
    let body: serde_json::Value = res.json().ok()?;
    let answers = body["Answer"]
        .as_array()
        .map(|arr| {
            arr.iter()
                .filter_map(|item| item["data"].as_str().map(str::to_owned))
                .collect()
        })
        .unwrap_or_default();
    Some(answers)
}
