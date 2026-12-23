//! What a person may do in the active organization. Owners and admins may do everything; everyone
//! else gets only what `permits` names, so a new page stays closed to them until it is added here.

use std::collections::HashMap;
use std::ops::Deref;

use axum::extract::{FromRequestParts, MatchedPath, Path, Query};
use axum::http::Method;
use axum::http::request::Parts;
use serde::Deserialize;
use sqlx::{AssertSqlSafe, Row};

use crate::App;
use crate::auth::User;
use crate::error::{AppError, AppResult};

#[derive(Clone, Default)]
pub struct Limits {
    pub projects: Vec<String>,
    pub environments: Vec<String>,
    pub services: Vec<String>,
    pub create_projects: bool,
    pub delete_projects: bool,
    pub create_environments: bool,
    pub delete_environments: bool,
    pub create_services: bool,
    pub delete_services: bool,
    pub docker: bool,
    pub ssh_keys: bool,
    pub git: bool,
    pub traefik_files: bool,
    pub api: bool,
    /// The role comes from the enterprise edition, whose rules are not known here.
    unknown_role: bool,
}

/// The rights an admin can give to a member: form name, database column and text.
pub const RIGHTS: [(&str, &str, &str); 11] = [
    ("create_projects", "canCreateProjects", "Create projects"),
    ("delete_projects", "canDeleteProjects", "Delete projects"),
    (
        "create_environments",
        "canCreateEnvironments",
        "Create environments",
    ),
    (
        "delete_environments",
        "canDeleteEnvironments",
        "Delete environments",
    ),
    (
        "create_services",
        "canCreateServices",
        "Create applications, Compose services and databases",
    ),
    (
        "delete_services",
        "canDeleteServices",
        "Delete applications, Compose services and databases",
    ),
    (
        "docker",
        "canAccessToDocker",
        "Use Docker on every server of this organization",
    ),
    ("ssh_keys", "canAccessToSSHKeys", "Manage SSH keys"),
    ("git", "canAccessToGitProviders", "Connect Git accounts"),
    (
        "traefik_files",
        "canAccessToTraefikFiles",
        "Read the files of the web server",
    ),
    (
        "api",
        "canAccessToAPI",
        "Use the API with keys of their own",
    ),
];

/// Shown in place of a form that a member may not use.
pub const ASK: &str = "Ask an owner or admin of the organization if you need to create one.";

impl Limits {
    pub fn has(&self, right: &str) -> bool {
        match right {
            "create_projects" => self.create_projects,
            "delete_projects" => self.delete_projects,
            "create_environments" => self.create_environments,
            "delete_environments" => self.delete_environments,
            "create_services" => self.create_services,
            "delete_services" => self.delete_services,
            "docker" => self.docker,
            "ssh_keys" => self.ssh_keys,
            "git" => self.git,
            "traefik_files" => self.traefik_files,
            "api" => self.api,
            _ => false,
        }
    }
}

