//! Several Google Drive accounts on one server, against the real gateway and helper scripts.
//! An `ssh` stand-in on PATH runs them in a temp folder, so this file holds a single test.

use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Duration;

use app::actions::seed_rbac;
use app::models::{AuditLog, CheckDefinition, Server, ServerCheck, TransferRun, User};
use app::transfers::{TransferPlan, has_recent_dry_run, list_catalog};
use laravel::model::create;
use laravel::testing::prelude::*;
use tokio::net::TcpListener;

fn write_script(path: &Path, body: &str) {
    fs::write(path, format!("#!/usr/bin/env bash\n{body}")).unwrap();
    fs::set_permissions(path, fs::Permissions::from_mode(0o755)).unwrap();
}

/// A host as it is today: one folder and one account, saved by the helper before this feature.
fn fake_host(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("jaga-accounts-{}-{name}", std::process::id()));
    let (bin, source, state) = (dir.join("bin"), dir.join("files/panen"), dir.join("state"));
    for folder in [&bin, &source, &state] {
        fs::create_dir_all(folder).unwrap();
    }
    let dir = dir.canonicalize().unwrap();
    let source = dir.join("files/panen");
    fs::write(source.join("satu.txt"), "satu").unwrap();
    fs::write(dir.join("key"), "").unwrap();

    let user = Command::new("id").arg("-un").output().unwrap().stdout;
    let allowlist = json!({
        "source_roots": [{ "path": dir.join("files"), "run_as": String::from_utf8(user).unwrap().trim() }],
        "remotes": [{ "id": "dari_server", "target": "dari_server:" }],
        "rclone_bin": dir.join("rclone"),
    });
    fs::write(dir.join("allowlist.json"), allowlist.to_string()).unwrap();
    let managed = json!({
        "sources": [{ "id": "panen", "path": source }],
        "remotes": [{
            "id": "gdrive_lama", "folder": "arsip", "client_id": "id-lama", "client_secret": "rahasia-lama",
            "token": "{\"refresh_token\":\"lama\"}",
        }],
    });
    fs::write(dir.join("state/managed.json"), managed.to_string()).unwrap();

    let ops = Path::new(env!("CARGO_MANIFEST_DIR")).join("ops");
    write_script(
        &dir.join("bin/ssh"),
        &format!(
            "export SSH_ORIGINAL_COMMAND=\"${{@: -1}}\"\nexec bash '{}'\n",
            ops.join("access/sentinel-gateway").display()
        ),
    );
    write_script(
        &dir.join("bin/sudo"),
        &format!(
            "export JAGA_TRANSFER_ALLOWLIST='{0}/allowlist.json' JAGA_TRANSFER_STATE_DIR='{0}/state'\nshift 2\nexec python3 -I '{1}' \"$@\"\n",
            dir.display(),
            ops.join("transfer/sentinel-transfer").display()
        ),
    );
    // Google refuses the account whose token says so; a move prints which account it was given.
    write_script(
        &dir.join("rclone"),
        r#"action="$1"; destination="$3"
while [[ $# -gt 0 ]]; do [[ "$1" == --config ]] && config="$2"; shift; done
case "$action" in
    lsjson) echo '[{"Path":"satu.txt","Size":4,"ModTime":"2025-01-02T00:00:00Z"}]' ;;
    lsd) ! grep -q dicabut "$config" || { echo "invalid_grant" >&2; exit 1; } ;;
    about) echo '{"total":100,"free":40}' ;;
    move) echo "sent to $destination as $(grep client_id "$config")" ;;
esac
"#,
    );
    dir
}

