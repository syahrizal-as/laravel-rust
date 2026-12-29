use laravel::db::AnyTransaction;

pub async fn migrate(tx: &mut AnyTransaction<'_>) -> laravel::Result<()> {
    // At most this many files, oldest first; null moves every file the filters pick.
    tx.schema()
        .alter("transfer_runs", |table| {
            table.integer("file_limit").nullable();
        })
        .await
}
