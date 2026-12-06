use laravel::db::AnyTransaction;

pub async fn migrate(tx: &mut AnyTransaction<'_>) -> laravel::Result<()> {
    tx.schema()
        .create("access_rules", |table| {
            table.id();
            table.foreign_id("server_id").constrained().cascade_on_delete();
            table.string("ip").length(45).index();
            table.integer("port");
            table.string("purpose").nullable();
            table
                .foreign_id("created_by")
                .nullable()
                .references("users")
                .null_on_delete();
            table.string("created_ip").length(45);
            table.timestamp("expires_at").index();
            table.timestamp("revoked_at").nullable();
            table.string("status").length(20).default("pending").index();
            table.text("notes").nullable();
            table.timestamps();
        })
        .await?;

    tx.schema()
        .create("access_events", |table| {
            table.id();
            table
                .foreign_id("rule_id")
                .nullable()
                .references("access_rules")
                .null_on_delete();
            table.foreign_id("server_id").constrained().cascade_on_delete();
            table.string("action").length(20).index();
            table.string("ip").length(45);
            table.integer("port").nullable();
            table.string("result").length(20).index();
            table.text("output").nullable();
            table
                .foreign_id("actor_id")
                .nullable()
                .references("users")
                .null_on_delete();
            table.string("actor_ip").length(45).nullable();
            table.timestamp("created_at").index();
        })
        .await
}
