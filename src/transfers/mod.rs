use std::collections::HashMap;

use laravel::cache;
use laravel::model::{create, row, update};
use laravel::time::{SignedDuration, Timestamp, civil::Date};
use serde::{Deserialize, Serialize};

use crate::models::{Server, TransferFile, TransferRun};
use crate::notifications;
use crate::ops::{run_sentinel_ops_raw, run_sentinel_ops_raw_with_input, sanitize_ops_output, validate_ops_identifier};
use crate::sanitization::sanitize_probe_text;

pub const CHANGE_REQUEST_KIND: &str = "transfer.move";
const DRY_RUN_VALID_HOURS: i64 = 24;
const FILE_INSERT_BATCH: usize = 1000;
const SOURCE_ACCESS_CACHE: SignedDuration = SignedDuration::from_secs(30);
const REMOTE_VALID_CACHE: SignedDuration = SignedDuration::from_hours(30 * 24);
/// Shorter, so an account that only had a bad moment becomes selectable again by itself.
const REMOTE_INVALID_CACHE: SignedDuration = SignedDuration::from_hours(24);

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

impl TransferCatalog {
    /// The helper overwrites an account saved under an existing name, so a new one is refused here.
    /// Case is ignored because `Arsip` next to `arsip` is too easy to mix up as a destination.
    pub fn ensure_remote_name_is_free(&self, name: &str) -> Result<(), String> {
        match self.remotes.iter().find(|r| r.id.eq_ignore_ascii_case(name)) {
            Some(taken) => Err(format!(
                "Nama remote `{}` sudah dipakai di server ini. Pakai nama lain, atau tekan Ubah pada akun itu.",
                taken.id
            )),
            None => Ok(()),
        }
    }

    pub fn ensure_remote_is_editable(&self, remote_id: &str) -> Result<(), String> {
        match self.remotes.iter().find(|r| r.id == remote_id) {
            Some(remote) if remote.managed => Ok(()),
            Some(_) => Err("Akun ini berasal dari allowlist server, jadi hanya bisa diubah di server.".to_owned()),
            None => Err("Akun ini sudah tidak ada di server. Muat ulang halaman.".to_owned()),
        }
    }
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

/// The last answer Google gave for an account.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RemoteCheck {
    pub ok: bool,
    pub free: Option<i64>,
    pub error: Option<String>,
    pub checked_at: Timestamp,
}

impl RemoteCheck {
    /// `None` when the host never got to ask Google, which says nothing about the account.
    pub fn from_reply(reply: &Result<RemoteQuota, String>) -> Option<Self> {
        let (free, error) = match reply {
            Ok(quota) => (quota.free, None),
            Err(err) if err.starts_with("rclone: ") => (None, Some(err.clone())),
            Err(_) => return None,
        };
        Some(Self {
            ok: error.is_none(),
            free,
            error,
            checked_at: laravel::now().into(),
        })
    }
}

/// What a run with the same filters would move, counted by the host without touching any file.
#[derive(Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct TransferPreview {
    pub file_count: u64,
    pub total_size_bytes: i64,
    /// Kept as rclone prints them: the host's own offset decides which day a date filter puts a file in.
    pub oldest_modtime: Option<String>,
    pub newest_modtime: Option<String>,
}

/// Whether the source's `run_as` user may delete what a move copies: without write access to the
/// folders holding the files, rclone copies everything and then fails on every delete.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SourceAccess {
    pub writable: bool,
    pub run_as: String,
    pub path: String,
    #[serde(default)]
    pub blocked_path: Option<String>,
    #[serde(default)]
    pub owner: Option<String>,
    #[serde(default)]
    pub group: Option<String>,
    #[serde(default)]
    pub fix: Option<String>,
}

