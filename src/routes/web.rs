use laravel::auth::{Authenticate, RedirectIfAuthenticated};
use laravel::prelude::*;

use crate::http::handlers::{
    access, access_control, alert_acknowledgements, alert_resolutions, alerts, audit_logs, auth, dashboard, health,
    reports, security_scanner, server_endpoints, server_maintenance, server_probes, servers, welcome,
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
        route.patch("/servers/{server}", servers::update);
        route.post("/servers/{server}/endpoints", server_endpoints::store);
        route.patch(
            "/servers/{server}/endpoints/{endpoint}/toggle",
            server_endpoints::toggle,
        );
        route.delete("/servers/{server}/endpoints/{endpoint}", server_endpoints::destroy);
        route.post("/servers/{server}/maintenance", server_maintenance::store);
        route.post("/servers/{server}/probe", server_probes::store);

        route.get("/alerts", alerts::index);
        route.get("/alerts/{alert}", alerts::show);
        route.post("/alerts/{alert}/acknowledge", alert_acknowledgements::store);
        route.post("/alerts/{alert}/resolve", alert_resolutions::store);

        route.get("/reports/weekly", reports::weekly);
        route.get("/admin/security-scanner", security_scanner::index);
        route.post("/admin/security-scanner/scan", security_scanner::scan);
        route.get("/audit-logs", audit_logs::index);

        route.get("/access-control", access_control::index);
        route.post("/access-control/role-permissions", access_control::toggle_permission);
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
        route.post("/access/unban", access::unban);
        route.post("/access/rules", access::store_rule);
        route.delete("/access/rules/{rule}", access::destroy_rule);
        route.post("/access/lock", access::lock);
    });

    route.fallback(async || laravel::abort(404));
}
