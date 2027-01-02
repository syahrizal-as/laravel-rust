use std::collections::HashMap;
use std::io::Read;

use laravel::auth::Authenticated;
use laravel::inertia::{self, Page, props};
use laravel::model::{create, update};
use laravel::prelude::*;
use laravel::time::SignedDuration;
use laravel::validation::{ValidRequest, invalid};
use serde::Serialize;
use sha2::{Digest, Sha256};

use crate::geoip;
use crate::http::handlers::server_probes::{ensure_default_checks_for_server, sync_default_checks_for_collector};
use crate::models::{
    Alert, AuditLog, CheckDefinition, DomainEvent, DomainLogSummary, Endpoint, IngestToken, MaintenanceWindow,
    ProbeResult, Server, ServerCheck, ServerPolicy, ServerPort, User,
};
use crate::probes::s3::{parse_s3_config_str, validate_endpoint_hostname};
use crate::probes::ssh::{DEFAULT_SSH_PORT, resolve_ssh_target};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DomainCardSummary {
    pub domain: String,
    pub source: String,
    pub window_start: laravel::time::Timestamp,
    pub window_seconds: i32,
    pub requests: i32,
    pub status_2xx: i32,
    pub status_3xx: i32,
    pub status_4xx: i32,
    pub status_5xx: i32,
    pub login_paths: serde_json::Value,
    pub top_paths: serde_json::Value,
    pub top_errors: serde_json::Value,
    pub parse_errors: i32,
    pub collected_at: laravel::time::Timestamp,
    pub sparkline_24h: Vec<i32>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IngestTokenSummary {
    pub id: i64,
    pub name: String,
    pub last_used_at: Option<laravel::time::Timestamp>,
    pub revoked_at: Option<laravel::time::Timestamp>,
    pub created_at: laravel::time::Timestamp,
}

#[laravel::input]
#[validate(anyone)]
pub struct NewIngestTokenInput {
    #[validate(required, max_length(100))]
    pub name: String,
}

#[laravel::query]
pub struct ServerFilters {
    pub lifecycle: Option<String>,
    pub q: Option<String>,
    pub collector_type: Option<String>,
}

pub fn normalize_collector_filter(raw: Option<&str>) -> Option<&'static str> {
    match raw.map(str::trim) {
        Some("ssh") => Some("ssh"),
        Some("s3") => Some("s3"),
        Some("http_only") => Some("http_only"),
        _ => None,
    }
}

#[laravel::input]
#[validate(anyone)]
pub struct NewServerInput {
    #[validate(required, max_length(100), unique(Server::label))]
    pub label: String,
    #[validate(required, max_length(255))]
    pub hostname: String,
    #[validate(required, max_length(64))]
    pub provider: String,
    #[validate(required, one_of(["production", "staging", "development"]))]
    pub environment: String,
    #[validate(required, one_of(["active", "maintenance", "retired", "unknown"]))]
    pub lifecycle_status: String,
    #[validate(required, max_length(64))]
    pub timezone: String,
    pub owner_team: Option<String>,
    #[validate(required, one_of(["ssh", "http_only", "s3"]))]
    pub collector_type: String,
    pub secret_reference: Option<String>,
    pub s3_config: Option<serde_json::Value>,
    #[validate(min_value(1), max_value(65535))]
    pub ssh_port: Option<i32>,
    #[validate(regex(r"\A[a-z_][a-z0-9_-]{0,31}\z"))]
    pub ssh_user: Option<String>,
    #[serde(default)]
    pub public_domains: Vec<String>,
    #[serde(default)]
    pub tags: Vec<String>,
}

#[laravel::input]
#[validate(anyone)]
pub struct UpdateServerInput {
    #[validate(max_length(100))]
    pub label: Option<String>,
    #[validate(required, max_length(255))]
    pub hostname: String,
    #[validate(required, max_length(64))]
    pub provider: String,
    #[validate(required, one_of(["production", "staging", "development"]))]
    pub environment: String,
    #[validate(required, one_of(["active", "maintenance", "retired", "unknown"]))]
    pub lifecycle_status: String,
    #[validate(required, max_length(64))]
    pub timezone: String,
    pub owner_team: Option<String>,
    #[validate(required, one_of(["ssh", "http_only", "s3"]))]
    pub collector_type: String,
    pub secret_reference: Option<String>,
    pub s3_config: Option<serde_json::Value>,
    #[validate(min_value(1), max_value(65535))]
    pub ssh_port: Option<i32>,
    #[validate(regex(r"\A[a-z_][a-z0-9_-]{0,31}\z"))]
    pub ssh_user: Option<String>,
    #[serde(default)]
    pub public_domains: Vec<String>,
    #[serde(default)]
    pub tags: Vec<String>,
}

