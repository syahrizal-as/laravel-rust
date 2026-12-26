use laravel::db::AnyTransaction;

pub async fn migrate(tx: &mut AnyTransaction<'_>) -> laravel::Result<()> {
    tx.schema()
        .create("raw_request_events", |table| {
            table.id();
            table.foreign_id("server_id").constrained().cascade_on_delete();
            table.string("domain").length(255);
            table.string("ip").length(45);
            table.string("path").length(255);
            table.string("method").length(10);
            table.small_integer("status");
            table.string("user_agent").length(255).nullable();
            table.string("country_code").length(2).nullable();
            table.big_integer("asn_number").nullable();
            table.string("asn_org").length(255).nullable();
            table
                .enumeration("verdict", ["logged", "checked", "blocked"])
                .default("logged");
            table.timestamp("occurred_at");
            table.timestamp("received_at").index();

            table.index(["server_id", "occurred_at"]);
        })
        .await
}
