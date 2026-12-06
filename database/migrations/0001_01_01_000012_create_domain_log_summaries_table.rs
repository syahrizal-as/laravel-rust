use laravel::db::AnyTransaction;

pub async fn migrate(tx: &mut AnyTransaction<'_>) -> laravel::Result<()> {
    tx.schema()
        .create("domain_log_summaries", |table| {
            table.id();
            table.foreign_id("server_id").constrained().cascade_on_delete();
            table.string("domain").length(255).index();
            table.string("source").length(20);
            table.timestamp("window_start").index();
            table.integer("window_seconds");
            table.integer("requests").default(0);
            table.integer("status_2xx").default(0);
            table.integer("status_3xx").default(0);
            table.integer("status_4xx").default(0);
            table.integer("status_5xx").default(0);
            table.json("login_paths").default("[]");
            table.json("top_errors").default("[]");
            table.integer("parse_errors").default(0);
            table.timestamp("collected_at").index();

            table.unique(["server_id", "domain", "window_start"]);
        })
        .await
}
