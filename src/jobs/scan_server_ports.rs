use laravel::queue::{Queueable, job};

use crate::actions::refresh_server_ports;
use crate::models::Server;

#[derive(Queueable)]
pub struct ScanServerPortsJob {
    pub server_id: i64,
}

#[job]
impl ScanServerPortsJob {
    pub async fn handle(self) -> laravel::Result<()> {
        let Some(server) = Server::find(self.server_id).await? else {
            return Ok(());
        };
        if server.is_retired() || server.collector_type == "s3" {
            return Ok(());
        }

        refresh_server_ports(&server).await
    }
}
