//! Image registries: where built images are stored so that other servers can fetch them.

use axum::Form;
use axum::extract::{Path, State};
use axum::response::Redirect;
use maud::{Html, html};
use serde::Deserialize;
use sqlx::Row;

use crate::access::Actor;
use crate::error::{AppResult, bad};
use crate::exec::Target;
use crate::orgs::clean_name;
use crate::swarm::RegistryAuth;
use crate::util::{is_host, now_iso, quote, random};
use crate::{App, jobs, servers, ui};

pub struct Registry {
    pub name: String,
    pub auth: RegistryAuth,
    prefix: String,
}

/// Signs in inside a subshell whose credentials disappear with it. `command` runs signed in.
pub fn signed_in(auth: &RegistryAuth, command: &str) -> String {
    format!(
        "(
login=$(mktemp -d); trap 'rm -rf \"$login\"' EXIT; export DOCKER_CONFIG=\"$login\"
printf %s {} | docker login --username {} --password-stdin -- {} >\"$login/out\" 2>&1 || {{ cat \"$login/out\" >&2; echo 'Signing in to the registry failed.' >&2; exit 1; }}
{command}
)
",
        quote(&auth.password),
        quote(&auth.username),
        address(auth),
    )
}

fn address(auth: &RegistryAuth) -> String {
    if auth.server.is_empty() {
        String::new()
    } else {
        quote(&auth.server)
    }
}

impl Registry {
    pub async fn load(app: &App, org: &str, id: &str) -> AppResult<Self> {
        let r = sqlx::query(
            r#"select "registryName", "registryUrl", username, password, coalesce("imagePrefix", '')
               from registry where "registryId" = $1 and "organizationId" = $2"#,
        )
        .bind(id)
        .bind(org)
        .fetch_one(&app.pool)
        .await?;
        Ok(Self {
            name: r.get(0),
            auth: RegistryAuth {
                server: r.get(1),
                username: r.get(2),
                password: r.get(3),
            },
            prefix: r.get(4),
        })
    }

    /// The full name of an image there. Docker accepts only small letters in it.
    pub fn image(&self, name: &str) -> String {
        let prefix = Some(self.prefix.trim_matches('/'))
            .filter(|p| !p.is_empty())
            .unwrap_or(&self.auth.username)
            .to_lowercase();
        match self.auth.server.as_str() {
            "" => format!("{prefix}/{name}"),
            server => format!("{server}/{prefix}/{name}"),
        }
    }

    pub fn push(&self, image: &str) -> String {
        let remote = self.image(image);
        let command = format!(
            "docker tag {} {remote} && docker push --quiet {remote}",
            quote(image),
            remote = quote(&remote)
        );
        format!(
            "echo {}\n{}",
            quote(&format!("Sending the image to {}.", self.name)),
            signed_in(&self.auth, &command)
        )
    }

    pub fn pull(&self, image: &str) -> String {
        let remote = quote(&self.image(image));
        let command = format!(
            "docker pull --quiet {remote} && docker tag {remote} {}",
            quote(image)
        );
        signed_in(&self.auth, &command)
    }
}

/// The organization's registries, as (id, name).
pub async fn options(app: &App, actor: &Actor) -> AppResult<Vec<(String, String)>> {
    Ok(sqlx::query(
        r#"select "registryId", "registryName" from registry where "organizationId" = $1 order by "registryName""#,
    )
    .bind(&actor.org_id)
    .fetch_all(&app.pool)
    .await?
    .iter()
    .map(|r| (r.get(0), r.get(1)))
    .collect())
}

fn fields(r: Option<&Registry>) -> Html {
    let text = |f: fn(&Registry) -> &str| r.map_or("", f);
    html! {
        label { "Name" input name="name" required maxlength="100" value=(text(|r| &r.name)); }
        label { "Address (empty for Docker Hub)" input name="url" value=(text(|r| &r.auth.server)) placeholder="ghcr.io" autocapitalize="off"; }
        label { "User name" input name="username" required value=(text(|r| &r.auth.username)) autocomplete="off" autocapitalize="off"; }
        label { "Password or access token" input name="password" type="password" autocomplete="new-password" required[r.is_none()]
            placeholder=[r.map(|_| "Saved. Leave empty to keep it.")]; }
        label { "Folder for the images (empty for the user name)" input name="prefix" value=(text(|r| &r.prefix)) placeholder="my-company" autocapitalize="off"; }
    }
}