#[laravel::test]
async fn a_server_keeps_several_accounts_and_a_transfer_goes_to_the_chosen_one(app: Application) {
    let host = fake_host("several");
    let path = format!("{}:{}", host.join("bin").display(), std::env::var("PATH").unwrap());
    // SAFETY: the only test in this binary, and nothing has started reading the environment yet.
    unsafe { std::env::set_var("PATH", path) };

    seed_rbac().await.unwrap();
    let owner = create!(User::factory() { email: "owner@hermes.local" }).await.unwrap();
    owner.assign_role("owner").await.unwrap();
    let operator = create!(User::factory() { email: "operator@hermes.local" })
        .await
        .unwrap();
    operator.assign_role("operator").await.unwrap();

    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let server = create!(Server::factory() {
        label: "Ciputat",
        hostname: "127.0.0.1",
        secret_reference: Some(format!("file://{}/key", host.display())),
    })
    .await
    .unwrap();
    let definition = create!(CheckDefinition {
        code: "ssh_host_snapshot",
        probe_type: "ssh"
    })
    .await
    .unwrap();
    create!(ServerCheck {
        server_id: server.id,
        check_definition_id: definition.id,
        config: json!({ "ssh_port": listener.local_addr().unwrap().port() }),
    })
    .await
    .unwrap();

    let page = format!("/servers/{}/transfers", server.id);
    let remotes = format!("{page}/remotes");
    let stored = || fs::read_to_string(host.join("state/managed.json")).unwrap();
    let account = |name: &str, token: &str| {
        json!({
            "name": name, "folder": "", "client_id": format!("id-{name}"), "client_secret": "rahasia-baru",
            "token": json!({ "refresh_token": token }).to_string(),
        })
    };

    // A dry-run made while the server had its one account.
    let old_plan = TransferPlan::resolve(
        &list_catalog(&server).await.unwrap(),
        "panen",
        "gdrive_lama",
        None,
        None,
        None,
        None,
    )
    .unwrap();
    create!(TransferRun {
        server_id: server.id,
        user_id: None,
        run_id: "lama",
        mode: "dry-run",
        source_id: old_plan.source_id.clone(),
        source_path: old_plan.source_path.clone(),
        remote_id: old_plan.remote_id.clone(),
        remote_target: old_plan.remote_target.clone(),
        file_list_id: None,
        date_from: None,
        date_to: None,
        file_limit: None,
        status: "ok",
        exit_code: None,
        log_tail: None,
        started_at: laravel::now(),
        finished_at: None,
    })
    .await
    .unwrap();

    for name in ["arsip_b", "dicabut"] {
        app.post(&remotes)
            .acting_as(&owner)
            .from(&page)
            .json(account(name, name))
            .await
            .assert_session_has("status", "Akun Google Drive ditambahkan di server.");
    }

    // A taken name is refused without touching the stored account, whichever way it is spelled.
    let before = stored();
    for taken in ["gdrive_lama", "GDrive_Lama", "dari_server"] {
        app.post(&remotes)
            .acting_as(&owner)
            .json(account(taken, "lain"))
            .await
            .assert_invalid(&["name"]);
    }
    for unknown in ["tidak_ada", "dari_server"] {
        app.patch(format!("{remotes}/{unknown}"))
            .acting_as(&owner)
            .json(account(unknown, "lain"))
            .await
            .assert_invalid(&["name"]);
    }
    app.patch(format!("{remotes}/gdrive_lama"))
        .acting_as(&operator)
        .json(json!({ "folder": "lain" }))
        .await
        .assert_status(403);
    assert_eq!(stored(), before);

    app.get(format!("{remotes}/arsip_b"))
        .acting_as(&owner)
        .await
        .assert_json_path("check.ok", true)
        .assert_json_path("check.free", 40);
    app.get(format!("{remotes}/dicabut"))
        .acting_as(&owner)
        .await
        .assert_json_path("check.ok", false);

    // Editing one account keeps its blank credentials, its place in the list and the others.
    app.patch(format!("{remotes}/arsip_b"))
        .acting_as(&owner)
        .from(&page)
        .json(json!({ "folder": "2026", "client_id": "id-arsip_b" }))
        .await
        .assert_session_has("status", "Akun Google Drive arsip_b diperbarui di server.");
    let reply = app.get(&page).acting_as(&operator).await;
    reply
        .assert_ok()
        .assert_dont_see("rahasia")
        .assert_dont_see("refresh_token");
    reply
        .assert_inertia()
        .equals("catalog.remotes.0.target", "arsip_b:2026")
        .equals("catalog.remotes.1.id", "dari_server")
        .equals("catalog.remotes.2.id", "dicabut")
        .equals("catalog.remotes.3.target", "gdrive_lama:arsip")
        .missing("catalog.remotes.4")
        // The edited account has to be validated again; the refused one stays marked.
        .missing("remoteChecks.arsip_b")
        .equals("remoteChecks.dicabut.ok", false);
    assert!(stored().contains("rahasia-baru") && stored().contains("rahasia-lama"));
    let audited = format!("{:?}", AuditLog::query().get().await.unwrap());
    assert!(audited.contains("transfer.remote_updated") && !audited.contains("rahasia"));

    // The earlier dry-run still clears the way for a move to the same account only.
    assert!(has_recent_dry_run(server.id, &old_plan).await.unwrap());
    let elsewhere = TransferPlan {
        remote_id: "arsip_b".to_owned(),
        remote_target: "arsip_b:2026".to_owned(),
        ..old_plan
    };
    assert!(!has_recent_dry_run(server.id, &elsewhere).await.unwrap());

    for (remote, sent) in [
        ("arsip_b", "sent to arsip_b:2026 as client_id = id-arsip_b"),
        ("gdrive_lama", "sent to gdrive_lama:arsip as client_id = id-lama"),
    ] {
        app.post(&page)
            .acting_as(&operator)
            .from(&page)
            .json(json!({ "source_id": "panen", "remote_id": remote, "mode": "dry-run" }))
            .await
            .assert_session_has("status", "Dry-Run dimulai. Belum ada file yang dipindah.");
        let mut log = String::new();
        for _ in 0..50 {
            let current = app.get(format!("{page}/current")).acting_as(&operator).await;
            log = current.text().to_owned();
            if log.contains("\"status\":\"ok\"") {
                break;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        assert!(log.contains(sent), "{log}");
    }

    app.delete(format!("{remotes}/arsip_b"))
        .acting_as(&owner)
        .from(&page)
        .await
        .assert_session_has("status", "Remote Google Drive dan token-nya dihapus dari server.");
    let catalog = list_catalog(&server).await.unwrap();
    let left: Vec<&str> = catalog.remotes.iter().map(|r| r.id.as_str()).collect();
    assert_eq!(left, ["dari_server", "dicabut", "gdrive_lama"]);

    fs::remove_dir_all(&host).unwrap();
}
