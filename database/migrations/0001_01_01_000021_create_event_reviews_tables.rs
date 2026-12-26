use laravel::db::AnyTransaction;

pub async fn migrate(tx: &mut AnyTransaction<'_>) -> laravel::Result<()> {
    // Checks copy the event, because raw requests are pruned after 48 hours.
    tx.schema()
        .create("event_checks", |table| {
            table.id();
            table.foreign_id("server_id").constrained().cascade_on_delete();
            table.foreign_id("user_id").nullable().constrained().null_on_delete();
            table.string("ip").length(45);
            table.string("path").length(255);
            table.string("verdict").length(10);
            table.string("domain").length(255);
            table.string("method").length(10);
            table.small_integer("status");
            table.string("country_code").length(2).nullable();
            table.big_integer("asn_number").nullable();
            table.string("asn_org").length(255).nullable();
            table.big_integer("request_count");
            table.timestamp("last_seen");
            table.timestamp("flagged_at");
            table.unique(["server_id", "ip", "path", "verdict"]);
        })
        .await?;

    tx.schema()
        .create("event_views", |table| {
            table.id();
            table.foreign_id("user_id").constrained().cascade_on_delete();
            table.string("name").length(60);
            table.string("query_string").length(1000);
            table.unique(["user_id", "name"]);
        })
        .await
}