#[laravel::input]
#[validate(anyone)]
pub struct DeleteServerInput {
    #[validate(required)]
    pub confirm_label: String,
}

pub async fn index(
    Authenticated(user): Authenticated<User>,
    Query(filters): Query<ServerFilters>,
) -> laravel::Result<Page> {
    user.authorize(ServerPolicy::view_any, ()).await?;

    let mut query = Server::query().order_by(Server::label.asc());

    if let Some(lifecycle) = filters.lifecycle.as_deref().filter(|s| !s.is_empty()) {
        query = query.filter(Server::lifecycle_status.eq(lifecycle));
    }

    if let Some(search) = filters.q.as_deref().filter(|s| !s.trim().is_empty()) {
        let pattern = format!("%{}%", search.trim());
        query = query.filter(Server::label.like(&pattern) | Server::hostname.like(&pattern));
    }

    if let Some(collector_type) = normalize_collector_filter(filters.collector_type.as_deref()) {
        query = query.filter(Server::collector_type.eq(collector_type));
    }

    let mut servers = query.get().await?;
    if let Some(workspace_ids) = user.filter_server_ids().await? {
        servers.retain(|s| workspace_ids.contains(&s.id));
    }
    let can_manage = user.has_permission("servers.manage").await?;

    Ok(inertia::render(
        "Servers/Index",
        props! {
            servers,
            filters => serde_json::json!({
                "lifecycle": filters.lifecycle,
                "q": filters.q,
                "collector_type": filters.collector_type,
            }),
            canManage => can_manage,
        },
    ))
}

