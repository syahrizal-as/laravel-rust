use laravel::auth::Authenticated;
use laravel::prelude::*;

use crate::actions::traffic::{RankBy, Ranking, TrafficRange, rank_attacks};
use crate::models::{Server, ServerPolicy, User};

#[laravel::query]
pub struct AttacksQuery {
    #[default]
    range: TrafficRange,
    by: RankBy,
}

pub async fn show(
    Authenticated(user): Authenticated<User>,
    server: Server,
    Query(query): Query<AttacksQuery>,
) -> laravel::Result<Json<Ranking>> {
    user.authorize(ServerPolicy::view, &server).await?;

    Ok(Json(rank_attacks(server.id, query.range, query.by).await?))
}
