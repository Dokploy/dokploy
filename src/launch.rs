//! Puts a repository online from nothing but its address.

use axum::Form;
use axum::extract::{Query, State};
use axum::response::Redirect;
use maud::{Html, html};
use serde::Deserialize;
use serde_json::json;
use sqlx::Row;

use crate::access::{ASK, Actor};
use crate::build::{self, Access, Source};
use crate::error::{AppError, AppResult, bad};
use crate::exec::Target;
use crate::jobs::Job;
use crate::orgs::clean_name;
use crate::{
    App, apps, auto, crypto, databases, domains, git, jobs, projects, servers, swarm, traefik, ui,
};

#[derive(Default, Deserialize)]
pub struct Asked {
    #[serde(default)]
    repository: String,
    #[serde(default)]
    environment: String,
}

#[derive(Deserialize)]
pub struct Input {
    repository: String,
    #[serde(default)]
    branch: String,
    #[serde(default)]
    folder: String,
    #[serde(default)]
    name: String,
    #[serde(default)]
    environment: String,
    #[serde(default)]
    server: String,
    #[serde(default)]
    key: String,
    #[serde(default)]
    env: String,
    services: Option<String>,
    address: Option<String>,
}

/// What people copy from their browser, taken apart.
#[derive(Debug, Default, PartialEq)]
struct Place {
    url: String,
    branch: String,
    folder: String,
    name: String,
}

impl Place {
    fn read(text: &str) -> AppResult<Self> {
        let text = text.trim().trim_end_matches('/');
        let text = text.strip_prefix("git clone ").unwrap_or(text).trim();
        let ssh = text.starts_with("ssh://") || text.contains('@') && !text.contains("://");
        let known = [
            "github.com/",
            "gitlab.com/",
            "bitbucket.org/",
            "codeberg.org/",
        ];
        let url = if ssh || text.contains("://") {
            text.to_string()
        } else if text.split('/').next().is_some_and(|h| h.contains('.'))
            || known.iter().any(|h| text.starts_with(h))
        {
            format!("https://{text}")
        } else if text.split('/').filter(|p| !p.is_empty()).count() == 2 {
            format!("https://github.com/{text}")
        } else {
            return bad(
                "Paste the address of a repository, such as https://github.com/owner/name.",
            );
        };
        let mut place = Self::default();
        let url = url.split(['?', '#']).next().unwrap_or("");
        // https://github.com/owner/name/tree/main/apps/web, with /-/ before it on GitLab.
        let (url, rest) = match (ssh, url.split_once("/-/tree/").or(url.split_once("/tree/"))) {
            (false, Some((url, rest))) => (url, rest),
            _ => (url, ""),
        };
        let (branch, folder) = rest.split_once('/').unwrap_or((rest, ""));
        place.branch = branch.into();
        place.folder = folder.into();
        place.url = url.into();
        let last = url.rsplit(['/', ':']).next().unwrap_or("");
        place.name = last.trim_end_matches(".git").into();
        if place.name.is_empty() || !build::is_git_url(url) {
            return bad("This is not the address of a repository.");
        }
        Ok(place)
    }
}

