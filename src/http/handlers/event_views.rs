use laravel::auth::Authenticated;
use laravel::model::create;
use laravel::prelude::*;

use crate::models::{EventView, User};

#[laravel::input]
#[validate(anyone)]
pub struct EventViewInput {
    #[validate(required, max_length(60))]
    name: String,
    #[validate(required, max_length(1000))]
    query_string: String,
}

pub async fn store(
    Authenticated(user): Authenticated<User>,
    Valid(input): Valid<EventViewInput>,
) -> laravel::Result<Redirect> {
    EventView::update_or_create(
        EventView::user_id.eq(user.id) & EventView::name.eq(input.name.as_str()),
        create!(EventView {
            user_id: user.id,
            name: input.name.clone(),
            query_string: input.query_string.clone(),
        }),
    )
    .await?;

    Ok(Redirect::back())
}

pub async fn destroy(Authenticated(user): Authenticated<User>, event_view: EventView) -> laravel::Result<Redirect> {
    if event_view.user_id != user.id {
        return Err(laravel::abort(404));
    }

    event_view.delete().await?;

    Ok(Redirect::back())
}
