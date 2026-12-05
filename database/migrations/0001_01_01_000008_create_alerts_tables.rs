use laravel::db::AnyTransaction;

pub async fn migrate(tx: &mut AnyTransaction<'_>) -> laravel::Result<()> {
    tx.schema()
        .create("rule_policies", |table| {
            table.id();
            table.string("code");
            table.integer("version").default(1);
            table.string("severity");
            table.string("title");
            table.json("condition").default("{}");
            table.json("recovery_condition").default("{}");
            table.boolean("active").default(true);
            table.timestamps();

            table.unique(["code", "version"]);
        })
        .await?;

    tx.schema()
        .create("alerts", |table| {
            table.id();
            table.foreign_id("server_id").constrained().cascade_on_delete();
            table
                .foreign_id("rule_policy_id")
                .constrained()
                .cascade_on_delete();
            table.string("rule_code").index();
            table.string("resource_key");
            table.string("fingerprint").index();
            table.string("state").default("open").index();
            table.string("severity").index();
            table.string("title");
            table.string("reason_code");
            table.json("evidence").default("{}");
            table.integer("occurrence_count").default(1);
            table.integer("escalation_level").default(0);
            table.integer("recovery_generation").default(0);
            table.timestamp("first_seen_at").index();
            table.timestamp("last_seen_at").index();
            table.timestamp("resolved_at").nullable();
            table.timestamps();
        })
        .await?;

    tx.schema()
        .create("alert_occurrences", |table| {
            table.id();
            table.foreign_id("alert_id").constrained().cascade_on_delete();
            table
                .foreign_id("probe_result_id")
                .constrained()
                .cascade_on_delete();
            table.string("reason_code");
            table.timestamp("observed_at").index();
            table.timestamps();
        })
        .await?;

    tx.schema()
        .create("alert_acknowledgements", |table| {
            table.id();
            table.foreign_id("alert_id").constrained().cascade_on_delete();
            table
                .foreign_id("user_id")
                .nullable()
                .references("users")
                .null_on_delete();
            table.text("note");
            table.timestamp("acknowledged_at");
            table.timestamps();
        })
        .await?;

    tx.schema()
        .create("notification_deliveries", |table| {
            table.id();
            table.foreign_id("alert_id").constrained().cascade_on_delete();
            table.string("channel");
            table.string("event_type");
            table.string("delivery_key").unique();
            table.string("status").default("pending").index();
            table.integer("attempt").default(0);
            table.text("last_error").nullable();
            table.timestamp("sent_at").nullable();
            table.timestamps();
        })
        .await
}
