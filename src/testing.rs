use laravel::Application;
use laravel::foundation::ApplicationBuilder;

/// Create a fresh application for tests, reading `.env.testing` or `.env` with the overrides below.
pub fn create() -> Application {
    configure().create()
}

pub fn configure() -> ApplicationBuilder {
    let builder = crate::configure().for_testing(env!("CARGO_MANIFEST_DIR")).with_envs([
        ("APP_ENV", "testing"),
        ("APP_DEBUG", "true"),
        ("BCRYPT_ROUNDS", "4"),
        ("BROADCAST_CONNECTION", "discard"),
        ("CACHE_STORE", "memory"),
        ("FEATURE_STORE", "memory"),
        ("INERTIA_SSR", "false"),
        ("MAIL_MAILER", "log"),
        ("OTEL_SDK_DISABLED", "true"),
        ("QUEUE_CONNECTION", "sync"),
        ("SEARCH_ENGINE", "database"),
        ("SESSION_DRIVER", "memory"),
        ("SMS_SENDER", "log"),
        ("WORKFLOW_STORE", "memory"),
    ]);

    assert_safe_test_database();

    builder.refresh_database()
}

fn assert_safe_test_database() {
    let env_path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join(".env.testing");
    let contents = std::fs::read_to_string(&env_path)
        .unwrap_or_else(|_| panic!("Refusing to run tests without {}", env_path.display()));

    let db_url = contents
        .lines()
        .find_map(|line| {
            let trimmed = line.trim();
            if trimmed.starts_with('#') {
                return None;
            }
            trimmed.strip_prefix("DATABASE_URL=").map(str::trim)
        })
        .unwrap_or_else(|| panic!("DATABASE_URL must be explicitly set in .env.testing"));

    let db_name = db_url
        .rsplit('/')
        .next()
        .and_then(|s| s.split('?').next())
        .unwrap_or("");

    assert!(
        db_name.ends_with("_test"),
        "Refusing to run tests against non-test database `{db_name}`"
    );

    let is_local = db_url.contains("@127.0.0.1") || db_url.contains("@localhost") || db_url.contains("@[::1]");
    assert!(is_local, "Refusing to run tests against non-local database URL");
}
