use laravel::auth::Authenticated;
use laravel::db::col;
use laravel::http::Download;
use laravel::prelude::*;

use crate::actions::traffic::matching_events;
use crate::http::handlers::server_request_events::EventsQuery;
use crate::models::{RawRequestEvent, Server, ServerPolicy, User};

const MAX_ROWS: u64 = 50_000;

pub async fn show(
    Authenticated(user): Authenticated<User>,
    server: Server,
    Query(query): Query<EventsQuery>,
) -> laravel::Result<Download> {
    user.authorize(ServerPolicy::view, &server).await?;

    let events: Vec<RawRequestEvent> = matching_events(server.id, query.range, &query.filters()?)
        .order_by(col("occurred_at").desc())
        .order_by(col("id").desc())
        .limit(MAX_ROWS)
        .get()
        .await?;

    let mut csv =
        String::from("occurred_at,domain,ip,country_code,asn_number,asn_org,method,path,status,verdict,user_agent\r\n");
    for event in events {
        let fields = [
            event.occurred_at.to_string(),
            event.domain,
            event.ip,
            event.country_code.unwrap_or_default(),
            event.asn_number.map(|number| number.to_string()).unwrap_or_default(),
            event.asn_org.unwrap_or_default(),
            event.method,
            event.path,
            event.status.to_string(),
            event.verdict,
            event.user_agent.unwrap_or_default(),
        ];
        csv.push_str(&fields.map(|field| csv_field(&field)).join(","));
        csv.push_str("\r\n");
    }

    Ok(Download::new(format!("events-server-{}.csv", server.id), csv))
}

/// Visitors control the path and user agent, so a leading formula character is neutralized for spreadsheets.
fn csv_field(value: &str) -> String {
    let guard = if value.starts_with(['=', '+', '-', '@']) {
        "'"
    } else {
        ""
    };
    format!("\"{guard}{}\"", value.replace('"', "\"\""))
}