impl SourceAccess {
    /// Why a move from this source must not start yet, or `None` when it may.
    pub fn move_blocker(&self) -> Option<String> {
        if self.writable {
            return None;
        }
        let blocked = self.blocked_path.as_deref().unwrap_or(&self.path);
        let owner = match (&self.owner, &self.group) {
            (Some(owner), Some(group)) => format!("{owner}:{group}"),
            _ => "user lain".to_owned(),
        };
        let fix = self
            .fix
            .clone()
            .unwrap_or_else(|| format!("chown -R {}:{} {}", self.run_as, self.run_as, self.path));
        Some(format!(
            "Folder {blocked} dimiliki {owner}, bukan {run_as}. File BISA disalin tapi TIDAK BISA dihapus setelah pindah. Jalankan dulu di server: {fix}",
            run_as = self.run_as,
        ))
    }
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

/// A file the host's listing picked for a run, before anything is moved.
#[derive(Debug, Clone, Deserialize)]
pub struct ListedFile {
    pub path: String,
    pub size: i64,
    pub modtime: Timestamp,
    /// Why the host left this file out of the move, when it did.
    #[serde(default)]
    pub skipped: Option<String>,
}

#[derive(Debug, Deserialize)]
struct StartedTransfer {
    #[serde(flatten)]
    host: HostTransfer,
    /// Missing from hosts whose helper predates the per-file log.
    #[serde(default)]
    files: Vec<ListedFile>,
}

/// What rclone reported about one file during a move.
#[derive(Debug, Clone, Deserialize)]
pub struct FileEvent {
    pub path: String,
    pub status: String,
    #[serde(default)]
    pub error: Option<String>,
    #[serde(default)]
    pub at: Option<Timestamp>,
}

#[derive(Debug, Deserialize)]
pub struct FileEventPage {
    pub events: Vec<FileEvent>,
    pub next: i64,
    #[serde(default)]
    pub more: bool,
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
    /// Move at most this many files, oldest modtime first. Older approval payloads lack it.
    #[serde(default)]
    pub limit: Option<u32>,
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
        limit: Option<u32>,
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
            limit,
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
            limit: run.file_limit.and_then(|limit| u32::try_from(limit).ok()),
        }
    }

    pub fn filter_label(&self) -> String {
        let picked = self.picked_label();
        match self.limit {
            Some(limit) => format!("{picked}, maks. {limit} file tertua (modtime)"),
            None => picked,
        }
    }

    fn picked_label(&self) -> String {
        match (&self.file_list_id, self.date_from, self.date_to) {
            (Some(list), _, _) => format!("daftar file `{list}`"),
            (None, Some(from), Some(to)) => format!("file diubah (modtime) {from} s.d. {to}"),
            (None, Some(from), None) => format!("file diubah (modtime) sejak {from}"),
            (None, None, Some(to)) => format!("file diubah (modtime) sampai {to}"),
            (None, None, None) => "SEMUA file di folder".to_owned(),
        }
    }

    pub fn start_command(&self, mode: &str) -> String {
        let command = format!(
            "transfer start {} {} {} {} {} {mode}",
            self.source_id,
            self.remote_id,
            self.file_list_id.as_deref().unwrap_or("-"),
            date_arg(self.date_from),
            date_arg(self.date_to),
        );
        // Left off without a limit, so hosts with the previous helper still accept the command.
        match self.limit {
            Some(limit) => format!("{command} {limit}"),
            None => command,
        }
    }
}

fn date_arg(date: Option<Date>) -> String {
    date.map_or_else(|| "-".to_owned(), |date| date.to_string())
}

