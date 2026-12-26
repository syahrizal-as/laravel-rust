use std::collections::HashMap;

use laravel::db::{self, Builder, Condition, col};
use laravel::model::create;
use laravel::prelude::*;
use laravel::time::{SignedDuration, Timestamp};
use serde::{Deserialize, Serialize};

use crate::geolite::continent_of;
use crate::models::{EventCheck, RawRequestEvent};

const HARMFUL_PATHS: &str = r"/\.(git|env|aws|ssh)|/wp-config|/phpmyadmin|/vendor/phpunit|/cgi-bin/|/etc/passwd|\.\./|%2e%2e|\.(sql|bak)$|^/xmlrpc\.php$";
const LOGIN_PATHS: &str =
    r"^/(login|signin|auth/login|admin/login|user/login|administrator)([/.]|$)|^/(wp-login|xmlrpc)\.php$";
const RANKING_LIMIT: u64 = 20;
const LIVE_LIMIT: u64 = 50;

/// How far back a request looks, bounded by the 48-hour retention of raw requests.
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize, Enum)]
pub enum TrafficRange {
    #[serde(rename = "1h")]
    Hour,
    #[serde(rename = "6h")]
    SixHours,
    #[default]
    #[serde(rename = "24h")]
    Day,
    #[serde(rename = "48h")]
    TwoDays,
}

impl TrafficRange {
    fn hours(self) -> i64 {
        match self {
            Self::Hour => 1,
            Self::SixHours => 6,
            Self::Day => 24,
            Self::TwoDays => 48,
        }
    }

    fn since(self) -> Timestamp {
        (laravel::now() - SignedDuration::from_hours(self.hours())).into()
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, Enum)]
#[serde(rename_all = "snake_case")]
pub enum RankBy {
    Ip,
    Network,
    Country,
    Site,
    Page,
    Rule,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, Enum)]
#[serde(rename_all = "snake_case")]
pub enum QuickFilter {
    HarmfulContent,
    LoginAttempts,
    LoggedOnly,
}

#[derive(Debug, Default, Serialize)]
pub struct EventFilters {
    pub path: Option<String>,
    pub ip: Option<String>,
    pub domain: Option<String>,
    pub asn: Option<i64>,
    pub country: Option<String>,
    pub verdict: Option<String>,
    pub preset: Option<QuickFilter>,
}

#[derive(Serialize)]
pub struct TrafficOverview {
    requests_in_range: i64,
    since_opened: i64,
    sampled_requests: i64,
    last_received_at: Option<Timestamp>,
    by_continent: Vec<ContinentCount>,
    by_country: Vec<CountryCount>,
    live: Vec<LiveRequest>,
}

#[derive(Serialize)]
struct ContinentCount {
    continent: Option<&'static str>,
    count: i64,
}

#[derive(Serialize, db::FromRow)]
struct CountryCount {
    country_code: Option<String>,
    count: i64,
}

#[derive(Serialize)]
struct LiveRequest {
    id: i64,
    domain: String,
    masked_ip: String,
    country_code: Option<String>,
    asn_number: Option<i64>,
    asn_org: Option<String>,
    method: String,
    path: String,
    status: i16,
    verdict: String,
    occurred_at: Timestamp,
}

#[derive(Serialize)]
pub struct Ranking {
    total: u64,
    items: Vec<RankedItem>,
}

#[derive(Serialize)]
struct RankedItem {
    key: Option<String>,
    label: Option<String>,
    count: i64,
    percentage: f64,
}

#[derive(db::FromRow)]
struct RankedRow {
    key: Option<String>,
    label: Option<String>,
    count: i64,
}

#[derive(Serialize)]
pub struct EventPage {
    matching_requests: u64,
    matching_events: u64,
    histogram: Vec<HourlyCount>,
    events: Vec<EventGroup>,
}

#[derive(Serialize)]
struct HourlyCount {
    hour: Timestamp,
    logged: i64,
    checked: i64,
    blocked: i64,
}

