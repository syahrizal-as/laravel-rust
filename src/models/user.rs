use laravel::auth::{Authenticatable, RememberToken};
use laravel::db;
use laravel::hash::PasswordHash;
use laravel::model::{Faker, IntoCreate, create, factory, model};
use laravel::time::Timestamp;

#[model]
#[derive(Authenticatable)]
pub struct User {
    pub id: i64,
    pub name: String,
    pub email: String,
    pub email_verified_at: Option<Timestamp>,
    #[serde(skip)]
    pub password: PasswordHash,
    #[serde(skip)]
    pub remember_token: Option<RememberToken>,
    #[default]
    pub status: String,
    pub last_login_at: Option<Timestamp>,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
}

impl User {
    pub fn is_active(&self) -> bool {
        self.status == "active"
    }

    pub async fn roles(&self) -> laravel::Result<Vec<String>> {
        let user_id = self.id;
        db::query!(
            "SELECT r.name
             FROM roles r
             INNER JOIN user_roles ur ON ur.role_id = r.id
             WHERE ur.user_id = {user_id}
             ORDER BY r.name ASC"
        )
        .select_as::<String>()
        .await
    }

    pub async fn permissions(&self) -> laravel::Result<Vec<String>> {
        let user_id = self.id;
        db::query!(
            "SELECT DISTINCT p.name
             FROM permissions p
             INNER JOIN role_has_permissions rhp ON rhp.permission_id = p.id
             INNER JOIN user_roles ur ON ur.role_id = rhp.role_id
             WHERE ur.user_id = {user_id}
             ORDER BY p.name ASC"
        )
        .select_as::<String>()
        .await
    }

    pub async fn has_role(&self, role_name: &str) -> laravel::Result<bool> {
        let user_id = self.id;
        let matched = db::query!(
            "SELECT 1
             FROM roles r
             INNER JOIN user_roles ur ON ur.role_id = r.id
             WHERE ur.user_id = {user_id} AND r.name = {role_name}
             LIMIT 1"
        )
        .scalar::<i32>()
        .await?;

        Ok(matched.is_some())
    }

    pub async fn has_permission(&self, permission_name: &str) -> laravel::Result<bool> {
        if !self.is_active() {
            return Ok(false);
        }

        let user_id = self.id;
        let matched = db::query!(
            "SELECT 1
             FROM permissions p
             INNER JOIN role_has_permissions rhp ON rhp.permission_id = p.id
             INNER JOIN user_roles ur ON ur.role_id = rhp.role_id
             WHERE ur.user_id = {user_id} AND p.name = {permission_name}
             LIMIT 1"
        )
        .scalar::<i32>()
        .await?;

        Ok(matched.is_some())
    }

    pub async fn assign_role(&self, role_name: &str) -> laravel::Result<()> {
        let user_id = self.id;
        db::query!(
            "INSERT INTO user_roles (user_id, role_id)
             SELECT {user_id}, id FROM roles WHERE name = {role_name}
             ON CONFLICT (user_id, role_id) DO NOTHING"
        )
        .insert()
        .await?;

        Ok(())
    }

    pub async fn sync_roles(&self, role_names: &[&str]) -> laravel::Result<()> {
        let user_id = self.id;
        db::query!("DELETE FROM user_roles WHERE user_id = {user_id}")
            .delete()
            .await?;

        for role_name in role_names {
            self.assign_role(role_name).await?;
        }

        Ok(())
    }
}

#[factory(User)]
pub struct UserFactory;

impl UserFactory {
    fn definition(fake: &mut Faker) -> impl IntoCreate<User> {
        create!(User {
            name: fake.name(),
            email: fake.unique().email(),
            email_verified_at: laravel::now(),
            password: "password",
            status: "active",
        })
    }

    pub fn unverified(self) -> Self {
        self.state(|user, _| user.email_verified_at(None::<Timestamp>))
    }

    pub fn disabled(self) -> Self {
        self.state(|user, _| user.status("disabled"))
    }
}
