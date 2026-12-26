use laravel::db;
use laravel::model::create;

use crate::models::{Menu, Permission, Role};

const ROLES: &[(&str, &str)] = &[
    ("owner", "Full observability, inventory, policy, user, and audit access"),
    (
        "operator",
        "Operational triage, alert acknowledgement, and maintenance windows",
    ),
    ("viewer", "Read-only dashboard, alerts, and reports"),
    (
        "service",
        "Non-interactive service identity (scheduler/worker/notifier)",
    ),
];

const PERMISSIONS: &[(&str, &str)] = &[
    ("dashboard.view", "View fleet dashboard"),
    ("servers.view", "View server inventory and details"),
    ("servers.manage", "Create and update servers and checks"),
    ("maintenance.manage", "Create and manage maintenance windows"),
    ("alerts.view", "View alert center and alert details"),
    ("alerts.acknowledge", "Acknowledge open alerts with notes"),
    ("alerts.resolve", "Administratively resolve alerts"),
    ("reports.view", "View weekly reports"),
    ("audit_logs.view", "View append-only audit trail"),
    ("users.manage", "Manage users and role assignments"),
    ("roles.manage", "Manage roles, permissions, and dynamic menus"),
    ("access.manage", "Manage self-service trusted IP and fail2ban unban"),
    ("ops.run", "Run restricted Git ops (status, log, pull) via gateway"),
    ("transfers.run", "Move allowlisted server files to cloud storage"),
    (
        "transfers.manage",
        "Manage transfer source folders and Google Drive remotes",
    ),
];

const ROLE_PERMISSIONS: &[(&str, &[&str])] = &[
    (
        "owner",
        &[
            "dashboard.view",
            "servers.view",
            "servers.manage",
            "maintenance.manage",
            "alerts.view",
            "alerts.acknowledge",
            "alerts.resolve",
            "reports.view",
            "audit_logs.view",
            "users.manage",
            "roles.manage",
            "access.manage",
            "ops.run",
            "transfers.run",
            "transfers.manage",
        ],
    ),
    (
        "operator",
        &[
            "dashboard.view",
            "servers.view",
            "maintenance.manage",
            "alerts.view",
            "alerts.acknowledge",
            "reports.view",
            "access.manage",
            "ops.run",
            "transfers.run",
        ],
    ),
    (
        "viewer",
        &["dashboard.view", "servers.view", "alerts.view", "reports.view"],
    ),
    ("service", &[]),
];

/// Title, route name, href, icon, required permission, and sort order.
type MenuSeed = (
    &'static str,
    &'static str,
    &'static str,
    &'static str,
    Option<&'static str>,
    i32,
);

const MENUS: &[MenuSeed] = &[
    (
        "Dashboard",
        "dashboard.index",
        "/dashboard",
        "layout-dashboard",
        Some("dashboard.view"),
        10,
    ),
    (
        "Servers",
        "servers.index",
        "/servers",
        "server",
        Some("servers.view"),
        20,
    ),
    (
        "Alerts",
        "alerts.index",
        "/alerts",
        "bell-ring",
        Some("alerts.view"),
        30,
    ),
    (
        "Weekly Report",
        "reports.weekly",
        "/reports/weekly",
        "file-bar-chart",
        Some("reports.view"),
        40,
    ),
    (
        "Security Scanner",
        "security_scanner.index",
        "/admin/security-scanner",
        "shield-alert",
        Some("servers.view"),
        45,
    ),
    (
        "Audit Logs",
        "audit_logs.index",
        "/audit-logs",
        "shield-check",
        Some("audit_logs.view"),
        50,
    ),
    (
        "Access Control",
        "rbac.index",
        "/access-control",
        "key-round",
        Some("roles.manage"),
        60,
    ),
];

pub async fn seed_rbac() -> laravel::Result<()> {
    for (name, description) in PERMISSIONS {
        if Permission::query()
            .filter(Permission::name.eq(*name))
            .first()
            .await?
            .is_none()
        {
            create!(Permission {
                name: (*name).to_owned(),
                description: Some((*description).to_owned()),
            })
            .await?;
        }
    }

    for (name, description) in ROLES {
        if Role::query().filter(Role::name.eq(*name)).first().await?.is_none() {
            create!(Role {
                name: (*name).to_owned(),
                description: Some((*description).to_owned()),
            })
            .await?;
        }
    }

    for (role_name, perms) in ROLE_PERMISSIONS {
        if let Some(role) = Role::query().filter(Role::name.eq(*role_name)).first().await? {
            for perm in *perms {
                role.give_permission(perm).await?;
            }
        }
    }

    db::query!("DELETE FROM menus WHERE route_name = 'access.index'")
        .delete()
        .await?;

    for (title, route_name, href, icon, permission_name, sort_order) in MENUS {
        let route_name = *route_name;
        let existing = db::query!("SELECT id FROM menus WHERE route_name = {route_name}")
            .select_one()
            .await?;

        if existing.is_none() {
            create!(Menu {
                parent_id: None,
                title: (*title).to_owned(),
                route_name: route_name.to_owned(),
                href: (*href).to_owned(),
                icon: (*icon).to_owned(),
                permission_name: permission_name.map(str::to_owned),
                sort_order: *sort_order,
                is_active: true,
            })
            .await?;
        }
    }

    Ok(())
}