#[derive(Serialize, db::FromRow)]
struct EventGroup {
    ip: String,
    path: String,
    verdict: String,
    domain: String,
    method: String,
    status: i16,
    country_code: Option<String>,
    asn_number: Option<i64>,
    asn_org: Option<String>,
    count: i64,
    last_seen: Timestamp,
}

#[derive(Serialize, db::FromRow)]
pub struct FlaggedEvent {
    id: i64,
    ip: String,
    path: String,
    verdict: String,
    domain: String,
    method: String,
    status: i16,
    country_code: Option<String>,
    asn_number: Option<i64>,
    asn_org: Option<String>,
    count: i64,
    last_seen: Timestamp,
    flagged_at: Timestamp,
    flagged_by: Option<String>,
}

pub async fn traffic_overview(
    server_id: i64,
    range: TrafficRange,
    opened_at: Option<Timestamp>,
    attacks_only: bool,
) -> laravel::Result<TrafficOverview> {
    let by_country: Vec<CountryCount> = events_in(server_id, range)
        .select(("country_code", col("*").count().alias("count")))
        .group_by(["country_code"])
        .order_by(col("*").count().desc())
        .get()
        .await?;
    let live: Vec<RawRequestEvent> = events_in(server_id, range)
        .when(attacks_only, |query| query.filter(is_attack()))
        .order_by(col("occurred_at").desc())
        .order_by(col("id").desc())
        .limit(LIVE_LIMIT)
        .get()
        .await?;
    let since_opened = match opened_at {
        Some(opened_at) => counted_requests(server_id, opened_at).await?,
        None => 0,
    };

    Ok(TrafficOverview {
        requests_in_range: counted_requests(server_id, range.since()).await?,
        since_opened,
        sampled_requests: by_country.iter().map(|row| row.count).sum(),
        last_received_at: last_received_at(server_id).await?,
        by_continent: count_by_continent(&by_country),
        by_country,
        live: live.into_iter().map(LiveRequest::from).collect(),
    })
}

pub async fn rank_attacks(server_id: i64, range: TrafficRange, by: RankBy) -> laravel::Result<Ranking> {
    let attacks = || events_in(server_id, range).filter(is_attack());
    let total = attacks().count().await?;

    let (key, label) = match by {
        RankBy::Ip => (db::raw!("ip"), db::raw!("ip")),
        RankBy::Network => (db::raw!("asn_number::text"), db::raw!("max(asn_org)")),
        RankBy::Country => (db::raw!("country_code"), db::raw!("country_code")),
        RankBy::Site => (db::raw!("domain"), db::raw!("domain")),
        RankBy::Page => (db::raw!("path"), db::raw!("path")),
        RankBy::Rule => (
            db::raw!(
                "CASE WHEN path ~* {HARMFUL_PATHS} THEN 'harmful_content'
                      WHEN method = 'POST' AND path ~* {LOGIN_PATHS} THEN 'login_attempts'
                      ELSE 'refused_by_status' END"
            ),
            db::raw!("NULL::text"),
        ),
    };
    let rows: Vec<RankedRow> = attacks()
        .select((key.alias("key"), label.alias("label"), col("*").count().alias("count")))
        .group_by([db::raw!("1")])
        .order_by(db::raw!("3").desc())
        .order_by(db::raw!("1"))
        .limit(RANKING_LIMIT)
        .get()
        .await?;

    Ok(Ranking {
        total,
        items: rows
            .into_iter()
            .map(|row| RankedItem {
                label: row.label.or_else(|| row.key.clone()),
                key: row.key,
                count: row.count,
                percentage: (row.count as f64 * 1000.0 / total as f64).round() / 10.0,
            })
            .collect(),
    })
}

