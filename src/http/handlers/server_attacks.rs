use laravel::auth::Authenticated;
use laravel::inertia::{self, Page, props};
use laravel::prelude::*;

use crate::actions::traffic::{RankBy, Ranking, TrafficRange, rank_attacks};
use crate::models::{Server, ServerPolicy, User};

#[laravel::query]
pub struct AttacksQuery {
    #[default]
    range: TrafficRange,
    by: RankBy,
}

pub async fn index(Authenticated(user): Authenticated<User>, server: Server) -> laravel::Result<Page> {
    user.authorize(ServerPolicy::view, &server).await?;

    Ok(inertia::render("Servers/Attacks", props! { server }))
}

pub async fn show(
    Authenticated(user): Authenticated<User>,
    server: Server,
    Query(query): Query<AttacksQuery>,
) -> laravel::Result<Json<Ranking>> {
    user.authorize(ServerPolicy::view, &server).await?;

    Ok(Json(rank_attacks(server.id, query.range, query.by).await?))
}
