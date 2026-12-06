use laravel::db::AnyTransaction;

pub async fn migrate(tx: &mut AnyTransaction<'_>) -> laravel::Result<()> {
    tx.schema()
        .create("system_settings", |table| {
            table.id();
            table.string("setting_key").unique();
            table.text("setting_value");
            table.timestamps();
        })
        .await
}
