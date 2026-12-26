use laravel::auth::Authenticated;
use laravel::inertia::{self, Page, props};
use laravel::prelude::*;

use crate::actions::traffic::{list_event_checks, list_events};
use crate::http::handlers::server_request_events::EventsQuery;
use crate::models::{EventView, Server, ServerPolicy, User};

pub async fn index(
    Authenticated(user): Authenticated<User>,
    server: Server,
    Query(query): Query<EventsQuery>,
) -> laravel::Result<Page> {
    user.authorize(ServerPolicy::view, &server).await?;

    let filters = query.filters()?;
    let events = list_events(server.id, query.range, &filters, true, query.page, query.per_page).await?;
    let checks = list_event_checks(server.id).await?;
    let views = EventView::query()
        .filter(EventView::user_id.eq(user.id))
        .order_by(EventView::name)
        .get()
        .await?;
    let can_check = user.can(ServerPolicy::check_events, &server).await?;

    Ok(inertia::render(
        "Servers/Events",
        props! {
            server,
            range => query.range,
            filters,
            page => query.page,
            per_page => query.per_page,
            events,
            checks,
            views,
            can_check,
        },
    ))
}
