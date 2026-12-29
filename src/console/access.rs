use std::time::Duration;

use laravel::console::{Console, command};
use laravel::model::{create, update};
use laravel::time::SignedDuration;

use crate::access::{ACCESS_LOCKED_SETTING_KEY, port_purpose, run_sentinel_access, ttl_seconds};
use crate::models::{AccessEvent, AccessRule, AuditLog, ChangeRequest, Server};
use crate::notifications;
use crate::transfers::{CHANGE_REQUEST_KIND, TransferPlan, start_transfer};

/// Expire active access rules whose TTL has elapsed and revoke them on target hosts.
#[command("access:expire")]
async fn access_expire_command(console: &mut Console) -> laravel::Result<()> {
    let now = laravel::now();
    let expired_candidates = AccessRule::query()
        .filter(AccessRule::status.eq("active") & AccessRule::expires_at.lt(now))
        .get()
        .await?;

    if expired_candidates.is_empty() {
        console.info("No expired access rules found.");
        return Ok(());
    }

    let mut expired_count = 0u32;
    let mut failed_count = 0u32;

    for mut rule in expired_candidates {
        let Some(server) = Server::find(rule.server_id).await? else {
            continue;
        };

        let mut event = create!(AccessEvent {
            rule_id: Some(rule.id),
            server_id: server.id,
            action: "expire",
            ip: rule.ip.clone(),
            port: Some(rule.port),
            result: "pending",
            output: None,
            actor_id: None,
            actor_ip: None,
            created_at: laravel::now(),
        })
        .await?;

        let subcommand = format!("revoke {} {}", rule.ip, rule.port);
        match run_sentinel_access(&server, &subcommand).await {
            Ok(resp) => {
                update!(rule {
                    status: "expired",
                    revoked_at: Some(laravel::now()),
                })
                .await?;
                update!(event {
                    result: "ok",
                    output: Some(resp.raw),
                })
                .await?;

                let msg = format!(
                    "⏰ Expired {}:{} di {} — rule otomatis dicabut.",
                    rule.ip, rule.port, server.label
                );
                let _ = notifications::send_test_message(&msg).await;

                AuditLog::record(
                    None,
                    "access.expire",
                    "access_rule",
                    Some(rule.id.to_string()),
                    Some(serde_json::json!({
                        "server": server.label,
                        "ip": rule.ip,
                        "port": rule.port,
                        "result": "ok",
                    })),
                    None,
                )
                .await?;
                expired_count += 1;
            }
            Err(err) => {
                update!(event {
                    result: "failed",
                    output: Some(err.clone()),
                })
                .await?;

                let msg = format!("❌ Expire {}:{} di {} gagal: {}", rule.ip, rule.port, server.label, err);
                let _ = notifications::send_test_message(&msg).await;

                AuditLog::record(
                    None,
                    "access.expire",
                    "access_rule",
                    Some(rule.id.to_string()),
                    Some(serde_json::json!({
                        "server": server.label,
                        "ip": rule.ip,
                        "port": rule.port,
                        "result": "failed",
                        "error": err,
                    })),
                    None,
                )
                .await?;
                failed_count += 1;
            }
        }
    }

    console.info(format!(
        "access:expire finished: {expired_count} expired, {failed_count} failed."
    ));
    Ok(())
}

/// Unlock the Access Control page from the server CLI.
#[command("access:unlock")]
async fn access_unlock_command(console: &mut Console, reason: String) -> laravel::Result<()> {
    let trimmed = reason.trim();
    if trimmed.is_empty() {
        console.error("--reason must not be empty.");
        return Ok(());
    }

    notifications::set_setting(ACCESS_LOCKED_SETTING_KEY, "0").await?;

    let msg = format!("🔓 Access Control dibuka lewat CLI. Alasan: {trimmed}");
    let _ = notifications::send_test_message(&msg).await;

    AuditLog::record(
        None,
        "access.unlock",
        "system_setting",
        Some(ACCESS_LOCKED_SETTING_KEY.to_owned()),
        Some(serde_json::json!({
            "locked": false,
            "reason": trimmed,
        })),
        None,
    )
    .await?;

    console.info(format!("Access Control unlocked (reason: {trimmed})."));
    Ok(())
}

async fn expire_pending_change_requests(bot_token: &str, chat_id: &str) -> laravel::Result<()> {
    let now = laravel::now();
    let expired = ChangeRequest::query()
        .filter(ChangeRequest::status.eq("pending") & ChangeRequest::expires_at.lt(now))
        .get()
        .await?;

    for mut cr in expired {
        update!(cr {
            status: "expired",
            result: Some("Approval expired after 15 minutes".to_owned()),
        })
        .await?;

        if let Some(msg_id) = cr.telegram_message_id
            && !bot_token.trim().is_empty()
            && !chat_id.trim().is_empty()
        {
            let text = format!("⏰ Change Request #{} ({}) kedaluwarsa.", cr.id, cr.kind);
            let _ = notifications::edit_telegram_message(bot_token, chat_id, msg_id, &text).await;
        }

        AuditLog::record(
            cr.requested_by,
            "access.approval_expired",
            "change_request",
            Some(cr.id.to_string()),
            Some(serde_json::json!({ "kind": cr.kind })),
            Some(cr.requester_ip.clone()),
        )
        .await?;
    }

    Ok(())
}