pub async fn list(State(app): State<App>, actor: Actor) -> AppResult<Html> {
    let mut registries = Vec::new();
    for (id, _) in options(&app, &actor).await? {
        let registry = Registry::load(&app, &actor.org_id, &id).await?;
        registries.push((id, registry));
    }
    let servers = servers::all(&app, &actor).await?;
    Ok(ui::page(
        &actor,
        "Registry",
        html! {
            p.muted { "A registry keeps the images OpenDeploy builds. An application needs one when it is built on another server than it runs on, or when it runs on several nodes of a Swarm." }
            @for (id, r) in &registries {
                h2 { (r.name) }
                p { code { (r.image("application")) } }
                @if !servers.is_empty() {
                    form method="post" action=(format!("/registries/{id}/login")) {
                        label { "Server" select name="server" { @for (id, name) in &servers { option value=(id) { (name) } } } }
                        button name="action" value="in" { "Sign in there" } " "
                        button.quiet name="action" value="out" { "Sign out there" }
                    }
                    p.muted { "Signing in tests the password. It also lets Compose files and Dockerfiles on that server use private images of this registry. Docker saves the password on the server until you sign out." }
                }
                details {
                    summary { "Edit" }
                    form method="post" action=(format!("/registries/{id}")) { (fields(Some(r))) button { "Save registry" } }
                }
                (ui::action(&format!("/registries/{id}/delete"), "Delete",
                    Some("Delete this registry from OpenDeploy? Images in it are kept."), &[]))
            }
            h2 { "Add a registry" }
            form method="post" action="/registries" { (fields(None)) button { "Add registry" } }
        },
    ))
}

#[derive(Deserialize)]
pub struct RegistryInput {
    name: String,
    url: String,
    username: String,
    password: String,
    prefix: String,
}

fn is_address(s: &str) -> bool {
    let (host, port) = s.split_once(':').unwrap_or((s, "443"));
    is_host(host) && port.parse::<u16>().is_ok_and(|p| p > 0)
}

fn is_prefix(s: &str) -> bool {
    s.split('/').all(|part| {
        part.starts_with(|c: char| c.is_ascii_alphanumeric())
            && part.ends_with(|c: char| c.is_ascii_alphanumeric())
            && part
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || "._-".contains(c))
    })
}

impl RegistryInput {
    /// The address without a scheme, and the checked prefix.
    fn check(&self) -> AppResult<(&str, Option<&str>)> {
        clean_name(&self.name)?;
        let url = self.url.trim();
        let url = url
            .strip_prefix("https://")
            .unwrap_or(url)
            .trim_end_matches('/');
        if !url.is_empty() && !is_address(url) {
            return bad(
                "Enter only the host name of the registry, such as ghcr.io or localhost:5000.",
            );
        }
        let user = self.username.trim();
        if user.is_empty() || user.chars().any(char::is_control) {
            return bad("Enter a user name.");
        }
        let prefix = self.prefix.trim().trim_matches('/');
        if !is_prefix(if prefix.is_empty() { user } else { prefix }) {
            return bad(
                "Enter a folder for the images. It may have letters, digits, dots, dashes and slashes.",
            );
        }
        Ok((url, Some(prefix).filter(|p| !p.is_empty())))
    }
}

pub async fn create(
    State(app): State<App>,
    actor: Actor,
    Form(i): Form<RegistryInput>,
) -> AppResult<Redirect> {
    let (url, prefix) = i.check()?;
    if i.password.is_empty() {
        return bad("Enter a password or access token.");
    }
    sqlx::query(
        r#"insert into registry ("registryId", "registryName", "registryUrl", username, password, "imagePrefix", "createdAt", "organizationId")
           values ($1, $2, $3, $4, $5, $6, $7, $8)"#,
    )
    .bind(random(21))
    .bind(i.name.trim())
    .bind(url)
    .bind(i.username.trim())
    .bind(&i.password)
    .bind(prefix)
    .bind(now_iso())
    .bind(&actor.org_id)
    .execute(&app.pool)
    .await?;
    Ok(Redirect::to("/registries"))
}

pub async fn update(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(i): Form<RegistryInput>,
) -> AppResult<Redirect> {
    let (url, prefix) = i.check()?;
    let old = Registry::load(&app, &actor.org_id, &id).await?;
    // Otherwise a new address would receive the password that was saved for the old one.
    if i.password.is_empty() && old.auth.server != url {
        return bad("Enter the password again, because the address has changed.");
    }
    sqlx::query(
        r#"update registry set "registryName" = $2, "registryUrl" = $3, username = $4,
               password = coalesce(nullif($5, ''), password), "imagePrefix" = $6
           where "registryId" = $1"#,
    )
    .bind(&id)
    .bind(i.name.trim())
    .bind(url)
    .bind(i.username.trim())
    .bind(&i.password)
    .bind(prefix)
    .execute(&app.pool)
    .await?;
    Ok(Redirect::to("/registries"))
}

