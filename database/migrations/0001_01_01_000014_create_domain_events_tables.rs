use laravel::db::AnyTransaction;

pub async fn migrate(tx: &mut AnyTransaction<'_>) -> laravel::Result<()> {
    tx.schema()
        .create("ingest_tokens", |table| {
            table.id();
            table.foreign_id("server_id").constrained().cascade_on_delete();
            table.string("name").length(100);
            table.text("secret_hash");
            table.json("scopes").default("[\"events\"]");
            table.timestamp("last_used_at").nullable();
            table.timestamp("revoked_at").nullable();
            table.timestamp("created_at");
        })
        .await?;

    tx.schema()
        .create("domain_events", |table| {
            table.id();
            table.foreign_id("server_id").constrained().cascade_on_delete();
            table.string("domain").length(255).index();
            table.string("kind").length(30).index();
            table.timestamp("occurred_at").index();
            table.timestamp("received_at").index();
            table.string("user_ref").length(120).nullable();
            table.string("ip").length(45).nullable();
            table.string("path").length(255).nullable();
            table.string("message").length(300).nullable();
            table.string("severity").length(20).nullable();
            table.string("event_hash").length(64).unique();

            table.index(["server_id", "domain", "kind", "occurred_at"]);
        })
        .await
}
