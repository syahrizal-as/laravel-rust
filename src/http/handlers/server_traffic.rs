use laravel::auth::Authenticated;
use laravel::prelude::*;
use laravel::time::Timestamp;

use crate::actions::traffic::{TrafficOverview, TrafficRange, traffic_overview};
use crate::models::{Server, ServerPolicy, User};

#[laravel::query]
pub struct TrafficQuery {
    #[default]
    range: TrafficRange,
    /// When the page was opened, for its "since opened" counter.
    opened_at: Option<Timestamp>,
    #[default]
    attacks_only: bool,
}

pub async fn show(
    Authenticated(user): Authenticated<User>,
    server: Server,
    Query(query): Query<TrafficQuery>,
) -> laravel::Result<Json<TrafficOverview>> {
    user.authorize(ServerPolicy::view, &server).await?;

    Ok(Json(
        traffic_overview(server.id, query.range, query.opened_at, query.attacks_only).await?,
    ))
}