pub async fn show(Authenticated(user): Authenticated<User>, server: Server) -> laravel::Result<Page> {
    user.authorize(ServerPolicy::view, &server).await?;

    let endpoints = Endpoint::query()
        .filter(Endpoint::server_id.eq(server.id))
        .order_by(Endpoint::id.asc())
        .get()
        .await?;

    let maintenance_windows = MaintenanceWindow::query()
        .filter(MaintenanceWindow::server_id.eq(server.id))
        .order_by(MaintenanceWindow::starts_at.desc())
        .get()
        .await?;

    let server_ports = ServerPort::query()
        .filter(ServerPort::server_id.eq(server.id))
        .order_by(ServerPort::port.asc())
        .get()
        .await?;

    let recent_probes = ProbeResult::query()
        .filter(ProbeResult::server_id.eq(server.id))
        .order_by(ProbeResult::observed_at.desc())
        .limit(24)
        .get()
        .await?;

    let latest_ssh_probe = recent_probes
        .iter()
        .find(|p| p.metrics.get("memory").is_some() || p.metrics.get("load_avg").is_some())
        .cloned();

    let open_alerts = Alert::query()
        .filter(Alert::server_id.eq(server.id) & Alert::state.ne("resolved") & Alert::state.ne("suppressed"))
        .order_by(Alert::last_seen_at.desc())
        .get()
        .await?;

    let can_manage = user.has_permission("servers.manage").await?;
    let can_manage_maintenance = user.has_permission("maintenance.manage").await?;
    let (ssh_port, ssh_user) = resolve_ssh_target(&server).await;

    let mut all_ips: Vec<String> = vec![server.hostname.clone()];
    if let Some(ref probe) = latest_ssh_probe {
        if let Some(arr) = probe.metrics["fail2ban"]["banned_ips"].as_array() {
            all_ips.extend(arr.iter().filter_map(|v| v.as_str().map(str::to_owned)));
        }
        if let Some(arr) = probe.metrics["ssh_auth_summary"]["accepted_sources"].as_array() {
            all_ips.extend(arr.iter().filter_map(|v| v.as_str().map(str::to_owned)));
        }
        if let Some(arr) = probe.metrics["ssh_auth_summary"]["failed_sources"].as_array() {
            all_ips.extend(arr.iter().filter_map(|v| v["ip"].as_str().map(str::to_owned)));
        }
    }
    let ip_geo = geoip::resolve_many(all_ips).await;

    let cutoff_24h: laravel::time::Timestamp = (laravel::now() - SignedDuration::from_hours(24)).into();
    let domain_rows = DomainLogSummary::query()
        .filter(DomainLogSummary::server_id.eq(server.id) & DomainLogSummary::collected_at.ge(cutoff_24h))
        .order_by(DomainLogSummary::collected_at.desc())
        .limit(500)
        .get()
        .await?;

    let mut by_domain: HashMap<String, Vec<DomainLogSummary>> = HashMap::new();
    for row in domain_rows {
        by_domain.entry(row.domain.clone()).or_default().push(row);
    }

    let mut domain_summaries: Vec<DomainCardSummary> = by_domain
        .into_values()
        .filter_map(|mut rows| {
            rows.sort_by_key(|row| std::cmp::Reverse(row.collected_at));
            let latest = rows.first()?.clone();
            let sparkline_24h: Vec<i32> = rows.iter().take(24).rev().map(|r| r.requests).collect();
            Some(DomainCardSummary {
                domain: latest.domain,
                source: latest.source,
                window_start: latest.window_start,
                window_seconds: latest.window_seconds,
                requests: latest.requests,
                status_2xx: latest.status_2xx,
                status_3xx: latest.status_3xx,
                status_4xx: latest.status_4xx,
                status_5xx: latest.status_5xx,
                login_paths: latest.login_paths,
                top_paths: latest.top_paths,
                top_errors: latest.top_errors,
                parse_errors: latest.parse_errors,
                collected_at: latest.collected_at,
                sparkline_24h,
            })
        })
        .collect();
    domain_summaries.sort_by(|a, b| b.status_5xx.cmp(&a.status_5xx).then_with(|| a.domain.cmp(&b.domain)));

    let ingest_tokens: Vec<IngestTokenSummary> = IngestToken::query()
        .filter(IngestToken::server_id.eq(server.id))
        .order_by(IngestToken::created_at.desc())
        .get()
        .await?
        .into_iter()
        .map(|t| IngestTokenSummary {
            id: t.id,
            name: t.name,
            last_used_at: t.last_used_at,
            revoked_at: t.revoked_at,
            created_at: t.created_at,
        })
        .collect();

    Ok(inertia::render(
        "Servers/Show",
        props! {
            server,
            endpoints,
            serverPorts => server_ports,
            maintenanceWindows => maintenance_windows,
            recentProbes => recent_probes,
            latestSshProbe => latest_ssh_probe,
            openAlerts => open_alerts,
            domainSummaries => domain_summaries,
            ingestTokens => ingest_tokens,
            sshPort => ssh_port,
            sshUser => ssh_user,
            ipGeo => ip_geo,
            canManage => can_manage,
            canManageMaintenance => can_manage_maintenance,
        },
    ))
}

pub async fn show_domain(
    Authenticated(user): Authenticated<User>,
    Params((server_id, domain)): Params<(i64, String)>,
) -> laravel::Result<Page> {
    let server = Server::find(server_id).await?.or_abort(404)?;
    user.authorize(ServerPolicy::view, &server).await?;

    let cutoff_24h: laravel::time::Timestamp = (laravel::now() - SignedDuration::from_hours(24)).into();
    let summaries = DomainLogSummary::query()
        .filter(
            DomainLogSummary::server_id.eq(server.id)
                & DomainLogSummary::domain.eq(domain.as_str())
                & DomainLogSummary::collected_at.ge(cutoff_24h),
        )
        .order_by(DomainLogSummary::window_start.desc())
        .limit(200)
        .get()
        .await?;

    let events = DomainEvent::query()
        .filter(DomainEvent::server_id.eq(server.id) & DomainEvent::domain.eq(domain.as_str()))
        .order_by(DomainEvent::occurred_at.desc())
        .limit(200)
        .get()
        .await?;

    Ok(inertia::render(
        "Servers/DomainShow",
        props! {
            server,
            domain,
            summaries,
            events,
        },
    ))
}

