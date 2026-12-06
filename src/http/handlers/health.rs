use laravel::auth::Authenticated;
use laravel::db;
use laravel::http::StatusCode;
use laravel::prelude::*;
use serde_json::json;

use crate::models::{MonitoringRun, RbacPolicy, User};

pub async fn live() -> Json<serde_json::Value> {
    Json(json!({ "status": "live" }))
}

pub async fn ready() -> (StatusCode, Json<serde_json::Value>) {
    let db_ok = db::query!("SELECT 1").scalar::<i32>().await.is_ok();
    if !db_ok {
        return (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(json!({ "status": "not_ready", "database": "error" })),
        );
    }

    let phase2_rules_seeded = db::query!("SELECT 1 FROM rule_policies WHERE code = 'APP_EXCEPTION_NEW' LIMIT 1")
        .scalar::<i32>()
        .await
        .ok()
        .flatten()
        .is_some();

    if phase2_rules_seeded {
        (
            StatusCode::OK,
            Json(json!({ "status": "ready", "database": "ok", "rule_policies": "ok" })),
        )
    } else {
        (
            StatusCode::OK,
            Json(json!({
                "status": "ready",
                "database": "ok",
                "rule_policies": "warning",
                "warning": "APP_EXCEPTION_NEW missing; run ./mon-app sentinel:seed-checks"
            })),
        )
    }
}

pub async fn deep(Authenticated(user): Authenticated<User>) -> laravel::Result<Json<serde_json::Value>> {
    user.authorize(RbacPolicy::view_dashboard, ()).await?;

    let db_ok = db::query!("SELECT 1").scalar::<i32>().await.is_ok();
    let queue_depth = db::query!("SELECT COUNT(*) FROM jobs")
        .scalar::<i64>()
        .await
        .ok()
        .flatten()
        .unwrap_or(0);
    let last_run = MonitoringRun::query()
        .order_by(MonitoringRun::started_at.desc())
        .first()
        .await?;

    Ok(Json(json!({
        "status": if db_ok { "healthy" } else { "degraded" },
        "database": db_ok,
        "queue_depth": queue_depth,
        "last_monitoring_run": last_run.map(|r| json!({
            "id": r.id,
            "status": r.status,
            "started_at": r.started_at,
            "expected_jobs": r.expected_jobs,
            "completed_jobs": r.completed_jobs,
        })),
    })))
}
