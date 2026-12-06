use laravel::db::AnyTransaction;

pub async fn migrate(tx: &mut AnyTransaction<'_>) -> laravel::Result<()> {
    tx.schema()
        .alter("domain_log_summaries", |table| {
            table.json("top_paths").default("[]");
        })
        .await
}
