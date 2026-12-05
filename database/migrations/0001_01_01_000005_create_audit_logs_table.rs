use laravel::db::AnyTransaction;

pub async fn migrate(tx: &mut AnyTransaction<'_>) -> laravel::Result<()> {
    tx.schema()
        .create("audit_logs", |table| {
            table.id();
            table
                .foreign_id("actor_id")
                .nullable()
                .references("users")
                .null_on_delete();
            table.string("action").index();
            table.string("target_type").index();
            table.string("target_id").nullable();
            table.json("changed_fields").nullable();
            table.string("ip_address").length(45).nullable();
            table.timestamp("created_at").index();
        })
        .await
}
