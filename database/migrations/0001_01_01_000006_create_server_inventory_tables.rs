use laravel::db::AnyTransaction;

pub async fn migrate(tx: &mut AnyTransaction<'_>) -> laravel::Result<()> {
    tx.schema()
        .create("servers", |table| {
            table.id();
            table.string("label").unique();
            table.string("hostname");
            table.string("provider");
            table.string("environment").default("production");
            table.string("lifecycle_status").default("active").index();
            table.string("timezone").default("Asia/Jakarta");
            table.string("owner_team").nullable();
            table.json("public_domains").default("[]");
            table.string("collector_type").default("ssh");
            table.string("secret_reference").nullable();
            table.json("tags").default("[]");
            table.timestamps();
        })
        .await?;

    tx.schema()
        .create("endpoints", |table| {
            table.id();
            table.foreign_id("server_id").constrained().cascade_on_delete();
            table.string("endpoint_type");
            table.string("host");
            table.integer("port");
            table.string("path").nullable();
            table.boolean("enabled").default(true);
            table.timestamps();
        })
        .await?;

    tx.schema()
        .create("maintenance_windows", |table| {
            table.id();
            table.foreign_id("server_id").constrained().cascade_on_delete();
            table.string("reason");
            table.timestamp("starts_at").index();
            table.timestamp("ends_at").index();
            table.boolean("allow_critical_security_drift").default(true);
            table
                .foreign_id("created_by")
                .nullable()
                .references("users")
                .null_on_delete();
            table.timestamps();
        })
        .await
}
