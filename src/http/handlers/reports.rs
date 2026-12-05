use laravel::auth::Authenticated;
use laravel::inertia::{self, Page, props};
use laravel::prelude::*;

use crate::actions::build_weekly_report;
use crate::models::{RbacPolicy, User};

pub async fn weekly(Authenticated(user): Authenticated<User>) -> laravel::Result<Page> {
    user.authorize(RbacPolicy::view_reports, ()).await?;

    let report = build_weekly_report().await?;

    Ok(inertia::render(
        "Reports/Weekly",
        props! {
            report,
        },
    ))
}