pub async fn apply_approved_change_request(cr: &mut ChangeRequest) -> laravel::Result<(bool, String)> {
    let server = Server::find(cr.server_id).await?;
    let now = laravel::now();

    match cr.kind.as_str() {
        "access.allow" => {
            let Some(server) = server else {
                return Ok((false, "Server tidak ditemukan".to_owned()));
            };
            let ip = cr
                .payload
                .get("ip")
                .and_then(|v| v.as_str())
                .unwrap_or_default()
                .to_owned();
            let port = cr.payload.get("port").and_then(|v| v.as_i64()).unwrap_or(22) as i32;
            let ttl_str = cr.payload.get("ttl").and_then(|v| v.as_str()).unwrap_or("24h");
            let reason = cr.payload.get("reason").and_then(|v| v.as_str()).map(ToOwned::to_owned);
            let (ttl_secs, ttl_label) = ttl_seconds(ttl_str).unwrap_or((86400, "24h"));
            let expires_at: laravel::time::Timestamp = (now + SignedDuration::from_secs(ttl_secs)).into();

            let mut rule = create!(AccessRule {
                server_id: server.id,
                ip: ip.clone(),
                port,
                purpose: Some(port_purpose(port).to_owned()),
                created_by: cr.requested_by,
                created_ip: cr.requester_ip.clone(),
                expires_at,
                revoked_at: None,
                status: "pending",
                notes: reason,
            })
            .await?;

            let mut event = create!(AccessEvent {
                rule_id: Some(rule.id),
                server_id: server.id,
                action: "allow",
                ip: ip.clone(),
                port: Some(port),
                result: "pending",
                output: None,
                actor_id: cr.requested_by,
                actor_ip: Some(cr.requester_ip.clone()),
                created_at: laravel::now(),
            })
            .await?;

            let sub = format!("allow {ip} {port} jagaserver:rule-{}", rule.id);
            match run_sentinel_access(&server, &sub).await {
                Ok(resp) => {
                    update!(rule { status: "active" }).await?;
                    update!(event {
                        result: "ok",
                        output: Some(resp.raw.clone()),
                    })
                    .await?;
                    let msg = format!(
                        "✅ Approved & Applied: Allow {ip}:{port} di {} (TTL {ttl_label})",
                        server.label
                    );
                    Ok((true, msg))
                }
                Err(err) => {
                    update!(rule {
                        status: "failed",
                        notes: Some(err.clone()),
                    })
                    .await?;
                    update!(event {
                        result: "failed",
                        output: Some(err.clone()),
                    })
                    .await?;
                    Ok((false, format!("❌ Approved tetapi gagal eksekusi: {err}")))
                }
            }
        }
        "access.revoke" => {
            let Some(server) = server else {
                return Ok((false, "Server tidak ditemukan".to_owned()));
            };
            let rule_id = cr.payload.get("rule_id").and_then(|v| v.as_i64()).unwrap_or(0);
            let ip = cr
                .payload
                .get("ip")
                .and_then(|v| v.as_str())
                .unwrap_or_default()
                .to_owned();
            let port = cr.payload.get("port").and_then(|v| v.as_i64()).unwrap_or(22) as i32;

            let mut event = create!(AccessEvent {
                rule_id: if rule_id > 0 { Some(rule_id) } else { None },
                server_id: server.id,
                action: "revoke",
                ip: ip.clone(),
                port: Some(port),
                result: "pending",
                output: None,
                actor_id: cr.requested_by,
                actor_ip: Some(cr.requester_ip.clone()),
                created_at: laravel::now(),
            })
            .await?;

            match run_sentinel_access(&server, &format!("revoke {ip} {port}")).await {
                Ok(resp) => {
                    if let Some(mut rule) = AccessRule::find(rule_id).await? {
                        update!(rule {
                            status: "revoked",
                            revoked_at: Some(laravel::now()),
                        })
                        .await?;
                    }
                    update!(event {
                        result: "ok",
                        output: Some(resp.raw),
                    })
                    .await?;
                    Ok((true, format!("✅ Approved & Revoked: {ip}:{port} di {}", server.label)))
                }
                Err(err) => {
                    update!(event {
                        result: "failed",
                        output: Some(err.clone()),
                    })
                    .await?;
                    Ok((false, format!("❌ Approved tetapi revoke gagal: {err}")))
                }
            }
        }
        "access.unlock" => {
            notifications::set_setting(ACCESS_LOCKED_SETTING_KEY, "0").await?;
            Ok((true, "🔓 Approved & Unlocked: Access Control dibuka.".to_owned()))
        }
        "ops.git_pull" => {
            let Some(server) = server else {
                return Ok((false, "Server tidak ditemukan".to_owned()));
            };
            let app_id = cr
                .payload
                .get("app_id")
                .and_then(|v| v.as_str())
                .unwrap_or_default()
                .to_owned();
            let app_path = cr
                .payload
                .get("app_path")
                .and_then(|v| v.as_str())
                .unwrap_or_default()
                .to_owned();
            let branch = cr
                .payload
                .get("branch")
                .and_then(|v| v.as_str())
                .unwrap_or("main")
                .to_owned();
            let op = cr.payload.get("op").and_then(|v| v.as_str()).unwrap_or("pull");
            let timeout_secs = cr
                .payload
                .get("timeout_seconds")
                .and_then(|v| v.as_u64())
                .unwrap_or(125);

            let exec = crate::ops::execute_ops_and_record_with_timeout(
                &server,
                cr.requested_by,
                &app_id,
                &app_path,
                op,
                cr.created_at,
                timeout_secs,
            )
            .await?;

            let ok = exec.status == "ok";
            let _ = crate::models::AuditLog::record(
                cr.requested_by,
                "ops.executed",
                "ops_execution",
                Some(exec.id.to_string()),
                Some(serde_json::json!({
                    "server_id": server.id,
                    "app_id": app_id,
                    "app_path": app_path,
                    "op": op,
                    "status": exec.status,
                    "exit_code": exec.exit_code,
                    "change_request_id": cr.id,
                })),
                Some(cr.requester_ip.clone()),
            )
            .await;

            let snippet = exec
                .stdout_tail
                .as_deref()
                .or(exec.stderr_tail.as_deref())
                .unwrap_or("-")
                .lines()
                .take(3)
                .collect::<Vec<_>>()
                .join(" | ");

            if ok {
                Ok((
                    true,
                    format!("✅ Approved & {op}: {app_id} ({branch}) di {}\n{snippet}", server.label),
                ))
            } else {
                Ok((
                    false,
                    format!("❌ Approved tetapi {op} gagal: {app_id} di {}\n{snippet}", server.label),
                ))
            }
        }
        CHANGE_REQUEST_KIND => {
            let Some(server) = server else {
                return Ok((false, "Server tidak ditemukan".to_owned()));
            };
            let plan: TransferPlan = serde_json::from_value(cr.payload.clone())?;
            match start_transfer(&server, cr.requested_by, &plan, "move").await? {
                Ok(run) => {
                    AuditLog::record(
                        cr.requested_by,
                        "transfer.started",
                        "transfer_run",
                        Some(run.id.to_string()),
                        Some(serde_json::json!({
                            "server_id": server.id,
                            "mode": run.mode,
                            "plan": plan,
                            "change_request_id": cr.id,
                        })),
                        Some(cr.requester_ip.clone()),
                    )
                    .await?;
                    Ok((
                        true,
                        format!(
                            "✅ Approved, pindah file dimulai di {}: {} → {}",
                            server.label, plan.source_path, plan.remote_target
                        ),
                    ))
                }
                Err(err) => Ok((false, format!("❌ Approved tetapi pindah file gagal dimulai: {err}"))),
            }
        }
        other => Ok((false, format!("Unsupported change_request kind: {other}"))),
    }
}

