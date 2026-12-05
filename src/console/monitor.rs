use laravel::console::{Console, command};

use crate::actions::{build_weekly_report, dispatch_monitoring_run, prune_old_probe_results, seed_check_definitions};
use crate::models::{AuditLog, NotificationDelivery};
use crate::notifications::deliver_telegram_alert;

/// Seed default check definitions (`http_status`, `tls_validity`, `tcp_reachability`).
#[command("sentinel:seed-checks")]
async fn seed_checks_command(console: &mut Console) -> laravel::Result<()> {
    seed_check_definitions().await?;
    console.info("Seeded default check definitions.");
    Ok(())
}

/// Dispatch scheduled probe jobs for all non-retired servers.
#[command("monitor:dispatch")]
async fn monitor_dispatch_command(console: &mut Console) -> laravel::Result<()> {
    let run = dispatch_monitoring_run("scheduler", None, laravel::now().into()).await?;
    console.info(format!(
        "Dispatched monitoring run #{} ({} jobs).",
        run.id, run.expected_jobs
    ));
    Ok(())
}

/// Dispatch probe jobs for a single server ID.
#[command("monitor:server")]
async fn monitor_server_command(console: &mut Console, server_id: i64) -> laravel::Result<()> {
    let run = dispatch_monitoring_run("manual", Some(server_id), laravel::now().into()).await?;
    console.info(format!(
        "Dispatched manual run #{} for server {} ({} jobs).",
        run.id, server_id, run.expected_jobs
    ));
    Ok(())
}

/// Retry failed Telegram notification deliveries idempotently.
#[command("notifications:retry")]
async fn retry_notifications_command(console: &mut Console) -> laravel::Result<()> {
    let failed = NotificationDelivery::query()
        .filter(NotificationDelivery::status.eq("failed"))
        .limit(50)
        .get()
        .await?;

    let count = failed.len();
    for delivery in failed {
        deliver_telegram_alert(delivery.alert_id, "", &delivery.event_type).await?;
    }

    console.info(format!("Retried {count} failed notification(s)."));
    Ok(())
}

/// Generate a weekly fleet summary report as JSON.
#[command("report:weekly")]
async fn weekly_report_command(console: &mut Console) -> laravel::Result<()> {
    let report = build_weekly_report().await?;
    console.line(serde_json::to_string_pretty(&report)?);
    Ok(())
}

/// Prune raw probe results older than 30 days.
#[command("retention:prune")]
async fn retention_prune_command(console: &mut Console) -> laravel::Result<()> {
    let deleted = prune_old_probe_results(30).await?;
    AuditLog::record(
        None,
        "retention.pruned",
        "probe_result",
        None,
        Some(serde_json::json!({
            "retention_days": 30,
            "deleted_rows": deleted,
        })),
        None,
    )
    .await?;

    console.info(format!("Pruned {deleted} probe result(s) older than 30 days."));
    Ok(())
}
