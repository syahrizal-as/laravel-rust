use laravel::queue::{Queueable, job};

use crate::notifications::deliver_telegram_alert;

#[derive(Queueable)]
pub struct SendTelegramAlertJob {
    pub alert_id: i64,
    pub server_label: String,
    pub event_type: String,
}

#[job]
impl SendTelegramAlertJob {
    pub async fn handle(self) -> laravel::Result<()> {
        deliver_telegram_alert(self.alert_id, &self.server_label, &self.event_type).await
    }
}