pub fn preview_command(
    source_id: &str,
    date_from: Option<Date>,
    date_to: Option<Date>,
    limit: Option<u32>,
) -> Result<String, String> {
    let id = validate_ops_identifier(source_id)?;
    let limit = limit.map_or_else(|| "-".to_owned(), |limit| limit.to_string());
    Ok(format!(
        "transfer preview {id} {} {} {limit}",
        date_arg(date_from),
        date_arg(date_to)
    ))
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
    let mut catalog: TransferCatalog = call_helper(server, "transfer list").await?;
    // The helper moves an edited account to the end; a fixed order keeps the choices in place.
    catalog.remotes.sort_by(|a, b| a.id.cmp(&b.id));
    Ok(catalog)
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

fn remote_check_key(server: &Server, remote_id: &str) -> String {
    format!("transfer_remote_check:{}:{remote_id}", server.id)
}

/// Checks the account and remembers a definite answer for everyone who picks a destination.
pub async fn check_and_remember_remote(
    server: &Server,
    remote_id: &str,
) -> laravel::Result<Result<RemoteCheck, String>> {
    let reply = check_remote(server, remote_id).await;
    let Some(check) = RemoteCheck::from_reply(&reply) else {
        return Ok(Err(reply.err().unwrap_or_default()));
    };
    let lifetime = if check.ok {
        REMOTE_VALID_CACHE
    } else {
        REMOTE_INVALID_CACHE
    };
    cache::put(&remote_check_key(server, remote_id), &check, lifetime).await?;
    Ok(Ok(check))
}

/// For changed or removed credentials, which the earlier answer no longer describes.
pub async fn forget_remote_check(server: &Server, remote_id: &str) -> laravel::Result<()> {
    cache::forget(&remote_check_key(server, remote_id)).await?;
    Ok(())
}

pub async fn remembered_remote_checks(
    server: &Server,
    remotes: &[TransferRemote],
) -> laravel::Result<HashMap<String, RemoteCheck>> {
    let mut checks = HashMap::new();
    for remote in remotes {
        if let Some(check) = cache::get(&remote_check_key(server, &remote.id)).await? {
            checks.insert(remote.id.clone(), check);
        }
    }
    Ok(checks)
}

pub async fn check_source_access(server: &Server, source_id: &str) -> Result<SourceAccess, String> {
    let id = validate_ops_identifier(source_id)?;
    call_helper(server, &format!("transfer check-permissions {id}"))
        .await
        .map_err(|err| sanitize_ops_output(&err))
}

pub async fn preview_transfer(
    server: &Server,
    source_id: &str,
    date_from: Option<Date>,
    date_to: Option<Date>,
    limit: Option<u32>,
) -> Result<TransferPreview, String> {
    let command = preview_command(source_id, date_from, date_to, limit)?;
    call_helper(server, &command)
        .await
        .map_err(|err| sanitize_ops_output(&err))
}

fn source_access_key(server: &Server, source_id: &str) -> String {
    format!("transfer_source_access:{}:{source_id}", server.id)
}

/// The page asks again whenever the chosen source changes, so a short cache keeps that off SSH.
pub async fn cached_source_access(server: &Server, source_id: &str) -> laravel::Result<Result<SourceAccess, String>> {
    cache::remember(&source_access_key(server, source_id), SOURCE_ACCESS_CACHE, async || {
        Ok(check_source_access(server, source_id).await)
    })
    .await
}

/// Always asks the host, and refreshes what the page shows with the answer.
pub async fn fresh_source_access(server: &Server, source_id: &str) -> laravel::Result<Result<SourceAccess, String>> {
    let access = check_source_access(server, source_id).await;
    cache::put(&source_access_key(server, source_id), &access, SOURCE_ACCESS_CACHE).await?;
    Ok(access)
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
    let StartedTransfer { host, files } = match call_helper(server, &plan.start_command(mode)).await {
        Ok(started) => started,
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
        file_limit: plan.limit.and_then(|limit| i32::try_from(limit).ok()),
        status: "running",
        exit_code: None,
        log_tail: None,
        started_at: laravel::now(),
        finished_at: None,
    })
    .await?;
    record_listed_files(&run, &files).await?;
    Ok(Ok(run))
}

/// Every file the run will move starts as `pending`, before the host reports anything.
pub async fn record_listed_files(run: &TransferRun, files: &[ListedFile]) -> laravel::Result<()> {
    for batch in files.chunks(FILE_INSERT_BATCH) {
        let rows = batch.iter().map(|file| {
            row!(TransferFile {
                transfer_run_id: run.id,
                relative_path: file.path.clone(),
                size: file.size,
                modtime: to_stored_precision(file.modtime),
                status: if file.skipped.is_some() { "skipped" } else { "pending" }.to_owned(),
                error: file.skipped.clone(),
                sent_at: None,
            })
        });
        TransferFile::insert(rows).await?;
    }
    Ok(())
}

