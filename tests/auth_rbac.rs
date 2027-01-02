use app::actions::seed_rbac;
use app::models::{AuditLog, Permission, Role, User};
use laravel::model::create;
use laravel::testing::prelude::*;

#[laravel::test]
async fn guests_are_redirected_to_login_and_login_page_renders(app: Application) {
    app.get("/dashboard").await.assert_redirect_to("/login");
    app.get("/access-control").await.assert_redirect_to("/login");

    app.get("/login")
        .await
        .assert_ok()
        .assert_inertia()
        .component("Auth/Login");
}

#[laravel::test]
async fn owner_can_login_see_all_dynamic_menus_and_logout(app: Application) {
    seed_rbac().await.unwrap();

    let owner = create!(User::factory() {
        email: "owner@hermes.local",
        password: "secret-password",
    })
    .await
    .unwrap();
    owner.assign_role("owner").await.unwrap();

    app.post("/login")
        .json(json!({
            "email": "owner@hermes.local",
            "password": "secret-password",
            "remember": false,
        }))
        .await
        .assert_redirect_to("/dashboard")
        .assert_authenticated_as(&owner);

    app.get("/dashboard")
        .acting_as(&owner)
        .await
        .assert_ok()
        .assert_inertia()
        .component("Dashboard")
        .equals("auth.user.email", "owner@hermes.local")
        .has("navigation.6")
        .missing("navigation.7");

    let login_audit = AuditLog::query()
        .filter(AuditLog::action.eq("auth.login"))
        .first()
        .await
        .unwrap();
    assert!(login_audit.is_some());

    app.post("/logout")
        .acting_as(&owner)
        .await
        .assert_redirect_to("/login")
        .assert_guest();

    let logout_audit = AuditLog::query()
        .filter(AuditLog::action.eq("auth.logout"))
        .first()
        .await
        .unwrap();
    assert!(logout_audit.is_some());
}

#[laravel::test]
async fn login_is_throttled_after_five_wrong_passwords(app: Application) {
    let user = create!(User::factory() {
        email: "owner@hermes.local",
        password: "secret-password",
    })
    .await
    .unwrap();
    let login = |email: &str, password: &str| {
        app.post("/login")
            .json(json!({ "email": email, "password": password, "remember": false }))
    };

    for _ in 0..5 {
        login(&user.email, "wrong-password")
            .await
            .assert_status(422)
            .assert_guest();
    }

    login(&user.email, "secret-password")
        .await
        .assert_status(429)
        .assert_guest();

    login("someone-else@hermes.local", "wrong-password")
        .await
        .assert_status(422);
}

#[laravel::test]
async fn viewer_receives_filtered_dynamic_menus_and_is_denied_write_access(app: Application) {
    seed_rbac().await.unwrap();

    let viewer = create!(User::factory() {
        email: "viewer@hermes.local",
        password: "secret-password",
    })
    .await
    .unwrap();
    viewer.assign_role("viewer").await.unwrap();

    app.get("/dashboard")
        .acting_as(&viewer)
        .await
        .assert_ok()
        .assert_inertia()
        .component("Dashboard")
        .has("navigation.4")
        .missing("navigation.5");

    app.get("/access-control").acting_as(&viewer).await.assert_forbidden();

    app.post("/access-control/role-permissions")
        .acting_as(&viewer)
        .json(json!({
            "role_id": 1,
            "permission_id": 1,
            "enabled": false,
        }))
        .await
        .assert_forbidden();
}

#[laravel::test]
async fn service_and_disabled_accounts_cannot_sign_in(app: Application) {
    seed_rbac().await.unwrap();

    let service_user = create!(User::factory() {
        email: "worker@hermes.local",
        password: "secret-password",
    })
    .await
    .unwrap();
    service_user.assign_role("service").await.unwrap();

    app.post("/login")
        .json(json!({
            "email": "worker@hermes.local",
            "password": "secret-password",
        }))
        .await
        .assert_invalid(&["email"]);

    let _disabled_user = create!(User::factory().disabled() {
        email: "disabled@hermes.local",
        password: "secret-password",
    })
    .await
    .unwrap();

    app.post("/login")
        .json(json!({
            "email": "disabled@hermes.local",
            "password": "secret-password",
        }))
        .await
        .assert_invalid(&["email"]);
}

#[laravel::test]
async fn owner_can_toggle_role_permission_and_audit_log_is_recorded(app: Application) {
    seed_rbac().await.unwrap();

    let owner = create!(User::factory() {
        email: "owner@hermes.local",
    })
    .await
    .unwrap();
    owner.assign_role("owner").await.unwrap();

    let viewer_role = Role::query()
        .filter(Role::name.eq("viewer"))
        .first()
        .await
        .unwrap()
        .unwrap();
    let audit_perm = Permission::query()
        .filter(Permission::name.eq("audit_logs.view"))
        .first()
        .await
        .unwrap()
        .unwrap();

    app.post("/access-control/role-permissions")
        .acting_as(&owner)
        .json(json!({
            "role_id": viewer_role.id,
            "permission_id": audit_perm.id,
            "enabled": true,
        }))
        .await
        .assert_redirect();

    let audit = AuditLog::query()
        .filter(AuditLog::action.eq("rbac.permission_toggled"))
        .first()
        .await
        .unwrap();
    assert!(audit.is_some());
}
