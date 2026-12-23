use laravel::db::AnyTransaction;

pub async fn migrate(tx: &mut AnyTransaction<'_>) -> laravel::Result<()> {
    tx.schema()
        .create("transfer_runs", |table| {
            table.id();
            table.foreign_id("server_id").constrained().cascade_on_delete();
            table
                .foreign_id("user_id")
                .nullable()
                .references("users")
                .null_on_delete();
            table.string("run_id").length(40);
            table.string("mode").length(10);
            table.string("source_id").length(64);
            table.text("source_path");
            table.string("remote_id").length(64);
            table.text("remote_target");
            table.string("file_list_id").length(64).nullable();
            table.date("date_from").nullable();
            table.date("date_to").nullable();
            table.string("status").length(20);
            table.integer("exit_code").nullable();
            table.text("log_tail").nullable();
            table.timestamp("started_at");
            table.timestamp("finished_at").nullable();
            table.unique(["server_id", "run_id"]);
            table.index(["status"]);
        })
        .await
}
