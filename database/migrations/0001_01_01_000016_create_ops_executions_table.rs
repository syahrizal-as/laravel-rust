use laravel::db::AnyTransaction;

pub async fn migrate(tx: &mut AnyTransaction<'_>) -> laravel::Result<()> {
    tx.schema()
        .create("ops_executions", |table| {
            table.id();
            table.foreign_id("server_id").constrained().cascade_on_delete();
            table
                .foreign_id("user_id")
                .nullable()
                .references("users")
                .null_on_delete();
            table.string("app_id").length(80);
            table.string("app_path").length(255);
            table.string("op").length(32);
            table.string("status").length(20);
            table.integer("exit_code").nullable();
            table.text("stdout_tail").nullable();
            table.text("stderr_tail").nullable();
            table.integer("duration_ms").nullable();
            table.timestamp("requested_at");
            table.timestamp("executed_at").nullable();
            table.index(&["server_id", "executed_at"]);
        })
        .await
}
