use laravel::auth::Auth;
use laravel::hash::Password;
use laravel::inertia::{self, Inertia, Page, props};
use laravel::model::update;
use laravel::prelude::*;
use laravel::rate_limit::{self, Limit};
use laravel::validation::{ValidRequest, invalid};

use crate::http::handlers::dashboard;
use crate::models::{AuditLog, User};

#[laravel::input]
#[validate(anyone)]
pub struct LoginInput {
    #[transform(lowercase)]
    #[validate(required, email)]
    pub email: String,
    #[validate(required)]
    pub password: Password,
    #[serde(default)]
    pub remember: bool,
}

#[laravel::auth::page(login)]
pub async fn show_login() -> Page {
    inertia::render("Auth/Login", props! {})
}

pub async fn login(auth: Auth<User>, form: ValidRequest<LoginInput>) -> laravel::Result<Redirect> {
    let limit = Limit::per_minute(5);
    let ip = form.request().ip().to_string();
    let key = format!("login:{}|{}", form.email.to_lowercase(), ip);

    rate_limit::check(&key, limit).await??;

    let mut user = match auth.attempt(&form.email, &form.password).remember(form.remember).await {
        Ok(user) => user,
        Err(err) => {
            rate_limit::hit(&key, limit).await?;
            return Err(err);
        }
    };

    if !user.is_active() || user.has_role("service").await? {
        auth.logout().await?;
        AuditLog::record(
            Some(user.id),
            "auth.login_denied",
            "user",
            Some(user.id.to_string()),
            Some(serde_json::json!({
                "email": user.email,
                "reason": "inactive_or_service_account",
            })),
            Some(ip),
        )
        .await?;

        invalid!(
            email => "This account is not permitted to sign in to the dashboard."
        );
    }

    update!(user {
        last_login_at: Some(laravel::now()),
    })
    .await?;

    AuditLog::record(
        Some(user.id),
        "auth.login",
        "user",
        Some(user.id.to_string()),
        Some(serde_json::json!({
            "email": user.email,
            "name": user.name,
        })),
        Some(ip),
    )
    .await?;

    Ok(Redirect::intended(dashboard::show, ()))
}

pub async fn logout(auth: Auth<User>, inertia: Inertia, request: Request) -> laravel::Result<Redirect> {
    let actor_id = auth.user().await?.map(|u| u.id);
    let ip = Some(request.ip().to_string());

    auth.logout().await?;
    inertia.clear_history();

    AuditLog::record(
        actor_id,
        "auth.logout",
        "user",
        actor_id.map(|id| id.to_string()),
        None,
        ip,
    )
    .await?;

    Ok(Redirect::to("/login"))
}
