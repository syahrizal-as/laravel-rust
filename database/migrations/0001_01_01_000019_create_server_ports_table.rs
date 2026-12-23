use laravel::db::AnyTransaction;

pub async fn migrate(tx: &mut AnyTransaction<'_>) -> laravel::Result<()> {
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