pub async fn form(State(app): State<App>, actor: Actor, Query(q): Query<Asked>) -> AppResult<Html> {
    if !actor.may("create_services") {
        return Err(AppError::Forbidden(ASK));
    }
    let environments = databases::environments(&app, &actor).await?;
    let servers = servers::for_services(&app, &actor).await?;
    let keys = sqlx::query(
        r#"select "sshKeyId", name from "ssh-key" where "organizationId" = $1 order by name"#,
    )
    .bind(&actor.org_id)
    .fetch_all(&app.pool)
    .await?;
    Ok(ui::page(
        &actor,
        "Deploy a repository",
        html! {
            p.muted { "Paste its address. The framework, the build, the databases and a free web address are set up for you." }
            form.big method="post" action="/deploy" {
                label { "Repository" input name="repository" value=(q.repository) required autofocus autocapitalize="off" autocomplete="off" spellcheck="false" placeholder="https://github.com/owner/name"; }
                @if servers.len() > 1 { label { "Server" select name="server" { @for (id, name) in &servers { option value=(id) { (name) } } } } }
                (apps::check("services", true, "Set up the databases that the code needs"))
                (apps::check("address", true, "Give it a free web address"))
                details {
                    summary { "More settings" }
                    label { "Name (empty for the name of the repository)" input name="name" maxlength="100"; }
                    label { "Project" select name="environment" {
                        @if actor.may("create_projects") { option value="" { "A new project" } }
                        @for (id, name) in &environments { option value=(id) selected[*id == q.environment] { (name) } }
                    } }
                    label { "Branch (empty for the default one)" input name="branch" autocapitalize="off"; }
                    label { "Folder in the repository" input name="folder" autocapitalize="off" placeholder="/"; }
                    label { "SSH key, for a private repository" select name="key" {
                        option value="" { "None" }
                        @for k in &keys { option value=(k.get::<String, _>(0)) { (k.get::<String, _>(1)) } }
                    } }
                    label { "Variables, one NAME=value per line" textarea name="env" rows="6" spellcheck="false" autocapitalize="off" {} }
                }
                button { "Deploy" }
            }
            p.muted {
                "For private repositories, "
                @if actor.may("git") { a href="/git-accounts" { "connect GitHub, GitLab, Gitea or Bitbucket" } } @else { "ask an admin to connect the Git account" }
                " once. You can also deploy " a href="/applications" { "a Docker image or a zip file" } ", " a href="/compose" { "a Compose file" } " or " a href="/templates" { "a template" } "."
            }
        },
    ))
}

/// The branch that a repository opens with.
async fn default_branch(target: &Target, source: &Source) -> AppResult<String> {
    let out = target
        .root_secret(&build::default_branch_script(source)?)
        .await?;
    let text = match out.ok() {
        Ok(text) => text,
        Err(AppError::Remote(reason)) => {
            return bad(format!(
                "The repository could not be read. Check the address. If it is private, connect its Git account or choose an SSH key first.\n{}",
                reason
                    .lines()
                    .skip(1)
                    .take(3)
                    .collect::<Vec<_>>()
                    .join("\n")
            ));
        }
        Err(e) => return Err(e),
    };
    let branch = text.lines().find_map(|l| {
        l.strip_prefix("ref: refs/heads/")?
            .split_whitespace()
            .next()
    });
    match branch {
        Some(branch) => Ok(branch.into()),
        None => bad("This repository is empty. Push some code to it first."),
    }
}

pub async fn create(
    State(app): State<App>,
    actor: Actor,
    Form(i): Form<Input>,
) -> AppResult<Redirect> {
    if !actor.may("create_services") {
        return Err(AppError::Forbidden(ASK));
    }
    let mut place = Place::read(&i.repository)?;
    for (given, own) in [
        (&i.branch, &mut place.branch),
        (&i.folder, &mut place.folder),
    ] {
        if !given.trim().is_empty() {
            *own = given.trim().to_string();
        }
    }
    let name = match i.name.trim() {
        "" => place.name.clone(),
        name => name.to_string(),
    };
    let name = clean_name(&name)?;
    if !build::is_repo_path(&place.folder) {
        return bad("Enter a folder inside the repository.");
    }
    let choices = servers::for_services(&app, &actor).await?;
    let server = match i.server.as_str() {
        "" => choices
            .first()
            .map(|(id, _)| id.clone())
            .unwrap_or_default(),
        id => id.to_string(),
    };
    servers::check(&app, &actor, &server).await?;
    let (_, target) = servers::open(&app, &actor, &server).await?;

    let account = match i.key.is_empty() && build::is_http_url(&place.url) {
        true => git::account_for(&app, &actor, &place.url).await?,
        false => None,
    };
    if place.branch.is_empty() {
        place.branch = match &account {
            Some(found) => found.default_branch.clone(),
            None => {
                let access = match i.key.as_str() {
                    "" => Access::Open,
                    key => Access::Key(apps::git_key(&app.pool, &actor, key).await?),
                };
                let source = Source {
                    url: place.url.clone(),
                    branch: String::new(),
                    folder: String::new(),
                    submodules: false,
                    access,
                };
                default_branch(&target, &source).await?
            }
        };
    }
    build::check_source(&place.url, &place.branch)?;

    let environment = match i.environment.as_str() {
        "" => {
            if !actor.may("create_projects") {
                return bad("Choose a project.");
            }
            projects::insert(&app, &actor, name, "").await?.1
        }
        id => id.to_string(),
    };
    let id = apps::insert(&app, &actor, name, &server, &environment, "git").await?;
    let base = format!("/applications/{id}");
    match account {
        Some(found) => {
            let choice = git::ChooseInput {
                account: found.account,
                repository: found.path,
                branch: place.branch,
                folder: place.folder,
                trigger: "push".into(),
                submodules: Some("yes".into()),
            };
            git::choose(&app, &actor, "application", &id, choice).await?;
        }
        None => {
            let folder = (!place.folder.is_empty()).then_some(&place.folder);
            let key = (!i.key.is_empty()).then_some(&i.key);
            swarm::update(&app, "application", &id, &json!({
                "customGitUrl": place.url, "customGitBranch": place.branch, "customGitBuildPath": folder,
                "customGitSSHKeyId": key, "enableSubmodules": true,
            }))
            .await?;
        }
    }
    let s = swarm::load(&app, &actor, "application", &id).await?;
    let env = i.env.replace('\r', "");
    s.check(&env)?;
    swarm::update(
        &app,
        "application",
        &id,
        &json!({"env": crypto::encrypt(&env)}),
    )
    .await?;
    auto::set_services(&app, &id, i.services.is_some()).await?;
    if i.address.is_some() {
        // Without one, the application can still run, and its page says how to add an address.
        if let Err(e) = domains::add_free(&app, &actor, &id).await {
            tracing::warn!("no free address for {id}: {e:?}");
        }
    }
    match apps::start_deploy(&app, &actor, &id, Some("First deployment")).await {
        Ok(job) => Ok(Redirect::to(&job)),
        Err(AppError::NotFound) => Ok(Redirect::to(&base)),
        Err(e) => Err(e),
    }
}

