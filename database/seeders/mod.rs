use laravel::db::seeder;
use laravel::model::create;

use crate::actions::seed_rbac;
use crate::models::User;

#[seeder(default, without_events)]
pub async fn database() -> laravel::Result<()> {
    seed_rbac().await?;

    if User::query()
        .filter(User::email.eq("owner@hermes.local"))
        .first()
        .await?
        .is_none()
    {
        let owner = create!(User {
            name: "Hermes Owner",
            email: "owner@hermes.local",
            email_verified_at: laravel::now(),
            password: "password",
            status: "active",
        })
        .await?;

        owner.assign_role("owner").await?;
    }

    Ok(())
}