/// rclone reports nanoseconds but the column keeps microseconds; cutting here keeps
/// path + size + modtime comparable with what was stored for an earlier run.
fn to_stored_precision(modtime: Timestamp) -> Timestamp {
    Timestamp::from_microsecond(modtime.as_microsecond()).unwrap_or(modtime)
}

/// Applies the host's reports in order, so a retry that succeeds replaces an earlier failure.
pub async fn apply_file_events(run: &TransferRun, events: &[FileEvent]) -> laravel::Result<()> {
    let mut latest: HashMap<&str, &FileEvent> = HashMap::new();
    for event in events {
        if matches!(event.status.as_str(), "sent" | "failed") {
            latest.insert(event.path.as_str(), event);
        }
    }

    for (path, event) in latest {
        let sent = event.status == "sent";
        update!(TransferFile::query().filter(
            TransferFile::transfer_run_id.eq(run.id)
                & TransferFile::relative_path.eq(path)
                & !TransferFile::status.eq("skipped")
        ) {
            status: event.status.clone(),
            error: if sent { None } else { event.error.clone() },
            sent_at: if sent { Some(event.at.unwrap_or_else(|| laravel::now().into())) } else { None },
        })
        .await?;
    }
    Ok(())
}

/// Reads the per-file reports the host has written since the last sync.
async fn sync_file_events(server: &Server, run: &TransferRun) -> laravel::Result<Result<(), String>> {
    // A dry-run sends nothing, and a run from an older helper has no file rows to update.
    let has_files = TransferFile::query()
        .filter(TransferFile::transfer_run_id.eq(run.id))
        .exists()
        .await?;
    if run.mode != "move" || !has_files {
        return Ok(Ok(()));
    }
    let run_id = match validate_ops_identifier(&run.run_id) {
        Ok(id) => id,
        Err(err) => return Ok(Err(err)),
    };

    let mut offset = i64::from(run.file_events_seen);
    loop {
        let page: FileEventPage = match call_helper(server, &format!("transfer files {run_id} {offset}")).await {
            Ok(page) => page,
            Err(err) => return Ok(Err(err)),
        };
        apply_file_events(run, &page.events).await?;
        offset = page.next;
        let seen = i32::try_from(offset).unwrap_or(i32::MAX);
        // The page poll and the scheduler may sync at once; the offset only moves forward.
        update!(TransferRun::query().filter(TransferRun::id.eq(run.id) & TransferRun::file_events_seen.lt(seen)) {
            file_events_seen: seen,
        })
        .await?;
        if !page.more {
            return Ok(Ok(()));
        }
    }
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

    // After the status, so a run that just ended has written all its reports before it is closed.
    for run in running {
        if let Err(err) = sync_file_events(server, &run).await? {
            tracing::warn!(run_id = %run.run_id, error = %err, "Could not read per-file transfer reports");
            continue;
        }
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

    if closed > 0 {
        close_pending_files(&run, status).await?;
    }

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

/// Files the host never reported as sent did not reach Google Drive and are still on the server.
async fn close_pending_files(run: &TransferRun, run_status: &str) -> laravel::Result<()> {
    let (status, error) = if run.mode == "move" {
        (
            "failed",
            format!("Tidak terkirim: rclone tidak melaporkan file ini selesai (run berakhir `{run_status}`)."),
        )
    } else {
        ("skipped", "Dry-run: hanya didaftar, tidak dipindah.".to_owned())
    };
    update!(TransferFile::query().filter(
        TransferFile::transfer_run_id.eq(run.id) & TransferFile::status.eq("pending")
    ) {
        status: status.to_owned(),
        error: Some(error),
    })
    .await?;
    Ok(())
}
