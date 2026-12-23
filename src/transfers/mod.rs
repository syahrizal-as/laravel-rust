use laravel::model::{create, update};
use laravel::time::{SignedDuration, Timestamp, civil::Date};
use serde::{Deserialize, Serialize};

use crate::models::{Server, TransferRun};
use crate::notifications;
use crate::ops::{run_sentinel_ops_raw, run_sentinel_ops_raw_with_input, sanitize_ops_output, validate_ops_identifier};
use crate::sanitization::sanitize_probe_text;

pub const CHANGE_REQUEST_KIND: &str = "transfer.move";
const DRY_RUN_VALID_HOURS: i64 = 24;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TransferSource {
    pub id: String,
    pub path: String,
    /// Remote ids this source may be sent to; empty means any allowlisted remote.
    #[serde(default)]
    pub remotes: Vec<String>,
    /// Added from JagaServer rather than the host's allowlist, so it can be removed here too.
    #[serde(default)]
    pub managed: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TransferRemote {
    pub id: String,
    pub target: String,
    #[serde(default)]
    pub client_id: Option<String>,
    #[serde(default)]
    pub managed: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TransferFileList {
    pub id: String,
    pub path: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct TransferCatalog {
    #[serde(default)]
    pub sources: Vec<TransferSource>,
    #[serde(default)]
    pub remotes: Vec<TransferRemote>,
    #[serde(default)]
    pub file_lists: Vec<TransferFileList>,
    #[serde(default)]
    pub source_roots: Vec<String>,
}

#[derive(Serialize)]
pub struct RemoteSettings<'a> {
    pub name: &'a str,
    pub folder: &'a str,
    pub client_id: &'a str,
    pub client_secret: &'a str,
    pub token: &'a str,
}

#[derive(Debug, Deserialize)]
pub struct SavedEntry {
    pub id: String,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct RemoteQuota {
    pub total: Option<i64>,
    pub free: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HostTransfer {
    pub status: String,
    #[serde(default)]
    pub run_id: Option<String>,
    #[serde(default)]
    pub mode: Option<String>,
    #[serde(default)]
    pub exit_code: Option<i32>,
    #[serde(default)]
    pub log_path: Option<String>,
    #[serde(default)]
    pub log: String,
    #[serde(default)]
    pub started_at: Option<Timestamp>,
    #[serde(default)]
    pub finished_at: Option<Timestamp>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TransferPlan {
    pub source_id: String,
    pub source_path: String,
    pub remote_id: String,
    pub remote_target: String,
    pub file_list_id: Option<String>,
    pub date_from: Option<Date>,
    pub date_to: Option<Date>,
}

impl TransferPlan {
    /// Matches the caller's choices against the host's allowlist.
    pub fn resolve(
        catalog: &TransferCatalog,
        source_id: &str,
        remote_id: &str,
        file_list_id: Option<&str>,
        date_from: Option<Date>,
        date_to: Option<Date>,
    ) -> Result<Self, String> {
        let source = catalog
            .sources
            .iter()
            .find(|s| s.id == source_id)
            .ok_or("Folder sumber tidak terdaftar di allowlist host target.")?;
        let remote = catalog
            .remotes
            .iter()
            .find(|r| r.id == remote_id)
            .ok_or("Remote tujuan tidak terdaftar di allowlist host target.")?;
        if !source.remotes.is_empty() && !source.remotes.contains(&remote.id) {
            return Err(format!(
                "Remote `{}` tidak diizinkan untuk sumber `{}`.",
                remote.id, source.id
            ));
        }

        let file_list_id = file_list_id.map(str::trim).filter(|id| !id.is_empty());
        if let Some(id) = file_list_id {
            if !catalog.file_lists.iter().any(|l| l.id == id) {
                return Err("Daftar file tidak terdaftar di allowlist host target.".to_owned());
            }
            if date_from.is_some() || date_to.is_some() {
                return Err(
                    "Daftar file dan rentang tanggal tidak bisa dipakai bersamaan (batasan rclone).".to_owned(),
                );
            }
        }
        if let (Some(from), Some(to)) = (date_from, date_to)
            && from > to
        {
            return Err("Tanggal awal tidak boleh setelah tanggal akhir.".to_owned());
        }

        Ok(Self {
            source_id: source.id.clone(),
            source_path: source.path.clone(),
            remote_id: remote.id.clone(),
            remote_target: remote.target.clone(),
            file_list_id: file_list_id.map(str::to_owned),
            date_from,
            date_to,
        })
    }

    fn of_run(run: &TransferRun) -> Self {
        Self {
            source_id: run.source_id.clone(),
            source_path: run.source_path.clone(),
            remote_id: run.remote_id.clone(),
            remote_target: run.remote_target.clone(),
            file_list_id: run.file_list_id.clone(),
            date_from: run.date_from,
            date_to: run.date_to,
        }
    }

    pub fn filter_label(&self) -> String {
        match (&self.file_list_id, self.date_from, self.date_to) {
            (Some(list), _, _) => format!("daftar file `{list}`"),
            (None, Some(from), Some(to)) => format!("file bertanggal {from} s.d. {to}"),
            (None, Some(from), None) => format!("file sejak {from}"),
            (None, None, Some(to)) => format!("file sampai {to}"),
            (None, None, None) => "SEMUA file di folder".to_owned(),
        }
    }

    fn start_command(&self, mode: &str) -> String {
        let date = |d: Option<Date>| d.map_or_else(|| "-".to_owned(), |d| d.to_string());
        format!(
            "transfer start {} {} {} {} {} {mode}",
            self.source_id,
            self.remote_id,
            self.file_list_id.as_deref().unwrap_or("-"),
            date(self.date_from),
            date(self.date_to),
        )
    }
}

async fn call_helper<T: serde::de::DeserializeOwned>(server: &Server, command: &str) -> Result<T, String> {
    let raw = run_sentinel_ops_raw(server, command).await?;
    parse_helper_reply(&raw)
}

pub fn parse_helper_reply<T: serde::de::DeserializeOwned>(raw: &str) -> Result<T, String> {
    let malformed = |err: serde_json::Error| {
        format!(
            "Balasan sentinel-transfer tidak valid: {err} ({})",
            sanitize_probe_text(raw, 256, 3)
        )
    };

    let reply: serde_json::Value = serde_json::from_str(raw).map_err(malformed)?;
    if reply["ok"] != true {
        return Err(reply["error"]
            .as_str()
            .unwrap_or("sentinel-transfer mengembalikan ok=false.")
            .to_owned());
    }
    serde_json::from_value(reply).map_err(malformed)
}

pub async fn list_catalog(server: &Server) -> Result<TransferCatalog, String> {
    call_helper(server, "transfer list").await
}

async fn send_to_helper(server: &Server, command: &str, body: &impl Serialize) -> Result<SavedEntry, String> {
    let body = serde_json::to_string(body).map_err(|err| err.to_string())?;
    let raw = run_sentinel_ops_raw_with_input(server, command, &body).await?;
    parse_helper_reply(&raw)
}

pub async fn save_source(server: &Server, path: &str) -> Result<SavedEntry, String> {
    send_to_helper(server, "transfer source-save", &serde_json::json!({ "path": path })).await
}

pub async fn delete_source(server: &Server, source_id: &str) -> Result<SavedEntry, String> {
    let id = validate_ops_identifier(source_id)?;
    call_helper(server, &format!("transfer source-delete {id}")).await
}

pub async fn save_remote(server: &Server, settings: &RemoteSettings<'_>) -> Result<SavedEntry, String> {
    send_to_helper(server, "transfer remote-save", settings).await
}

pub async fn delete_remote(server: &Server, remote_id: &str) -> Result<SavedEntry, String> {
    let id = validate_ops_identifier(remote_id)?;
    call_helper(server, &format!("transfer remote-delete {id}")).await
}

pub async fn check_remote(server: &Server, remote_id: &str) -> Result<RemoteQuota, String> {
    let id = validate_ops_identifier(remote_id)?;
    call_helper(server, &format!("transfer remote-check {id}"))
        .await
        .map_err(|err| sanitize_ops_output(&err))
}

pub async fn stop_transfer(server: &Server) -> Result<HostTransfer, String> {
    call_helper(server, "transfer stop").await
}

pub async fn start_transfer(
    server: &Server,
    user_id: Option<i64>,
    plan: &TransferPlan,
    mode: &str,
) -> laravel::Result<Result<TransferRun, String>> {
    let host: HostTransfer = match call_helper(server, &plan.start_command(mode)).await {
        Ok(host) => host,
        Err(err) => return Ok(Err(err)),
    };
    let Some(run_id) = host.run_id.clone() else {
        return Ok(Err("sentinel-transfer tidak mengembalikan run_id.".to_owned()));
    };

    let run = create!(TransferRun {
        server_id: server.id,
        user_id,
        run_id,
        mode: mode.to_owned(),
        source_id: plan.source_id.clone(),
        source_path: plan.source_path.clone(),
        remote_id: plan.remote_id.clone(),
        remote_target: plan.remote_target.clone(),
        file_list_id: plan.file_list_id.clone(),
        date_from: plan.date_from,
        date_to: plan.date_to,
        status: "running",
        exit_code: None,
        log_tail: None,
        started_at: laravel::now(),
        finished_at: None,
    })
    .await?;
    Ok(Ok(run))
}

/// A move is only offered after a successful dry-run of exactly the same plan.
pub async fn has_recent_dry_run(server_id: i64, plan: &TransferPlan) -> laravel::Result<bool> {
    let cutoff: Timestamp = (laravel::now() - SignedDuration::from_hours(DRY_RUN_VALID_HOURS)).into();
    let dry_runs = TransferRun::query()
        .filter(
            TransferRun::server_id.eq(server_id)
                & TransferRun::mode.eq("dry-run")
                & TransferRun::status.eq("ok")
                & TransferRun::started_at.gt(cutoff),
        )
        .get()
        .await?;
    Ok(dry_runs.iter().any(|run| TransferPlan::of_run(run) == *plan))
}

/// Fetches the host's current transfer and closes any recorded run it shows as finished.
pub async fn sync_transfers(server: &Server) -> laravel::Result<Result<HostTransfer, String>> {
    // Read before asking the host, so a run started meanwhile is never mistaken for a lost one.
    let running = TransferRun::query()
        .filter(TransferRun::server_id.eq(server.id) & TransferRun::status.eq("running"))
        .get()
        .await?;

    let mut host: HostTransfer = match call_helper(server, "transfer status").await {
        Ok(host) => host,
        Err(err) => return Ok(Err(err)),
    };
    host.log = sanitize_ops_output(&host.log);

    for run in running {
        record_outcome(server, run, &host).await?;
    }
    Ok(Ok(host))
}

pub async fn record_outcome(server: &Server, run: TransferRun, host: &HostTransfer) -> laravel::Result<()> {
    let is_current = host.run_id.as_deref() == Some(run.run_id.as_str());
    if is_current && host.status == "running" {
        return Ok(());
    }

    let (status, exit_code, log_tail, finished_at) = if is_current {
        (
            host.status.as_str(),
            host.exit_code,
            Some(host.log.clone()),
            host.finished_at,
        )
    } else {
        ("interrupted", None, None, None)
    };

    // The page poll and the scheduler can both see the end of a run; only one may announce it.
    let closed = update!(TransferRun::query().filter(TransferRun::id.eq(run.id) & TransferRun::status.eq("running")) {
        status: status.to_owned(),
        exit_code: exit_code,
        log_tail: log_tail,
        finished_at: Some(finished_at.unwrap_or_else(|| laravel::now().into())),
    })
    .await?;

    if closed > 0 && run.mode == "move" {
        let icon = if status == "ok" { "✅" } else { "❌" };
        let _ = notifications::send_test_message(&format!(
            "{icon} Pindah file {}: {}\n{} → {}",
            status.to_uppercase(),
            server.label,
            run.source_path,
            run.remote_target
        ))
        .await;
    }
    Ok(())
}