/// Long-poll Telegram callback_query updates for Access Control Phase 2 approvals.
#[command("access:telegram-poll")]
async fn access_telegram_poll_command(console: &mut Console) -> laravel::Result<()> {
    console.info("Starting access:telegram-poll worker (10s loop)...");

    loop {
        let (bot_token, chat_id) = notifications::resolve_telegram_config().await;
        if let Err(err) = expire_pending_change_requests(&bot_token, &chat_id).await {
            tracing::error!(error = %err, "Failed expiring pending change_requests");
        }

        if bot_token.trim().is_empty() {
            tokio::time::sleep(Duration::from_secs(10)).await;
            continue;
        }

        let offset = notifications::get_setting("telegram_update_offset")
            .await
            .and_then(|v| v.parse::<i64>().ok())
            .unwrap_or(0);

        match notifications::fetch_telegram_updates(&bot_token, offset, 10).await {
            Ok(updates) => {
                let owner_ids = notifications::telegram_owner_ids().await;
                let mut next_offset = offset;

                for upd in updates {
                    if let Some(uid) = upd.get("update_id").and_then(|v| v.as_i64()) {
                        next_offset = next_offset.max(uid + 1);
                    }

                    let Some(cq) = upd.get("callback_query") else {
                        continue;
                    };
                    let cq_id = cq.get("id").and_then(|v| v.as_str()).unwrap_or_default();
                    let from_id = cq.get("from").and_then(|f| f.get("id")).and_then(|v| v.as_i64());
                    let data = cq.get("data").and_then(|v| v.as_str()).unwrap_or_default();

                    let Some(tg_user_id) = from_id else {
                        continue;
                    };
                    if !owner_ids.contains(&tg_user_id) {
                        let _ = notifications::answer_callback_query(
                            &bot_token,
                            cq_id,
                            "Tidak diizinkan: ID Telegram Anda tidak ada di telegram_owner_ids.",
                            true,
                        )
                        .await;
                        continue;
                    }

                    let Some((cr_id, token, decision)) = notifications::parse_approval_callback(data) else {
                        let _ = notifications::answer_callback_query(&bot_token, cq_id, "Callback tidak valid.", true)
                            .await;
                        continue;
                    };

                    let Some(mut cr) = ChangeRequest::find(cr_id).await? else {
                        let _ =
                            notifications::answer_callback_query(&bot_token, cq_id, "Request tidak ditemukan.", true)
                                .await;
                        continue;
                    };

                    if !notifications::callback_token_matches(&cr.nonce, token) {
                        let _ = notifications::answer_callback_query(&bot_token, cq_id, "Callback tidak valid.", true)
                            .await;
                        continue;
                    }
                    if cr.status != "pending" {
                        let _ = notifications::answer_callback_query(
                            &bot_token,
                            cq_id,
                            &format!("Request sudah berstatus: {}", cr.status),
                            true,
                        )
                        .await;
                        continue;
                    }

                    if cr.expires_at < laravel::now().into() {
                        update!(cr {
                            status: "expired",
                            result: Some("Expired before decision".to_owned()),
                        })
                        .await?;
                        let _ =
                            notifications::answer_callback_query(&bot_token, cq_id, "Request sudah kedaluwarsa.", true)
                                .await;
                        continue;
                    }

                    if decision == notifications::ApprovalDecision::Reject {
                        update!(cr {
                            status: "rejected",
                            decided_by_telegram: Some(tg_user_id),
                            decided_at: Some(laravel::now()),
                            result: Some("Rejected by owner via Telegram".to_owned()),
                        })
                        .await?;

                        let final_text = format!("❌ Rejected: Change Request #{} ({})", cr.id, cr.kind);
                        if let Some(msg_id) = cr.telegram_message_id {
                            let _ =
                                notifications::edit_telegram_message(&bot_token, &chat_id, msg_id, &final_text).await;
                        }
                        let _ =
                            notifications::answer_callback_query(&bot_token, cq_id, "Request ditolak.", false).await;

                        AuditLog::record(
                            cr.requested_by,
                            "access.approval_rejected",
                            "change_request",
                            Some(cr.id.to_string()),
                            Some(serde_json::json!({
                                "kind": cr.kind,
                                "decided_by_telegram": tg_user_id,
                            })),
                            Some(cr.requester_ip.clone()),
                        )
                        .await?;
                    } else {
                        update!(cr {
                            status: "approved",
                            decided_by_telegram: Some(tg_user_id),
                            decided_at: Some(laravel::now()),
                        })
                        .await?;

                        let _ = notifications::answer_callback_query(
                            &bot_token,
                            cq_id,
                            "Disetujui, mengeksekusi...",
                            false,
                        )
                        .await;

                        let (ok, summary) = apply_approved_change_request(&mut cr).await?;
                        update!(cr {
                            status: if ok { "applied" } else { "failed" },
                            applied_at: Some(laravel::now()),
                            result: Some(summary.clone()),
                        })
                        .await?;

                        if let Some(msg_id) = cr.telegram_message_id {
                            let _ = notifications::edit_telegram_message(&bot_token, &chat_id, msg_id, &summary).await;
                        }

                        AuditLog::record(
                            cr.requested_by,
                            if ok {
                                "access.approval_applied"
                            } else {
                                "access.approval_failed"
                            },
                            "change_request",
                            Some(cr.id.to_string()),
                            Some(serde_json::json!({
                                "kind": cr.kind,
                                "decided_by_telegram": tg_user_id,
                                "summary": summary,
                            })),
                            Some(cr.requester_ip.clone()),
                        )
                        .await?;
                    }
                }

                if next_offset > offset {
                    let _ = notifications::set_setting("telegram_update_offset", &next_offset.to_string()).await;
                }
            }
            Err(err) => {
                tracing::warn!(error = %err, "Telegram getUpdates failed");
            }
        }

        tokio::time::sleep(Duration::from_secs(10)).await;
    }
}