/// Loads the limits of a member, or `None` when the role has none.
pub async fn limits(
    app: &App,
    user: &str,
    organization: &str,
    role: &str,
) -> AppResult<Option<Limits>> {
    match role {
        "owner" | "admin" => return Ok(None),
        "member" => {}
        _ => {
            return Ok(Some(Limits {
                unknown_role: true,
                ..Default::default()
            }));
        }
    }
    let columns = RIGHTS
        .map(|(_, column, _)| format!(r#""{column}""#))
        .join(", ");
    let row = sqlx::query(AssertSqlSafe(format!(
        r#"select "accesedProjects", "accessedEnvironments", "accesedServices", {columns}
           from member where user_id = $1 and organization_id = $2"#
    )))
    .bind(user)
    .bind(organization)
    .fetch_one(&app.pool)
    .await?;
    let right = |name: &str| {
        let position = RIGHTS.iter().position(|(n, _, _)| *n == name);
        row.get::<bool, _>(3 + position.expect("a listed right"))
    };
    Ok(Some(Limits {
        projects: row.get(0),
        environments: row.get(1),
        services: row.get(2),
        create_projects: right("create_projects"),
        delete_projects: right("delete_projects"),
        create_environments: right("create_environments"),
        delete_environments: right("delete_environments"),
        create_services: right("create_services"),
        delete_services: right("delete_services"),
        docker: right("docker"),
        ssh_keys: right("ssh_keys"),
        git: right("git"),
        traefik_files: right("traefik_files"),
        api: right("api"),
        unknown_role: false,
    }))
}

/// A signed-in person who may open the requested page.
#[derive(Clone)]
pub struct Actor {
    pub user: User,
    pub limits: Option<Limits>,
}

impl Deref for Actor {
    type Target = User;
    fn deref(&self) -> &User {
        &self.user
    }
}

impl Actor {
    pub fn is_admin(&self) -> bool {
        self.limits.is_none()
    }

    pub fn may(&self, right: &str) -> bool {
        self.limits.as_ref().is_none_or(|l| l.has(right))
    }

    pub fn sees_service(&self, id: &str) -> bool {
        self.limits
            .as_ref()
            .is_none_or(|l| l.services.iter().any(|s| s == id))
    }

    /// Lists for `$n::text[] is null or id = any($n)`, where null means everything.
    pub fn services(&self) -> Option<&Vec<String>> {
        self.limits.as_ref().map(|l| &l.services)
    }

    pub fn projects(&self) -> Option<&Vec<String>> {
        self.limits.as_ref().map(|l| &l.projects)
    }

    pub fn environments(&self) -> Option<&Vec<String>> {
        self.limits.as_ref().map(|l| &l.environments)
    }

    /// Gives a member access to something they have just created.
    pub async fn created(&self, app: &App, what: Created, id: &str) -> AppResult<()> {
        if self.is_admin() {
            return Ok(());
        }
        let column = match what {
            Created::Project => "accesedProjects",
            Created::Environment => "accessedEnvironments",
            Created::Service => "accesedServices",
        };
        sqlx::query(AssertSqlSafe(format!(
            r#"update member set "{column}" = array_append("{column}", $1) where user_id = $2 and organization_id = $3"#
        )))
        .bind(id)
        .bind(&self.id)
        .bind(&self.org_id)
        .execute(&app.pool)
        .await?;
        Ok(())
    }
}

/// Whether someone who opened a terminal is still signed in and may still use it.
pub async fn still_allowed(app: &App, actor: &Actor, in_container: bool) -> AppResult<bool> {
    Ok(sqlx::query_scalar(
        r#"select exists (select 1 from session s join "user" u on u.id = s.user_id
             join member m on m.user_id = u.id and m.organization_id = $2
               and (m.role in ('owner', 'admin') or ($3 and m.role = 'member' and m."canAccessToDocker"))
           where s.token = $1 and s.expires_at > (now() at time zone 'utc')
             and coalesce(u.banned, false) = false)"#,
    )
    .bind(&actor.token)
    .bind(&actor.org_id)
    .bind(in_container)
    .fetch_one(&app.pool)
    .await?)
}

pub enum Created {
    Project,
    Environment,
    Service,
}

fn permits(l: &Limits, reads: bool, route: &str, id: &str, in_container: bool) -> bool {
    let route = route.trim_start_matches('/');
    let (area, rest) = route.split_once('/').unwrap_or((route, ""));
    let project = l.projects.iter().any(|p| p == id);
    let service = l.services.iter().any(|s| s == id);
    match area {
        "account" => true,
        "organizations" => reads && matches!(rest, "" | "{id}/icon/image"),
        _ if l.unknown_role => false,
        "jobs" => reads || rest == "{id}/stop",
        "home" | "overview" | "search" => reads,
        "projects" => match rest {
            "" => reads || l.create_projects,
            "{id}"
            | "{id}/env"
            | "{id}/services"
            | "{id}/tags"
            | "{id}/rename"
            | "{id}/environments/rename" => project,
            "{id}/copy" => project && l.create_projects,
            "{id}/environments/copy" => project && l.create_environments,
            "{id}/delete" => project && l.delete_projects,
            "{id}/environments" => project && l.create_environments,
            "{id}/environments/delete" => project && l.delete_environments,
            _ => false,
        },
        "applications" | "compose" | "databases" => match rest {
            "" => reads || l.create_services,
            "{id}/delete" | "{kind}/{id}/delete" | "{kind}/{id}/rebuild" => {
                service && l.delete_services
            }
            "{id}/images" => false,
            "{id}/copy" | "{kind}/{id}/copy" | "{id}/move" | "{kind}/{id}/move" => {
                service && l.create_services
            }
            _ => service,
        },
        "templates" | "deploy" => l.create_services,
        // These load the service they belong to, and `swarm::load` checks the access to it.
        "backups" | "volume-backups" | "schedules" => true,
        "ssh-keys" => l.ssh_keys,
        "git-accounts" => l.git,
        "api" => l.git && rest.starts_with("providers/"),
        "servers" => {
            let docker = rest == "{id}/docker" || rest.starts_with("{id}/docker/");
            let terminal = matches!(rest, "{id}/terminal" | "{id}/terminal/connect");
            let files = rest == "{id}/web/files";
            (l.docker && (docker || (terminal && in_container)))
                || (reads && l.traefik_files && files)
                || (reads && (l.docker || l.traefik_files) && rest.is_empty())
        }
        _ => false,
    }
}

#[derive(Deserialize)]
struct ContainerQuery {
    #[serde(default)]
    container: String,
}

impl Actor {
    /// For API operations, which name the page that does the same.
    pub fn check(&self, reads: bool, route: &str, id: &str) -> AppResult<()> {
        match &self.limits {
            Some(l) if !permits(l, reads, route, id, false) => Err(AppError::Forbidden(NO_ACCESS)),
            _ => Ok(()),
        }
    }
}

const NO_ACCESS: &str =
    "You do not have access to this. An owner or admin of the organization can give it to you.";

impl FromRequestParts<App> for Actor {
    type Rejection = AppError;

    async fn from_request_parts(parts: &mut Parts, app: &App) -> AppResult<Self> {
        let user = User::from_request_parts(parts, app).await?;
        let limits = limits(app, &user.id, &user.org_id, &user.role).await?;
        if let Some(l) = &limits {
            let route = parts.extensions.get::<MatchedPath>().cloned();
            let route = route.as_ref().map_or("", |r| r.as_str());
            let ids = Path::<HashMap<String, String>>::from_request_parts(parts, app).await;
            let id = ids
                .ok()
                .and_then(|Path(mut p)| p.remove("id"))
                .unwrap_or_default();
            let in_container = Query::<ContainerQuery>::try_from_uri(&parts.uri)
                .is_ok_and(|q| !q.container.is_empty());
            let reads = parts.method == Method::GET || parts.method == Method::HEAD;
            if !permits(l, reads, route, &id, in_container) {
                return Err(AppError::Forbidden(NO_ACCESS));
            }
        }
        Ok(Actor { user, limits })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn member() -> Limits {
        Limits {
            projects: vec!["p1".into()],
            services: vec!["s1".into()],
            ..Default::default()
        }
    }

    #[test]
    fn members_start_with_only_their_own_services() {
        let m = member();
        for route in [
            "/applications/{id}/deploy",
            "/databases/{kind}/{id}/env",
            "/compose/{id}/domains/{domain}/delete",
        ] {
            assert!(permits(&m, false, route, "s1", false), "{route}");
            assert!(!permits(&m, false, route, "s2", false), "{route}");
        }
        for route in [
            "/applications",
            "/applications/{id}/delete",
            "/applications/{id}/images",
            "/registries",
            "/ai",
            "/ai/explain",
            "/ai/suggestions/{id}",
            "/telemetry",
            "/telemetry/servers/{id}",
            "/dns",
            "/dns/{id}",
            "/dns/{id}/records",
            "/vaults",
            "/vaults/{id}",
            "/vaults/{id}/names",
            "/databases/{kind}/{id}/delete",
            "/databases/{kind}/{id}/rebuild",
            "/servers/{id}/builds",
            "/servers/{id}/security",
            "/servers/{id}/gpu",
            "/servers/{id}/web/requests",
            "/request-cleanup",
            "/services-here",
            "/projects",
            "/projects/{id}/delete",
            "/projects/{id}/environments",
            "/organizations",
            "/organizations/{id}/rename",
            "/members",
            "/members/{id}",
            "/storage",
            "/tags",
            "/tags/{id}",
            "/opendeploy-backup",
            "/opendeploy-backup/restore",
            "/certificates",
            "/panel-domain",
            "/panel-close",
            "/panel-address",
            "/panel-address/detect",
            "/ssh-keys",
            "/templates/{id}",
            "/servers",
            "/servers/{id}/docker/prune",
            "/servers/{id}/nodes",
            "/servers/{id}/nodes/join",
            "/servers/{id}/networks",
            "/servers/{id}/command",
            "/something-new",
            "",
        ] {
            assert!(!permits(&m, false, route, "s1", false), "{route}");
        }
    }

    #[test]
    fn docker_access_stops_at_containers() {
        let m = Limits {
            docker: true,
            ..member()
        };
        assert!(permits(&m, true, "/servers", "", false));
        assert!(permits(&m, false, "/servers/{id}/docker/prune", "x", false));
        assert!(permits(
            &m,
            true,
            "/servers/{id}/terminal/connect",
            "x",
            true
        ));
        assert!(!permits(
            &m,
            true,
            "/servers/{id}/terminal/connect",
            "x",
            false
        ));
        assert!(!permits(&m, true, "/servers/{id}/files", "x", true));
        assert!(!permits(&m, false, "/servers", "", false));
        assert!(!permits(&m, true, "/servers/{id}", "x", false));
        assert!(!permits(&m, true, "/servers/{id}/web/files", "x", false));
        let m = Limits {
            traefik_files: true,
            ..member()
        };
        assert!(permits(&m, true, "/servers/{id}/web/files", "x", false));
        assert!(!permits(&m, false, "/servers/{id}/web/files", "x", false));
        assert!(!permits(&m, true, "/servers/{id}/web", "x", false));
        assert!(!permits(&m, true, "/servers/{id}/docker", "x", false));
    }

    #[test]
    fn unknown_roles_get_only_their_account() {
        let l = Limits {
            services: vec!["s1".into()],
            docker: true,
            unknown_role: true,
            ..Default::default()
        };
        assert!(permits(&l, true, "/account", "", false));
        assert!(!permits(&l, true, "/applications/{id}", "s1", false));
        assert!(!permits(&l, true, "/jobs", "", false));
    }
}
