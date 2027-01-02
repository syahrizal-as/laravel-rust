use laravel::db::Transaction;

pub async fn migrate(tx: &mut Transaction<'_>) -> laravel::Result<()> {
    tx.schema()
        .create("server_ports", |table| {
            table.id();
            table.foreign_id("server_id").constrained().cascade_on_delete();
            table.integer("port");
            table.string("status").length(20);
            table.timestamp("checked_at");
            table.unique(["server_id", "port"]);
        })
        .await
}
