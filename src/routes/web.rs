use laravel::auth::{Authenticate, RedirectIfAuthenticated};
use laravel::prelude::*;

use crate::http::handlers::{
    access, access_control, alert_acknowledgements, alert_bulk_resolutions, alert_resolutions, alerts, audit_logs,
    auth, dashboard, event_views, health, ops, reports, security_scanner, server_attacks, server_endpoints,
    server_event_checks, server_event_log, server_maintenance, server_probes, server_request_event_exports,
    server_request_events, server_traffic, servers, transfer_previews, transfer_remotes, transfer_run_files,
    transfer_sources, transfers, welcome,
};

pub fn routes(route: &mut Router) {
    route.get("/", welcome::show);
    route.get("/security-posture", security_scanner::show_public);
    route.get("/health/live", health::live);
    route.get("/health/ready", health::ready);

    route.middleware(RedirectIfAuthenticated).group(|route| {
        route.get("/login", auth::show_login);
        route.post("/login", auth::login);
    });

    route.middleware(Authenticate).group(|route| {
        route.post("/logout", auth::logout);
        route.get("/dashboard", dashboard::show);
        route.get("/health/deep", health::deep);

        route.get("/servers", servers::index);
        route.post("/servers", servers::store);
        route.get("/servers/{server}", servers::show);
        route.get("/servers/{server}/domains/{domain}", servers::show_domain);
        route.patch("/servers/{server}", servers::update);
        route.delete("/servers/{server}", servers::destroy);
        route.post("/servers/{server}/endpoints", server_endpoints::store);
        route.patch(
            "/servers/{server}/endpoints/{endpoint}/toggle",
            server_endpoints::toggle,
        );
        route.delete("/servers/{server}/endpoints/{endpoint}", server_endpoints::destroy);
        route.post("/servers/{server}/maintenance", server_maintenance::store);
        route.post("/servers/{server}/probe", server_probes::store);
        route.get("/servers/{server}/traffic", server_traffic::index);
        route.get("/servers/{server}/attacks", server_attacks::index);
        route.get("/servers/{server}/events", server_event_log::index);
        route.post("/servers/{server}/event-checks", server_event_checks::store);
        route.delete(
            "/servers/{server}/event-checks/{event_check}",
            server_event_checks::destroy,
        );
        route.post("/event-views", event_views::store);
        route.delete("/event-views/{event_view}", event_views::destroy);
        route.get("/servers/{server}/ops", ops::index);
        route.post("/servers/{server}/ops/run", ops::run);
        route.get("/servers/{server}/transfers", transfers::index);
        route.post("/servers/{server}/transfers", transfers::store);
        route.post("/servers/{server}/transfers/preview", transfer_previews::store);
        route.post("/servers/{server}/transfers/terminal", transfers::terminal);
        route.get("/servers/{server}/transfers/current", transfers::show);
        route.delete("/servers/{server}/transfers/current", transfers::destroy);
        route.get(
            "/servers/{server}/transfers/{transfer_run}/files",
            transfer_run_files::index,
        );
        route.post("/servers/{server}/transfers/sources", transfer_sources::store);
        route.get("/servers/{server}/transfers/sources/{source}", transfer_sources::show);
        route.delete(
            "/servers/{server}/transfers/sources/{source}",
            transfer_sources::destroy,
        );
        route.post("/servers/{server}/transfers/remotes", transfer_remotes::store);
        route.get("/servers/{server}/transfers/remotes/{remote}", transfer_remotes::show);
        route.patch("/servers/{server}/transfers/remotes/{remote}", transfer_remotes::update);
        route.delete(
            "/servers/{server}/transfers/remotes/{remote}",
            transfer_remotes::destroy,
        );
        route.post("/servers/{server}/ingest-tokens", servers::store_ingest_token);
        route.delete(
            "/servers/{server}/ingest-tokens/{ingest_token}",
            servers::revoke_ingest_token,
        );

        route.get("/api/servers/{server}/traffic", server_traffic::show);
        route.get("/api/servers/{server}/attacks-summary", server_attacks::show);
        route.get("/api/servers/{server}/events", server_request_events::index);
        route.get(
            "/api/servers/{server}/events/export",
            server_request_event_exports::show,
        );

        route.get("/alerts", alerts::index);
        route.post("/alerts/bulk-resolve", alert_bulk_resolutions::store);
        route.get("/alerts/{alert}", alerts::show);
        route.post("/alerts/{alert}/acknowledge", alert_acknowledgements::store);
        route.post("/alerts/{alert}/resolve", alert_resolutions::store);

        route.get("/reports/weekly", reports::weekly);
        route.get("/admin/security-scanner", security_scanner::index);
        route.post("/admin/security-scanner/scan", security_scanner::scan);
        route.get("/audit-logs", audit_logs::index);

        route.get("/access-control", access_control::index);
        route.post("/access-control/role-permissions", access_control::toggle_permission);
        route.post("/access-control/roles", access_control::store_role);
        route.patch("/access-control/roles/{role}", access_control::update_role);
        route.delete("/access-control/roles/{role}", access_control::destroy_role);
        route.post("/access-control/permissions", access_control::store_permission);
        route.patch(
            "/access-control/permissions/{permission}",
            access_control::update_permission,
        );
        route.delete(
            "/access-control/permissions/{permission}",
            access_control::destroy_permission,
        );
        route.post("/access-control/menus", access_control::store_menu);
        route.patch("/access-control/menus/{menu}", access_control::update_menu);
        route.delete("/access-control/menus/{menu}", access_control::destroy_menu);
        route.post("/access-control/users", access_control::store_user);
        route.patch("/access-control/users/{user}", access_control::update_user);
        route.delete("/access-control/users/{user}", access_control::destroy_user);
        route.post("/access-control/telegram", access_control::save_telegram);
        route.post("/access-control/telegram/test", access_control::test_telegram);
        route.post(
            "/access-control/schedules/dispatch",
            access_control::dispatch_all_probes,
        );

        route.get("/access", access::index);
        route.get("/access/whitelist", access::whitelist);
        route.post("/access/unban", access::unban);
        route.post("/access/rules", access::store_rule);
        route.post("/access/rules/bulk-delete", access::bulk_destroy_rules);
        route.delete("/access/rules/{access_rule}", access::destroy_rule);
        route.post("/access/whitelist/delete", access::delete_whitelist_rule);
        route.post("/access/whitelist/delete-bulk", access::delete_whitelist_rules_bulk);
        route.post("/access/whitelist/delete-all", access::delete_all_whitelist_rules);
        route.post(
            "/access/change-requests/{change_request}/approve",
            access::approve_change_request,
        );
        route.post(
            "/access/change-requests/{change_request}/reject",
            access::reject_change_request,
        );
        route.post("/access/lock", access::lock);
    });

    route.fallback(async || laravel::abort(404));
}
