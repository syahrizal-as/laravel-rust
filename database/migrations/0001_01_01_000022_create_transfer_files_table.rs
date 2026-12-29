use laravel::db::AnyTransaction;

pub async fn migrate(tx: &mut AnyTransaction<'_>) -> laravel::Result<()> {
    tx.schema()
        .create("transfer_files", |table| {
            table.id();
            table
                .foreign_id("transfer_run_id")
                .constrained()
                .cascade_on_delete();
            // Relative to the source folder: the same name may exist in several subfolders.
            table.text("relative_path");
            table.big_integer("size");
            table.timestamp("modtime");
            table.string("status").length(20).default("pending");
            table.text("error").nullable();
            table.timestamp("sent_at").nullable();
            table.timestamps();
            table.unique(["transfer_run_id", "relative_path"]);
            table.index(["status"]);
            // One version of a file is its path, size and modtime together.
            table.index(["relative_path", "size", "modtime"]);
        })
        .await?;

    // How many of the host's per-file events this run has already applied.
    tx.schema()
        .alter("transfer_runs", |table| {
            table.integer("file_events_seen").default(0);
        })
        .await
}