pub async fn list_events(
    server_id: i64,
    range: TrafficRange,
    filters: &EventFilters,
    group: bool,
    page: u64,
    per_page: u64,
) -> laravel::Result<EventPage> {
    let matching = || matching_events(server_id, range, filters);
    let matching_requests = matching().count().await?;

    let events = if group {
        grouped(matching())
    } else {
        matching().select([db::raw!(
            "ip, path, verdict, domain, method, status, country_code, asn_number, asn_org,
             1::bigint AS count, occurred_at AS last_seen"
        )])
    };
    let matching_events = if group {
        matching()
            .select([db::raw!("count(DISTINCT (ip, path, verdict))")])
            .first::<i64>()
            .await?
            .unwrap_or(0)
            .unsigned_abs()
    } else {
        matching_requests
    };

    Ok(EventPage {
        matching_requests,
        matching_events,
        histogram: hourly_counts(matching(), range).await?,
        events: events
            .order_by(db::raw!("last_seen").desc())
            .order_by("ip")
            .order_by("path")
            .for_page(page, per_page)
            .get()
            .await?,
    })
}

/// Sets an event aside for a manual check, or refreshes its copy. False when no such event is left.
pub async fn flag_event(server_id: i64, user_id: i64, ip: &str, path: &str, verdict: &str) -> laravel::Result<bool> {
    let event: Option<EventGroup> = grouped(
        events_in(server_id, TrafficRange::TwoDays)
            .filter(col("ip").eq(ip))
            .filter(col("path").eq(path))
            .filter(col("verdict").eq(verdict)),
    )
    .first()
    .await?;
    let Some(event) = event else {
        return Ok(false);
    };

    EventCheck::update_or_create(
        EventCheck::server_id.eq(server_id)
            & EventCheck::ip.eq(ip)
            & EventCheck::path.eq(path)
            & EventCheck::verdict.eq(verdict),
        create!(EventCheck {
            server_id,
            user_id: Some(user_id),
            ip: event.ip,
            path: event.path,
            verdict: event.verdict,
            domain: event.domain,
            method: event.method,
            status: event.status,
            country_code: event.country_code,
            asn_number: event.asn_number,
            asn_org: event.asn_org,
            request_count: event.count,
            last_seen: event.last_seen,
            flagged_at: laravel::now(),
        }),
    )
    .await?;

    Ok(true)
}

pub async fn list_event_checks(server_id: i64) -> laravel::Result<Vec<FlaggedEvent>> {
    db::table("event_checks as c")
        .left_join("users as u", col("u.id").eq(col("c.user_id")))
        .filter(col("c.server_id").eq(server_id))
        .select([
            "c.id",
            "c.ip",
            "c.path",
            "c.verdict",
            "c.domain",
            "c.method",
            "c.status",
            "c.country_code",
            "c.asn_number",
            "c.asn_org",
            "c.request_count as count",
            "c.last_seen",
            "c.flagged_at",
            "u.name as flagged_by",
        ])
        .order_by(col("c.flagged_at").desc())
        .get()
        .await
}

/// Raw requests of one server that match the filters, shared by the event list and its CSV export.
pub fn matching_events(server_id: i64, range: TrafficRange, filters: &EventFilters) -> Builder {
    events_in(server_id, range)
        .filter(filters.path.as_deref().map(|path| col("path").contains(path)))
        .filter(filters.ip.as_deref().map(|ip| col("ip").eq(ip)))
        .filter(filters.domain.as_deref().map(|domain| col("domain").eq(domain)))
        .filter(filters.asn.map(|asn| col("asn_number").eq(asn)))
        .filter(
            filters
                .country
                .as_deref()
                .map(|code| col("country_code").eq(code.to_uppercase())),
        )
        .filter(filters.verdict.as_deref().map(|verdict| col("verdict").eq(verdict)))
        .filter(filters.preset.map(|preset| match preset {
            QuickFilter::HarmfulContent => is_harmful(),
            QuickFilter::LoginAttempts => is_login_attempt(),
            QuickFilter::LoggedOnly => col("verdict").eq("logged"),
        }))
}

fn events_in(server_id: i64, range: TrafficRange) -> Builder {
    db::table("raw_request_events")
        .filter(col("server_id").eq(server_id))
        .filter(col("occurred_at").ge(range.since()))
}