pub async fn store_ingest_token(
    Authenticated(user): Authenticated<User>,
    server: Server,
    session: Session,
    input: ValidRequest<NewIngestTokenInput>,
) -> laravel::Result<Redirect> {
    user.authorize(ServerPolicy::update, &server).await?;

    let mut buf = [0u8; 24];
    if let Ok(mut f) = std::fs::File::open("/dev/urandom") {
        let _ = f.read_exact(&mut buf);
    }
    let raw_secret: String = buf.iter().map(|b| format!("{b:02x}")).collect();
    let secret_hash = hex::encode(Sha256::digest(raw_secret.as_bytes()));
    let name = input.name.trim().to_owned();

    let token = create!(IngestToken {
        server_id: server.id,
        name: name.clone(),
        secret_hash,
        scopes: serde_json::json!(["events"]),
        last_used_at: None,
        revoked_at: None,
        created_at: laravel::now(),
    })
    .await?;

    AuditLog::record(
        Some(user.id),
        "ingest_token.created",
        "ingest_token",
        Some(token.id.to_string()),
        Some(serde_json::json!({ "server_id": server.id, "name": name })),
        Some(input.request().ip().to_string()),
    )
    .await?;

    session.flash(
        "status",
        format!("Token `{name}` dibuat. Simpan JAGA_INGEST_SECRET ini (hanya tampil sekali): {raw_secret}"),
    );
    Ok(Redirect::back())
}

pub async fn revoke_ingest_token(
    Authenticated(user): Authenticated<User>,
    Params((server_id, token_id)): Params<(i64, i64)>,
    session: Session,
    req: Request,
) -> laravel::Result<Redirect> {
    let server = Server::find(server_id).await?.or_abort(404)?;
    user.authorize(ServerPolicy::update, &server).await?;

    let mut token = IngestToken::find(token_id).await?.or_abort(404)?;
    if token.server_id != server.id {
        return Err(laravel::abort(404));
    }

    let token_name = token.name.clone();
    update!(token {
        revoked_at: Some(laravel::now()),
    })
    .await?;

    AuditLog::record(
        Some(user.id),
        "ingest_token.revoked",
        "ingest_token",
        Some(token_id.to_string()),
        Some(serde_json::json!({ "server_id": server.id, "name": token_name })),
        Some(req.ip().to_string()),
    )
    .await?;

    session.flash("status", format!("Token `{token_name}` berhasil dicabut."));
    Ok(Redirect::back())
}

pub async fn store(
    Authenticated(user): Authenticated<User>,
    input: ValidRequest<NewServerInput>,
) -> laravel::Result<Redirect> {
    user.authorize(ServerPolicy::create, ()).await?;

    if let Some(ref secret_ref) = input.secret_reference {
        reject_raw_secret(secret_ref)?;
    }
    if input.collector_type == "ssh" && input.secret_reference.as_deref().is_none_or(|s| s.trim().is_empty()) {
        invalid!(
            secret_reference => "Secret reference (file://) wajib diisi untuk collector SSH, atau pilih http_only bila server tidak dipantau lewat SSH."
        );
    }

    let s3_config = validate_s3_server_inputs(
        &input.collector_type,
        &input.hostname,
        input.secret_reference.as_deref(),
        input.s3_config.as_ref(),
    )?;

    let ip = input.request().ip().to_string();
    let server = create!(Server {
        label: input.label.trim().to_owned(),
        hostname: input.hostname.trim().to_owned(),
        provider: input.provider.trim().to_owned(),
        environment: input.environment.clone(),
        lifecycle_status: input.lifecycle_status.clone(),
        timezone: input.timezone.trim().to_owned(),
        owner_team: input.owner_team.clone(),
        public_domains: serde_json::json!(input.public_domains),
        collector_type: input.collector_type.clone(),
        secret_reference: input.secret_reference.clone(),
        s3_config,
        tags: serde_json::json!(input.tags),
    })
    .await?;

    ensure_default_checks_for_server(&server).await?;
    if server.collector_type == "ssh" {
        set_ssh_target_for_server(&server, input.ssh_port, input.ssh_user.as_deref()).await?;
    }

    let mut audit_fields = serde_json::json!({
        "label": server.label,
        "hostname": server.hostname,
        "lifecycle_status": server.lifecycle_status,
        "collector_type": server.collector_type,
    });
    if server.collector_type == "s3" {
        audit_fields["s3_bucket"] = server.s3_config["bucket"].clone();
        audit_fields["s3_region"] = server.s3_config["region"].clone();
        audit_fields["s3_prefix"] = server.s3_config["prefix"].clone();
    }

    AuditLog::record(
        Some(user.id),
        "server.created",
        "server",
        Some(server.id.to_string()),
        Some(audit_fields),
        Some(ip),
    )
    .await?;

    Ok(redirect!(show, &server))
}

