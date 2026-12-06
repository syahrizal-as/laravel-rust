mod access;
mod inspire;
mod monitor;
mod rbac;

use laravel::schedule::{self, Schedule};

#[schedule::tasks]
fn schedule(schedule: &mut Schedule) {
    schedule
        .command("monitor:dispatch")
        .every_five_minutes()
        .without_overlapping();

    schedule.command("retention:prune").daily().without_overlapping();

    schedule
        .command("access:expire")
        .every_minute()
        .without_overlapping();
}