fn grouped(query: Builder) -> Builder {
    query
        .select([db::raw!(
            "ip, path, verdict,
             (array_agg(domain ORDER BY occurred_at DESC, id DESC))[1] AS domain,
             (array_agg(method ORDER BY occurred_at DESC, id DESC))[1] AS method,
             (array_agg(status ORDER BY occurred_at DESC, id DESC))[1] AS status,
             (array_agg(country_code ORDER BY occurred_at DESC, id DESC))[1] AS country_code,
             (array_agg(asn_number ORDER BY occurred_at DESC, id DESC))[1] AS asn_number,
             (array_agg(asn_org ORDER BY occurred_at DESC, id DESC))[1] AS asn_org,
             count(*) AS count, max(occurred_at) AS last_seen"
        )])
        .group_by(["ip", "path", "verdict"])
}

/// Without a WAF, an attack is a request that was refused or that probes a sensitive path.
fn is_attack() -> Condition {
    col("verdict").eq("checked") | is_harmful()
}

fn is_harmful() -> Condition {
    db::raw!("path ~* {HARMFUL_PATHS}").into()
}

fn is_login_attempt() -> Condition {
    col("method").eq("POST") & db::raw!("path ~* {LOGIN_PATHS}")
}

/// Raw requests are capped per run, so totals come from the uncapped summaries.
async fn counted_requests(server_id: i64, since: Timestamp) -> laravel::Result<i64> {
    let total = db::query!(
        "SELECT COALESCE(SUM(requests), 0)::bigint FROM domain_log_summaries
         WHERE server_id = {server_id} AND collected_at >= {since}"
    )
    .scalar::<i64>()
    .await?;

    Ok(total.unwrap_or(0))
}

async fn last_received_at(server_id: i64) -> laravel::Result<Option<Timestamp>> {
    db::table("domain_log_summaries")
        .filter(col("server_id").eq(server_id))
        .latest("collected_at")
        .value("collected_at")
        .await
}

fn count_by_continent(countries: &[CountryCount]) -> Vec<ContinentCount> {
    let mut counts: HashMap<Option<&'static str>, i64> = HashMap::new();
    for row in countries {
        *counts
            .entry(row.country_code.as_deref().and_then(continent_of))
            .or_default() += row.count;
    }

    let mut continents: Vec<_> = counts
        .into_iter()
        .map(|(continent, count)| ContinentCount { continent, count })
        .collect();
    continents.sort_by_key(|row| (-row.count, row.continent));
    continents
}

async fn hourly_counts(query: Builder, range: TrafficRange) -> laravel::Result<Vec<HourlyCount>> {
    let rows: Vec<(i64, String, i64)> = query
        .select([db::raw!(
            "(extract(epoch FROM date_trunc('hour', occurred_at)))::bigint, verdict, count(*)"
        )])
        .group_by([db::raw!("1"), db::raw!("2")])
        .get()
        .await?;
    let counts: HashMap<(i64, &str), i64> = rows
        .iter()
        .map(|(hour, verdict, count)| ((*hour, verdict.as_str()), *count))
        .collect();
    let now: Timestamp = laravel::now().into();
    let current_hour = now.as_second() / 3600 * 3600;

    (0..=range.hours())
        .rev()
        .map(|hours_ago| {
            let hour = current_hour - hours_ago * 3600;
            let count = |verdict| counts.get(&(hour, verdict)).copied().unwrap_or(0);
            Ok(HourlyCount {
                hour: Timestamp::from_second(hour)?,
                logged: count("logged"),
                checked: count("checked"),
                blocked: count("blocked"),
            })
        })
        .collect()
}

impl From<RawRequestEvent> for LiveRequest {
    fn from(event: RawRequestEvent) -> Self {
        Self {
            id: event.id,
            domain: event.domain,
            masked_ip: mask_ip(&event.ip),
            country_code: event.country_code,
            asn_number: event.asn_number,
            asn_org: event.asn_org,
            method: event.method,
            path: event.path,
            status: event.status,
            verdict: event.verdict,
            occurred_at: event.occurred_at,
        }
    }
}

fn mask_ip(ip: &str) -> String {
    match ip.split_once('.') {
        Some((first, _)) => format!("{first}.*.*.*"),
        None => format!("{}:*", ip.split(':').next().unwrap_or_default()),
    }
}