pub async fn delete(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
) -> AppResult<Redirect> {
    Registry::load(&app, &actor.org_id, &id).await?;
    let used: Option<String> = sqlx::query_scalar(
        r#"select name from application where $1 in ("registryId", "buildRegistryId", "rollbackRegistryId") limit 1"#,
    )
    .bind(&id)
    .fetch_optional(&app.pool)
    .await?;
    if let Some(name) = used {
        return bad(format!(
            "The application {name} uses this registry. Choose another one there first."
        ));
    }
    sqlx::query(r#"delete from registry where "registryId" = $1"#)
        .bind(&id)
        .execute(&app.pool)
        .await?;
    Ok(Redirect::to("/registries"))
}

/// Credentials that are not saved, checked like those of the form.
pub fn typed(server: &str, username: &str, password: &str) -> AppResult<RegistryAuth> {
    let input = RegistryInput {
        name: "test".into(),
        url: server.into(),
        username: username.into(),
        password: password.into(),
        prefix: String::new(),
    };
    let (server, _) = input.check()?;
    Ok(RegistryAuth {
        server: server.into(),
        username: username.trim().into(),
        password: password.into(),
    })
}

/// Signs in with a folder of its own, so the server keeps its own credentials.
pub async fn test(target: &Target, auth: &RegistryAuth) -> AppResult<()> {
    let script = format!(
        "set -e
DOCKER_CONFIG=$(mktemp -d)
export DOCKER_CONFIG
trap 'rm -rf \"$DOCKER_CONFIG\"' EXIT
printf %s {} | docker login --username {} --password-stdin -- {} >/dev/null",
        quote(&auth.password),
        quote(&auth.username),
        address(auth)
    );
    target.root_secret(&script).await?.ok()?;
    Ok(())
}

#[derive(Deserialize)]
pub struct LoginInput {
    server: String,
    action: String,
}

pub async fn login(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(i): Form<LoginInput>,
) -> AppResult<Redirect> {
    let registry = Registry::load(&app, &actor.org_id, &id).await?;
    let (view, target) = servers::open(&app, &actor, &i.server).await?;
    let (name, server, auth) = (&registry.name, &view.name, &registry.auth);
    let (title, script) = if i.action == "out" {
        let script = format!("docker logout {}", address(auth));
        (format!("Sign out of {name} on {server}"), script)
    } else {
        let script = format!(
            "printf %s {} | docker login --username {} --password-stdin -- {} 2>&1",
            quote(&auth.password),
            quote(&auth.username),
            address(auth)
        );
        (format!("Sign in to {name} on {server}"), script)
    };
    let url = jobs::spawn(&app, &actor, title, |job| async move {
        target.root_secret_job(&script, &job).await
    })
    .await?;
    Ok(Redirect::to(&url))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn registry(server: &str, username: &str, prefix: &str) -> Registry {
        Registry {
            name: "R".into(),
            auth: RegistryAuth {
                server: server.into(),
                username: username.into(),
                password: "it's".into(),
            },
            prefix: prefix.into(),
        }
    }

    #[test]
    fn image_names() {
        assert_eq!(registry("", "Me", "").image("web:d-1"), "me/web:d-1");
        assert_eq!(
            registry("ghcr.io", "me", "Org/x").image("web"),
            "ghcr.io/org/x/web"
        );
    }

    #[test]
    fn addresses_and_prefixes() {
        for good in ["ghcr.io", "localhost:5000", "1.2.3.4:80"] {
            assert!(is_address(good), "{good}");
        }
        for bad in ["a/b", "a:0", "a:x", "$(id)", "a b", ""] {
            assert!(!is_address(bad), "{bad}");
        }
        assert!(is_prefix("org/team-1") && is_prefix("Me"));
        for bad in ["", "a//b", "-a", "a b", "a:1", "../x"] {
            assert!(!is_prefix(bad), "{bad}");
        }
    }

    #[test]
    fn passwords_are_quoted() {
        let script = registry("r.io", "me", "").push("web:d-1");
        assert!(
            script.contains(r"printf %s 'it'\''s' | docker login"),
            "{script}"
        );
    }
}
