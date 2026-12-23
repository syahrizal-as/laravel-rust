use laravel::console::{Console, command};

use crate::models::{Server, TransferRun};
use crate::transfers::sync_transfers;

/// Close finished file transfers even when nobody has the page open.
#[command("transfers:sync")]
async fn transfers_sync_command(console: &mut Console) -> laravel::Result<()> {
    let running = TransferRun::query()
        .filter(TransferRun::status.eq("running"))
        .get()
        .await?;
    let mut server_ids: Vec<i64> = running.iter().map(|run| run.server_id).collect();
    server_ids.sort_unstable();
    server_ids.dedup();

    for server_id in server_ids {
        let Some(server) = Server::find(server_id).await? else {
            continue;
        };
        if let Err(err) = sync_transfers(&server).await? {
            console.error(format!("{}: {err}", server.label));
        }
    }
    Ok(())
}
