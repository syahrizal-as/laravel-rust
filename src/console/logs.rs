use laravel::console::{Console, command};
use laravel::db;
use laravel::time::SignedDuration;

use crate::actions::prune_request_events;

/// Prune domain_log_summaries older than 30 days (Phase 1 retention policy).
#[command("logs:prune")]
async fn logs_prune_command(console: &mut Console) -> laravel::Result<()> {
    let cutoff: laravel::time::Timestamp = (laravel::now() - SignedDuration::from_hours(24 * 30)).into();
    db::query!("DELETE FROM domain_log_summaries WHERE collected_at < {cutoff}")
        .delete()
        .await?;

    console.info("Pruned domain_log_summaries older than 30 days.");
    Ok(())
}

/// Prune domain_events per retention policy (30d login_success, 90d login_failed/exception).
#[command("events:prune")]
async fn events_prune_command(console: &mut Console) -> laravel::Result<()> {
    let cutoff_30d: laravel::time::Timestamp = (laravel::now() - SignedDuration::from_hours(24 * 30)).into();
    let cutoff_90d: laravel::time::Timestamp = (laravel::now() - SignedDuration::from_hours(24 * 90)).into();

    db::query!("DELETE FROM domain_events WHERE kind = 'login_success' AND received_at < {cutoff_30d}")
        .delete()
        .await?;

    db::query!("DELETE FROM domain_events WHERE kind <> 'login_success' AND received_at < {cutoff_90d}")
        .delete()
        .await?;

    console.info("Pruned domain_events (30d login_success, 90d login_failed/exception).");
    Ok(())
}

/// Prune raw_request_events older than 48 hours, because they hold visitor IPs.
#[command("requests:prune")]
async fn requests_prune_command(console: &mut Console) -> laravel::Result<()> {
    let deleted = prune_request_events(48).await?;

    console.info(format!("Pruned {deleted} raw request event(s) older than 48 hours."));
    Ok(())
}
