use laravel::db::Transaction;

pub async fn migrate(tx: &mut Transaction<'_>) -> laravel::Result<()> {
    tx.schema()
        .create("system_settings", |table| {
            table.id();
            table.string("setting_key").unique();
            table.text("setting_value");
            table.timestamps();
        })
        .await
}
