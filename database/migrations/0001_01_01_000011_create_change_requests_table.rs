use laravel::db::AnyTransaction;

pub async fn migrate(tx: &mut AnyTransaction<'_>) -> laravel::Result<()> {
    tx.schema()
        .create("change_requests", |table| {
            table.id();
            table.string("kind").length(40).index();
            table.foreign_id("server_id").constrained().cascade_on_delete();
            table
                .foreign_id("requested_by")
                .nullable()
                .references("users")
                .null_on_delete();
            table.string("requester_ip").length(45);
            table.json("payload");
            table.string("status").length(20).default("pending").index();
            table.string("nonce").length(64).unique();
            table.timestamp("expires_at").index();
            table.big_integer("telegram_message_id").nullable();
            table.big_integer("decided_by_telegram").nullable();
            table.timestamp("decided_at").nullable();
            table.timestamp("applied_at").nullable();
            table.text("result").nullable();
            table.timestamps();
        })
        .await
}
