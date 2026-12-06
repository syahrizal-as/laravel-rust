use laravel::console::{Console, command};
use laravel::db;
use laravel::time::SignedDuration;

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
