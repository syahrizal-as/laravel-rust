use laravel::db::AnyTransaction;

pub async fn migrate(tx: &mut AnyTransaction<'_>) -> laravel::Result<()> {
    tx.schema()
        .create("roles", |table| {
            table.id();
            table.string("name").unique();
            table.string("guard_name").default("web");
            table.string("description").nullable();
            table.timestamps();
        })
        .await?;

    tx.schema()
        .create("permissions", |table| {
            table.id();
            table.string("name").unique();
            table.string("guard_name").default("web");
            table.string("description").nullable();
            table.timestamps();
        })
        .await?;

    tx.schema()
        .create("role_has_permissions", |table| {
            table.foreign_id("role_id").constrained().cascade_on_delete();
            table
                .foreign_id("permission_id")
                .constrained()
                .cascade_on_delete();
            table.primary(["role_id", "permission_id"]);
        })
        .await?;

    tx.schema()
        .create("user_roles", |table| {
            table.foreign_id("user_id").constrained().cascade_on_delete();
            table.foreign_id("role_id").constrained().cascade_on_delete();
            table.primary(["user_id", "role_id"]);
        })
        .await?;

    tx.schema()
        .create("menus", |table| {
            table.id();
            table
                .foreign_id("parent_id")
                .nullable()
                .references("menus")
                .null_on_delete();
            table.string("title");
            table.string("route_name").unique();
            table.string("href");
            table.string("icon");
            table.string("permission_name").nullable().index();
            table.integer("sort_order").default(0);
            table.boolean("is_active").default(true);
            table.timestamps();
        })
        .await
}
