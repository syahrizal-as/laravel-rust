use laravel::inertia::{self, Props, props};
use laravel::prelude::*;

use crate::models::{Menu, User};

pub struct HandleInertiaRequests;

impl inertia::Middleware for HandleInertiaRequests {
    fn configure(&self, config: inertia::Config) -> inertia::Config {
        config.encrypt_history(true)
    }

    async fn share(&self, request: &Request) -> laravel::Result<Props> {
        let user: Option<User> = request.user().await?;

        let (auth_payload, navigation) = match user {
            Some(user) => {
                let roles = user.roles().await?;
                let permissions = user.permissions().await?;
                let menus = Menu::for_user(&user).await?;

                (
                    Some(serde_json::json!({
                        "user": user,
                        "roles": roles,
                        "permissions": permissions,
                    })),
                    menus,
                )
            }
            None => (None, Vec::new()),
        };

        Ok(props! {
            name => laravel::config().app.name.clone(),
            status => request.session().ok().and_then(|session| session.get::<String>("status")),
            warning => request.session().ok().and_then(|session| session.get::<String>("warning")),
            auth => auth_payload,
            navigation,
        })
    }

    fn error_page(&self) -> Option<&str> {
        Some("Error")
    }
}