pub async fn update(
    Authenticated(user): Authenticated<User>,
    mut server: Server,
    session: Session,
    input: ValidRequest<UpdateServerInput>,
) -> laravel::Result<Redirect> {
    user.authorize(ServerPolicy::update, &server).await?;

    if let Some(ref secret_ref) = input.secret_reference {
        reject_raw_secret(secret_ref)?;
    }

    let s3_config = validate_s3_server_inputs(
        &input.collector_type,
        &input.hostname,
        input.secret_reference.as_deref(),
        input.s3_config.as_ref(),
    )?;

    let ip = input.request().ip().to_string();
    let previous_status = server.lifecycle_status.clone();
    let previous_collector = server.collector_type.clone();

    let next_label = match input.label.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(lbl) if lbl != server.label => {
            if Server::query()
                .filter(Server::label.eq(lbl) & Server::id.ne(server.id))
                .first()
                .await?
                .is_some()
            {
                invalid!(label => "Server label is already taken by another server.");
            }
            lbl.to_owned()
        }
        _ => server.label.clone(),
    };

    update!(server {
        label: next_label,
        hostname: input.hostname.trim().to_owned(),
        provider: input.provider.trim().to_owned(),
        environment: input.environment.clone(),
        lifecycle_status: input.lifecycle_status.clone(),
        timezone: input.timezone.trim().to_owned(),
        owner_team: input.owner_team.clone(),
        public_domains: serde_json::json!(input.public_domains),
        collector_type: input.collector_type.clone(),
        secret_reference: input.secret_reference.clone(),
        s3_config,
        tags: serde_json::json!(input.tags),
    })
    .await?;

    if previous_collector != server.collector_type {
        sync_default_checks_for_collector(&server).await?;
    }

    if server.collector_type == "ssh" {
        ensure_default_checks_for_server(&server).await?;
        set_ssh_target_for_server(&server, input.ssh_port, input.ssh_user.as_deref()).await?;
    }

    let mut audit_fields = serde_json::json!({
        "label": server.label,
        "previous_lifecycle_status": previous_status,
        "lifecycle_status": server.lifecycle_status,
        "collector_type": server.collector_type,
    });
    if server.collector_type == "s3" {
        audit_fields["s3_bucket"] = server.s3_config["bucket"].clone();
        audit_fields["s3_region"] = server.s3_config["region"].clone();
        audit_fields["s3_prefix"] = server.s3_config["prefix"].clone();
    }

    AuditLog::record(
        Some(user.id),
        "server.updated",
        "server",
        Some(server.id.to_string()),
        Some(audit_fields),
        Some(ip),
    )
    .await?;

    session.flash("status", format!("Server `{}` berhasil diperbarui.", server.label));
    Ok(Redirect::back())
}

pub async fn destroy(
    Authenticated(user): Authenticated<User>,
    server: Server,
    session: Session,
    input: ValidRequest<DeleteServerInput>,
) -> laravel::Result<Redirect> {
    user.authorize(ServerPolicy::delete, &server).await?;

    if input.confirm_label.trim() != server.label {
        invalid!(confirm_label => "Ketik label server persis sama untuk konfirmasi penghapusan.");
    }

    let ip = input.request().ip().to_string();
    let server_id = server.id;
    let label = server.label.clone();
    let audit_fields = serde_json::json!({
        "label": server.label,
        "hostname": server.hostname,
        "collector_type": server.collector_type,
        "lifecycle_status": server.lifecycle_status,
    });

    server.delete().await?;

    AuditLog::record(
        Some(user.id),
        "server.deleted",
        "server",
        Some(server_id.to_string()),
        Some(audit_fields),
        Some(ip),
    )
    .await?;

    session.flash(
        "status",
        format!("Server `{label}` beserta seluruh data monitoring-nya telah dihapus."),
    );
    Ok(redirect!(index))
}

