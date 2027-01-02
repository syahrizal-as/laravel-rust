use laravel::auth::Authenticated;
use laravel::prelude::*;

use crate::actions::traffic::flag_event;
use crate::models::{EventCheck, Server, ServerPolicy, User};

#[laravel::input]
#[validate(anyone)]
pub struct EventCheckInput {
    #[validate(required, max_length(45))]
    ip: String,
    #[validate(required, max_length(255))]
    path: String,
    #[validate(required, one_of(["logged", "checked"]))]
    verdict: String,
}

pub async fn store(
    Authenticated(user): Authenticated<User>,
    server: Server,
    Valid(input): Valid<EventCheckInput>,
) -> laravel::Result<Redirect> {
    user.authorize(ServerPolicy::check_events, &server).await?;

    if !flag_event(server.id, user.id, &input.ip, &input.path, &input.verdict).await? {
        return Err(laravel::abort(404));
    }

    Ok(Redirect::back())
}

pub async fn destroy(
    Authenticated(user): Authenticated<User>,
    server: Server,
    event_check: EventCheck,
) -> laravel::Result<Redirect> {
    user.authorize(ServerPolicy::check_events, &server).await?;
    if event_check.server_id != server.id {
        return Err(laravel::abort(404));
    }

    event_check.delete().await?;

    Ok(Redirect::back())
}
