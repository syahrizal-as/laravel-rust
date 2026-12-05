use laravel::db::AnyTransaction;

pub async fn migrate(tx: &mut AnyTransaction<'_>) -> laravel::Result<()> {
    tx.schema()
        .create("check_definitions", |table| {
            table.id();
            table.string("code").unique();
            table.string("probe_type");
            table.integer("default_interval_seconds").default(300);
            table.integer("default_timeout_seconds").default(10);
            table.json("output_schema").default("{}");
            table.timestamps();
        })
        .await?;

    tx.schema()
        .create("server_checks", |table| {
            table.id();
            table.foreign_id("server_id").constrained().cascade_on_delete();
            table
                .foreign_id("check_definition_id")
                .constrained()
                .cascade_on_delete();
            table.boolean("enabled").default(true);
            table.integer("interval_seconds").default(300);
            table.integer("timeout_seconds").default(10);
            table.json("config").default("{}");
            table.timestamps();

            table.unique(["server_id", "check_definition_id"]);
        })
        .await?;

    tx.schema()
        .create("monitoring_runs", |table| {
            table.id();
            table.string("trigger");
            table.string("status").default("running").index();
            table.timestamp("started_at").index();
            table.timestamp("finished_at").nullable();
            table.integer("expected_jobs").default(0);
            table.integer("completed_jobs").default(0);
            table.timestamps();
        })
        .await?;

    tx.schema()
        .create("probe_results", |table| {
            table.id();
            table
                .foreign_id("monitoring_run_id")
                .constrained()
                .cascade_on_delete();
            table.foreign_id("server_id").constrained().cascade_on_delete();
            table
                .foreign_id("server_check_id")
                .constrained()
                .cascade_on_delete();
            table.timestamp("scheduled_window_start").index();
            table.string("status").index();
            table.string("reason_code").nullable();
            table.integer("duration_ms").default(0);
            table.json("metrics").default("{}");
            table.json("sanitized_evidence").default("{}");
            table.timestamp("observed_at").index();
            table.timestamps();

            table.unique(["server_check_id", "scheduled_window_start"]);
        })
        .await
}