fn validate_s3_server_inputs(
    collector_type: &str,
    hostname: &str,
    secret_reference: Option<&str>,
    raw_s3_config: Option<&serde_json::Value>,
) -> laravel::Result<serde_json::Value> {
    if collector_type != "s3" {
        return Ok(serde_json::json!({}));
    }

    let allow_private = std::env::var("S3_ALLOW_PRIVATE_ENDPOINTS")
        .map(|v| v == "true" || v == "1")
        .unwrap_or(false);

    if let Err(msg) = validate_endpoint_hostname(hostname, allow_private) {
        invalid!(hostname => msg);
    }

    let has_secret = secret_reference.map(str::trim).is_some_and(|s| !s.is_empty());
    if !has_secret {
        invalid!(
            secret_reference => "Secret reference (file://) wajib diisi untuk collector S3."
        );
    }

    let Some(cfg_val) = raw_s3_config else {
        invalid!(s3_config => "Konfigurasi s3_config wajib diisi untuk collector S3.");
    };

    match parse_s3_config_str(cfg_val) {
        Ok(parsed) => Ok(serde_json::to_value(parsed).unwrap_or_else(|_| serde_json::json!({}))),
        Err(msg) => invalid!(s3_config => msg),
    }
}

fn reject_raw_secret(secret_ref: &str) -> laravel::Result<()> {
    let trimmed = secret_ref.trim();
    if trimmed.is_empty() {
        return Ok(());
    }
    if trimmed.contains("-----BEGIN") || trimmed.contains('\n') {
        invalid!(
            secret_reference => "Store a secret reference path (e.g. file:///run/secrets/...), never a raw key."
        );
    }
    if !trimmed.starts_with("file://") {
        invalid!(
            secret_reference => "Secret reference must start with file:// (e.g. file:///home/jagaserver/.ssh/id_ed25519)."
        );
    }

    Ok(())
}

async fn find_check_by_code(server: &Server, code: &str) -> laravel::Result<Option<ServerCheck>> {
    let Some(def) = CheckDefinition::query()
        .filter(CheckDefinition::code.eq(code))
        .first()
        .await?
    else {
        return Ok(None);
    };

    ServerCheck::query()
        .filter(ServerCheck::server_id.eq(server.id) & ServerCheck::check_definition_id.eq(def.id))
        .first()
        .await
}

async fn set_ssh_target_for_server(server: &Server, port: Option<i32>, user: Option<&str>) -> laravel::Result<()> {
    let Some(mut check) = find_check_by_code(server, "ssh_host_snapshot").await? else {
        return Ok(());
    };

    let mut config = check.config.as_object().cloned().unwrap_or_default();
    if let Some(port) = port {
        config.insert("ssh_port".to_owned(), serde_json::json!(port));
    }
    match user.map(str::trim).filter(|u| !u.is_empty()) {
        Some(user) => {
            config.insert("ssh_user".to_owned(), serde_json::json!(user));
        }
        None => {
            config.remove("ssh_user");
        }
    }
    let effective_port = config
        .get("ssh_port")
        .and_then(|v| v.as_i64())
        .unwrap_or(i64::from(DEFAULT_SSH_PORT));
    update!(check {
        config: serde_json::Value::Object(config),
    })
    .await?;

    if let Some(mut tcp_check) = find_check_by_code(server, "tcp_reachability").await? {
        let mut config = tcp_check.config.as_object().cloned().unwrap_or_default();
        config.insert("port".to_owned(), serde_json::json!(effective_port));
        update!(tcp_check {
            config: serde_json::Value::Object(config),
        })
        .await?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn collector_filter_accepts_known_types_and_ignores_invalid() {
        assert_eq!(normalize_collector_filter(Some("s3")), Some("s3"));
        assert_eq!(normalize_collector_filter(Some("ssh")), Some("ssh"));
        assert_eq!(normalize_collector_filter(Some("http_only")), Some("http_only"));
        assert_eq!(normalize_collector_filter(Some("invalid")), None);
        assert_eq!(normalize_collector_filter(Some("")), None);
        assert_eq!(normalize_collector_filter(None), None);
    }
}