/// What is left to do on this machine once somebody owns the install: the web server and the
/// address that free domains are made from.
pub async fn first_steps(app: App, actor: Actor) {
    let email = actor.email.clone();
    let result = async {
        let (_, target) = servers::open(&app, &actor, "local").await?;
        let app_ = app.clone();
        jobs::spawn(
            &app,
            &actor,
            "Set up this server".into(),
            |job| async move {
                finish_server(&target, &email, &job).await?;
                traefik::learn_address(&app_, &target, &job).await
            },
        )
        .await
    };
    if let Err(e) = result.await {
        tracing::warn!("this server was not set up: {e:?}");
    }
}

/// Makes a server ready for everything that OpenDeploy does. What is there already stays.
pub async fn finish_server(target: &Target, email: &str, job: &Job) -> AppResult<()> {
    target.root_job(servers::PREPARE, None, job).await?;
    traefik::install_if_missing(target, email, job).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_what_people_paste() {
        let place = |text| {
            Place::read(text)
                .map(|p| (p.url, p.branch, p.folder, p.name))
                .ok()
        };
        let is = |url: &str, branch: &str, folder: &str, name: &str| {
            Some((url.into(), branch.into(), folder.into(), name.into()))
        };
        let shop = "https://github.com/acme/shop";
        assert_eq!(
            place(" https://github.com/acme/shop/ "),
            is(shop, "", "", "shop")
        );
        assert_eq!(place("github.com/acme/shop"), is(shop, "", "", "shop"));
        assert_eq!(place("acme/shop"), is(shop, "", "", "shop"));
        assert_eq!(
            place("https://github.com/acme/shop?tab=readme"),
            is(shop, "", "", "shop")
        );
        assert_eq!(
            place("https://github.com/acme/shop/tree/dev/apps/web"),
            is(shop, "dev", "apps/web", "shop")
        );
        assert_eq!(
            place("https://gitlab.com/a/b/shop/-/tree/dev"),
            is("https://gitlab.com/a/b/shop", "dev", "", "shop")
        );
        assert_eq!(
            place("git clone https://git.example.com/a/shop.git"),
            is("https://git.example.com/a/shop.git", "", "", "shop")
        );
        assert_eq!(
            place("git@github.com:acme/shop.git"),
            is("git@github.com:acme/shop.git", "", "", "shop")
        );
        for wrong in [
            "",
            "shop",
            "file:///etc/passwd",
            "https://",
            "ext::sh -c x/y",
        ] {
            assert_eq!(place(wrong), None, "{wrong}");
        }
    }
}
