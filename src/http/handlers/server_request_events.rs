use laravel::auth::Authenticated;
use laravel::prelude::*;
use laravel::validation::{Validate, invalid};
use serde::Deserialize;

use crate::actions::traffic::{EventFilters, EventPage, QuickFilter, TrafficRange, list_events};
use crate::models::{Server, ServerPolicy, User};

#[laravel::query]
pub struct EventsQuery {
    #[default]
    pub range: TrafficRange,
    #[default]
    filter: FilterInput,
    #[default = true]
    group: bool,
    #[default = 1]
    #[validate(min_value(1))]
    pub page: u64,
    #[default = 50]
    #[validate(min_value(1), max_value(200))]
    pub per_page: u64,
}

// Text rather than enums, because an ignored filter would show or export unrelated requests...
#[derive(Default, Deserialize, Validate)]
#[serde(default)]
struct FilterInput {
    path: Option<String>,
    ip: Option<String>,
    domain: Option<String>,
    asn: Option<i64>,
    country: Option<String>,
    verdict: Option<String>,
    preset: Option<String>,
}

impl EventsQuery {
    pub fn filters(&self) -> laravel::Result<EventFilters> {
        let preset = match self.filter.preset.as_deref() {
            None => None,
            Some("harmful_content") => Some(QuickFilter::HarmfulContent),
            Some("login_attempts") => Some(QuickFilter::LoginAttempts),
            Some("logged_only") => Some(QuickFilter::LoggedOnly),
            Some(_) => invalid!("filter.preset" => "Quick filter tidak dikenal."),
        };
        if let Some(verdict) = self.filter.verdict.as_deref()
            && !["logged", "checked", "blocked"].contains(&verdict)
        {
            invalid!("filter.verdict" => "Verdict tidak dikenal.");
        }

        Ok(EventFilters {
            path: self.filter.path.clone(),
            ip: self.filter.ip.clone(),
            domain: self.filter.domain.clone(),
            asn: self.filter.asn,
            country: self.filter.country.clone(),
            verdict: self.filter.verdict.clone(),
            preset,
        })
    }
}

pub async fn index(
    Authenticated(user): Authenticated<User>,
    server: Server,
    Query(query): Query<EventsQuery>,
) -> laravel::Result<Json<EventPage>> {
    user.authorize(ServerPolicy::view, &server).await?;

    let filters = query.filters()?;
    Ok(Json(
        list_events(
            server.id,
            query.range,
            &filters,
            query.group,
            query.page,
            query.per_page,
        )
        .await?,
    ))
}
