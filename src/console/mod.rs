pub(crate) mod access;
mod inspire;
mod logs;
mod monitor;
mod rbac;
mod transfers;

use laravel::schedule::{self, Schedule};

#[schedule::tasks]
fn schedule(schedule: &mut Schedule) {
    schedule
        .command("monitor:dispatch")
        .every_five_minutes()
        .without_overlapping();

    schedule.command("retention:prune").daily().without_overlapping();

    schedule.command("access:expire").every_minute().without_overlapping();

    schedule.command("transfers:sync").every_minute().without_overlapping();

    schedule.command("logs:prune").hourly().without_overlapping();
    schedule.command("events:prune").hourly().without_overlapping();
    schedule.command("requests:prune").hourly().without_overlapping();
}
