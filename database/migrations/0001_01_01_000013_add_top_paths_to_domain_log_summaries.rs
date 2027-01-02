use laravel::db::Transaction;

pub async fn migrate(tx: &mut Transaction<'_>) -> laravel::Result<()> {
    tx.schema()
        .alter("domain_log_summaries", |table| {
            table.json("top_paths").default("[]");
        })
        .await
}
