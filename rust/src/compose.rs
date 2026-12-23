use std::sync::Arc;

use axum::Form;
use axum::extract::{Path, Query, State};
use axum::http::HeaderMap;
use axum::response::{IntoResponse, Redirect, Response};
use maud::{Html, html};
use serde::Deserialize;
use serde_json::{Map, Value, json};
use sqlx::{PgPool, Row};

use crate::access::{ASK, Actor, Created};
use crate::apps::{check, code, describe_commit, git_key, optional};
use crate::build::{self, Source, clone_script, write_file};
use crate::compose_file::{self, Change, Extra, SHARED, command_line};
use crate::domains::{DomainInput, Parsed, check_page, fields, test_host};
use crate::error::{AppError, AppResult, bad};
use crate::exec::Target;
use crate::jobs::Job;
use crate::logs::Choice;
use crate::networks::{self, Chosen, Network};
use crate::notify::{self, Event};
use crate::orgs::clean_name;
use crate::swarm::{self, Service};
use crate::util::{app_name, is_docker_name, now_iso, quote, random};
use crate::{
    App, apps, copies, crypto, databases, git, icons, jobs, mounts, patches, servers, traefik, ui,
    webhook,
};

const OVERRIDE: &str = "dokploy.override.yml";
const LABELS: &str = "dokploy.labels.json";

pub async fn list(State(app): State<App>, actor: Actor) -> AppResult<Html> {
    let rows = sqlx::query(
        r#"select c."composeId", c.name, c."composeStatus"::text, coalesce(s.name, 'This server'), p.name || ' / ' || e.name
           from compose c join environment e on e."environmentId" = c."environmentId"
           join project p on p."projectId" = e."projectId"
           left join server s on s."serverId" = c."serverId"
           where p."organizationId" = $1 and ($2::text[] is null or c."composeId" = any($2)) order by c."createdAt" desc"#,
    )
    .bind(&actor.org_id)
    .bind(actor.services())
    .fetch_all(&app.pool)
    .await?;
    let environments = databases::environments(&app, &actor).await?;
    let servers = servers::for_services(&app, &actor).await?;
    Ok(ui::page(
        &actor,
        "Compose",
        html! {
            @if actor.may("create_services") { p { a href="/templates" { "Start from a template" } @if actor.is_admin() { " or " a href="/ai/suggest" { "ask an AI assistant" } } } }
            @if rows.is_empty() { p.muted { "No Compose services yet." } } @else {
                (ui::table(&["Name", "Status", "Server", "Project"], html! {
                    @for r in &rows {
                        tr {
                            td { a href=(format!("/compose/{}", r.get::<String, _>(0))) { (r.get::<String, _>(1)) } }
                            td { (ui::badge(r.get(2))) }
                            td { (r.get::<String, _>(3)) }
                            td { (r.get::<String, _>(4)) }
                        }
                    }
                }))
            }
            h2 { "New Compose service" }
            @if !actor.may("create_services") { p.muted { (ASK) } }
            @else if environments.is_empty() { p { a href="/projects" { "Create a project" } " first." } }
            @else if servers.is_empty() { p { a href="/servers" { "Add a server" } " first." } }
            @else {
                form method="post" action="/compose" {
                    label { "Name" input name="name" required maxlength="100"; }
                    (place(&servers, &environments))
                    label { "Source" select name="source" {
                        option value="raw" { "Written here" }
                        option value="git" { "Git repository" }
                    } }
                    label { "Type" select name="kind" {
                        option value="docker-compose" { "Docker Compose" }
                        option value="stack" { "Docker Swarm stack" }
                    } }
                    button { "Create service" }
                }
            }
        },
    ))
}

pub fn place(servers: &[(String, String)], environments: &[(String, String)]) -> Html {
    html! {
        label { "Server" select name="server" { @for (id, name) in servers { option value=(id) { (name) } } } }
        label { "Project" select name="environment" { @for (id, name) in environments { option value=(id) { (name) } } } }
    }
}

/// Checks that both belong to the organization and returns the server's database value.
pub async fn check_place<'a>(
    app: &App,
    actor: &Actor,
    server: &'a str,
    environment: &str,
) -> AppResult<Option<&'a str>> {
    if !databases::environments(app, actor)
        .await?
        .iter()
        .any(|(id, _)| id == environment)
    {
        return bad("Choose one of this organization's projects.");
    }
    servers::check(app, actor, server).await?;
    Ok((server != "local").then_some(server))
}

#[derive(Deserialize)]
pub struct CreateInput {
    name: String,
    server: String,
    environment: String,
    source: String,
    kind: String,
}

pub async fn create(
    State(app): State<App>,
    actor: Actor,
    Form(i): Form<CreateInput>,
) -> AppResult<Redirect> {
    let name = clean_name(&i.name)?;
    if !matches!(i.source.as_str(), "raw" | "git")
        || !matches!(i.kind.as_str(), "docker-compose" | "stack")
    {
        return bad("Choose a source and a type.");
    }
    let server = check_place(&app, &actor, &i.server, &i.environment).await?;
    let id = random(21);
    sqlx::query(
        r#"insert into compose ("composeId", name, "appName", "createdAt", "environmentId", "serverId",
             "sourceType", "composeType", "refreshToken", "autoDeploy", "customGitBranch")
           values ($1, $2, $3, $4, $5, $6, $7::"sourceTypeCompose", $8::"composeType", $9, true, 'main')"#,
    )
    .bind(&id)
    .bind(name)
    .bind(app_name(name))
    .bind(now_iso())
    .bind(&i.environment)
    .bind(server)
    .bind(&i.source)
    .bind(&i.kind)
    .bind(random(21))
    .execute(&app.pool)
    .await?;
    actor.created(&app, Created::Service, &id).await?;
    Ok(back(&id))
}

pub async fn load(app: &App, actor: &Actor, id: &str) -> AppResult<Service> {
    swarm::load(app, actor, "compose", id).await
}

fn back(id: &str) -> Redirect {
    Redirect::to(&format!("/compose/{id}"))
}

pub fn is_stack(s: &Service) -> bool {
    s.text("composeType") == "stack"
}

/// The Compose file, relative to the `code` folder.
fn file(s: &Service) -> AppResult<String> {
    if s.text("sourceType") == "raw" {
        return Ok("docker-compose.yml".into());
    }
    let path = s.text("composePath");
    let path = path
        .strip_prefix("./")
        .unwrap_or(path)
        .trim_start_matches('/');
    if path.is_empty() || !build::is_repo_path(path) {
        return bad("The Compose file path is not valid.");
    }
    Ok(path.into())
}

async fn domains(pool: &PgPool, id: &str) -> AppResult<Vec<Value>> {
    Ok(sqlx::query_scalar(
        r#"select to_jsonb(d) from domain d where "composeId" = $1 order by "createdAt""#,
    )
    .bind(id)
    .fetch_all(pool)
    .await?)
}

pub async fn show(
    State(app): State<App>,
    actor: Actor,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> AppResult<Html> {
    let s = load(&app, &actor, &id).await?;
    let base = format!("/compose/{id}");
    let source = s.text("sourceType");
    let domains = domains(&app.pool, &id).await?;
    let deployments = sqlx::query(
        r#"select title, coalesce(description, ''), coalesce(status::text, ''), "logPath", left("createdAt", 16)
           from deployment where "composeId" = $1 order by "createdAt" desc limit 20"#,
    )
    .bind(&id)
    .fetch_all(&app.pool)
    .await?;
    let keys = sqlx::query(
        r#"select "sshKeyId", name from "ssh-key" where "organizationId" = $1 order by name"#,
    )
    .bind(&actor.org_id)
    .fetch_all(&app.pool)
    .await?;
    let place = copies::section(&app, &actor, &s, &base).await?;
    let networks = networks::of_server(&app, &actor.org_id, s.server_id()).await?;
    let joined = s.row["serviceNetworks"]
        .as_array()
        .cloned()
        .unwrap_or_default();
    Ok(ui::page(
        &actor,
        s.name(),
        html! {
            p { @if is_stack(&s) { "Swarm stack" } @else { "Docker Compose" } " in " (s.project.name) " / " (s.environment.name) " " (ui::badge(s.text("composeStatus"))) " " (icons::link(&base, s.text("icon"))) }
            (ui::action(&format!("{base}/deploy"), "Deploy", None, &[]))
            (ui::action(&format!("{base}/start"), "Start", None, &[]))
            (ui::action(&format!("{base}/restart"), "Restart", Some("Restart all containers of this service?"), &[]))
            (ui::action(&format!("{base}/stop"), "Stop", Some("Stop all containers of this service?"), &[]))
            a href=(format!("{base}/logs")) { "Containers and logs" } " "
            a href=(format!("{base}/monitoring")) { "Monitoring" }

            h2 { "Deployments" }
            @if deployments.is_empty() { p.muted { "Not deployed yet." } } @else {
                (ui::table(&["Version", "Status", "Started (UTC)", ""], html! {
                    @for d in &deployments {
                        @let log: String = d.get(3);
                        tr {
                            td { (d.get::<String, _>(0)) br; span.muted { (d.get::<String, _>(1)) } }
                            td { (ui::badge(d.get(2))) }
                            td { (d.get::<String, _>(4).replace('T', " ")) }
                            td { @if let Some(job) = log.strip_prefix("job:") { a href=(format!("/jobs/{job}")) { "Log" } } }
                        }
                    }
                }))
            }

            (apps::history_section(&base, deployments.len()))

            h2 { "Source" }
            @match source {
                "raw" => form method="post" action=(format!("{base}/raw")) {
                    (code("content", s.text("composeFile"), "Compose file"))
                    button { "Save file" }
                },
                "git" => form method="post" action=(format!("{base}/git")) {
                    label { "Repository address" input name="url" value=(s.text("customGitUrl")) required autocapitalize="off" placeholder="https://github.com/owner/repo.git"; }
                    label { "Branch" input name="branch" value=(s.text("customGitBranch")) required autocapitalize="off"; }
                    label { "Compose file" input name="path" value=(s.text("composePath")) required autocapitalize="off"; }
                    label { "SSH key, for a private repository" select name="key" {
                        option value="" { "None" }
                        @for k in &keys {
                            @let kid: String = k.get(0);
                            option value=(kid) selected[kid == s.text("customGitSSHKeyId")] { (k.get::<String, _>(1)) }
                        }
                    } }
                    (check("submodules", s.flag("enableSubmodules"), "Include submodules"))
                    button { "Save source" }
                },
                other if git::kind(other).is_some() => (git::summary(&s, &base)),
                other => p.error { "This service uses " (other) " as its source, which this version cannot deploy yet." }
            }
            (git::switch_form(&s, &base))
            p { a href=(format!("{base}/result")) { "Show the file as it will be deployed" } }
            details {
                summary { "Replace with an exported template" }
                form method="post" action=(format!("{base}/import")) data-confirm="Replace the Compose file, variables, files and domains of this service?" {
                    label { "Exported template (base64)" textarea name="template" required spellcheck="false" {} }
                    p.error { "The Compose file, variables, files and domains of this service are replaced. The volumes stay." }
                    button.danger { "Replace" }
                }
            }

            (patches::link(&s, &base))
            (webhook::section(&s, "compose", &headers))

            h2 { "Environment variables" }
            form method="post" action=(format!("{base}/env")) {
                (code("env", &s.env, "One NAME=value per line. The Compose file reads them as ${NAME}."))
                button { "Save variables" }
            }
            form method="post" action=(format!("{base}/options")) {
                (check("env_file", s.flag("createEnvFile"), "Write the variables to a .env file next to the Compose file"))
                (check("pull", s.flag("pullImages"), "Always download the newest images when deploying"))
                button { "Save options" }
            }

            h2 { "Isolation and names" }
            form method="post" action=(format!("{base}/isolation")) {
                @let isolated = s.flag("isolatedDeployment");
                label { "Keep this service apart from others" select name="mode" {
                    option value="off" { "No, use the shared network for domains" }
                    option value="isolated" selected[isolated] { "Yes, with a network of its own" }
                    option value="suffix" selected[!isolated && s.flag("randomize")] { "Yes, with a suffix on all names" }
                } }
                (check("volumes", s.flag("isolatedDeploymentsVolume"), "With a network of its own: put the suffix on volume names too"))
                label { "Suffix (empty for an automatic one)" input name="suffix" value=(s.text("suffix")) maxlength="40" autocapitalize="off"; }
                label { "Own command instead of the usual one" input name="command" value=(s.text("command")) autocapitalize="off"
                    placeholder=(format!("compose -p {} -f {} up -d --build", s.app_name()?, file(&s).unwrap_or_default())); }
                button { "Save isolation" }
            }
            p.muted { "With a suffix on all names, the service web becomes web-SUFFIX, also for its domains and for other containers that call it. New volume names mean new, empty volumes; the old ones stay on the server. An own command must keep the project name " code { (s.app_name()?) } "." }

            @if !networks.is_empty() || !joined.is_empty() {
                h2 { "Networks" }
                @if !joined.is_empty() {
                    (ui::table(&["Service", "Extra networks", ""], html! {
                        @for j in &joined {
                            @let name = j["serviceName"].as_str().unwrap_or("");
                            @let ids = networks::strings(&j["networkIds"]);
                            @let names: Vec<&str> = networks.iter().filter(|n| ids.contains(&n.id.as_str())).map(|n| n.name.as_str()).collect();
                            tr {
                                td { (name) }
                                td { (names.join(", ")) @if j["detachDokployNetwork"] == true { " (left the shared one)" } }
                                td { (ui::action(&format!("{base}/networks"), "Remove", None, &[("service", name)])) }
                            }
                        }
                    }))
                }
                form method="post" action=(format!("{base}/networks")) {
                    (service_field(""))
                    (networks::choices(&networks.iter().filter(|n| fits(n, is_stack(&s))).collect::<Vec<_>>(), &[], false,
                        "Leave the shared network and the service's default one"))
                    button { "Save networks" }
                }
            }

            h2 { "Domains" }
            @for d in &domains {
                @let did = d["domainId"].as_str().unwrap_or("");
                @let on = d["enabled"] == true;
                @let host = d["host"].as_str().unwrap_or("");
                @let path = d["path"].as_str().unwrap_or("/");
                @let service = d["serviceName"].as_str().unwrap_or("");
                section {
                    h3 {
                        a href=(format!("{}://{host}{path}", if d["https"] == true { "https" } else { "http" })) rel="noreferrer" { (host) (path.trim_end_matches('/')) }
                        " " (ui::badge(if on { "active" } else { "off" }))
                    }
                    p { "Service " (service) ", port " (d["port"]) }
                    a href=(format!("{base}/domains/{did}/check")) { "Check DNS" } " "
                    (ui::action(&format!("{base}/domains/{did}/toggle"), if on { "Turn off" } else { "Turn on" }, None, &[]))
                    (ui::action(&format!("{base}/domains/{did}/delete"), "Delete", Some("Delete this domain?"), &[]))
                    details {
                        summary { "Edit" }
                        form method="post" action=(format!("{base}/domains/{did}")) { (service_field(service)) (fields(Some(d))) button { "Save domain" } }
                    }
                }
            }
            details {
                summary { "Add a domain" }
                form method="post" action=(format!("{base}/domains")) { (service_field("")) (fields(None)) button { "Add domain" } }
            }

            h2 { "Files" }
            p.muted { "Mount them in the Compose file as ../files/name." }
            @let files: Vec<_> = s.mounts.iter().filter(|m| m["type"] == "file").collect();
            @if !files.is_empty() {
                (ui::table(&["File", ""], html! {
                    @for m in files {
                        tr {
                            td { code { (m["filePath"].as_str().unwrap_or("")) } }
                            td { a href=(format!("{base}/files/{}", m["mountId"].as_str().unwrap_or(""))) { "Change" } " " (ui::action(&format!("{base}/files/delete"), "Delete", Some("Delete this file?"), &[("id", m["mountId"].as_str().unwrap_or(""))])) }
                        }
                    }
                }))
            }
            details {
                summary { "Add a file" }
                form method="post" action=(format!("{base}/files")) {
                    (mounts::fields("compose", None))
                    button { "Add file" }
                }
            }
            p.muted { "Changes take effect with the next deployment." }

            (place)
            @if actor.may("delete_services") {
                h2 { "Delete" }
                form method="post" action=(format!("{base}/delete")) data-confirm=(format!("Delete {} and its containers?", s.name())) {
                    (check("volumes", false, "Also delete its Docker volumes and their data for good"))
                    button.quiet.danger { "Delete service" }
                }
            }
        },
    ))
}

/// Containers outside of Swarm can only join an overlay network that allows it.
fn fits(n: &Network, stack: bool) -> bool {
    if stack { n.overlay } else { n.attachable }
}

pub async fn save_networks(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(form): Form<Vec<(String, String)>>,
) -> AppResult<Redirect> {
    let s = load(&app, &actor, &id).await?;
    let known = networks::of_server(&app, &s.organization_id, s.server_id()).await?;
    let known: Vec<&Network> = known.iter().filter(|n| fits(n, is_stack(&s))).collect();
    let chosen = Chosen::read(&form, &known)?;
    let service = form
        .iter()
        .find(|(k, _)| k == "service")
        .map_or("", |(_, v)| v.trim());
    if !is_docker_name(service) {
        return bad("Enter the name of a service in the Compose file.");
    }
    let mut joined = s.row["serviceNetworks"]
        .as_array()
        .cloned()
        .unwrap_or_default();
    joined.retain(|j| j["serviceName"] != service);
    if !chosen.ids.is_empty() {
        joined.push(json!({
            "serviceName": service, "networkIds": chosen.ids, "detachDokployNetwork": chosen.detach,
        }));
    }
    sqlx::query(r#"update compose set "serviceNetworks" = $1 where "composeId" = $2"#)
        .bind(Value::from(joined))
        .bind(&id)
        .execute(&app.pool)
        .await?;
    Ok(back(&id))
}

#[derive(Deserialize)]
pub struct IsolationInput {
    mode: String,
    volumes: Option<String>,
    suffix: String,
    command: String,
}

pub async fn save_isolation(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(i): Form<IsolationInput>,
) -> AppResult<Redirect> {
    load(&app, &actor, &id).await?;
    let mut suffix = i.suffix.trim().to_string();
    let valid = is_docker_name(&suffix) && suffix.len() <= 40 && suffix != SHARED;
    if !suffix.is_empty() && !valid {
        return bad("The suffix may contain letters, digits, dots, dashes and underscores.");
    }
    if !matches!(i.mode.as_str(), "off" | "isolated" | "suffix") {
        return bad("Choose how to keep the service apart.");
    }
    if i.mode == "suffix" && suffix.is_empty() {
        suffix = random(8).to_lowercase();
    }
    let command = i.command.trim();
    if !command.is_empty() {
        command_line(command).map_err(AppError::BadRequest)?;
    }
    sqlx::query(
        r#"update compose set "isolatedDeployment" = $1, "randomize" = $2, "isolatedDeploymentsVolume" = $3, suffix = $4, command = $5
           where "composeId" = $6"#,
    )
    .bind(i.mode == "isolated")
    .bind(i.mode == "suffix")
    .bind(i.volumes.is_some())
    .bind(suffix)
    .bind(command)
    .bind(&id)
    .execute(&app.pool)
    .await?;
    Ok(back(&id))
}

fn service_field(value: &str) -> Html {
    html! { label { "Service name in the Compose file" input name="service" required value=(value) autocapitalize="off"; } }
}

#[derive(Deserialize)]
pub struct RawInput {
    content: String,
}

pub async fn save_raw(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(i): Form<RawInput>,
) -> AppResult<Redirect> {
    load(&app, &actor, &id).await?;
    sqlx::query(r#"update compose set "composeFile" = $1 where "composeId" = $2"#)
        .bind(i.content.replace('\r', ""))
        .bind(&id)
        .execute(&app.pool)
        .await?;
    Ok(back(&id))
}

#[derive(Deserialize)]
pub struct GitInput {
    url: String,
    branch: String,
    path: String,
    key: String,
    submodules: Option<String>,
}

pub async fn save_git(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(i): Form<GitInput>,
) -> AppResult<Redirect> {
    let (url, branch, path) = (i.url.trim(), i.branch.trim(), i.path.trim());
    build::check_source(url, branch)?;
    if path.is_empty() || !build::is_repo_path(path) {
        return bad("Enter a Compose file path inside the repository.");
    }
    load(&app, &actor, &id).await?;
    if !i.key.is_empty() {
        git_key(&app.pool, &actor, &i.key).await?;
    }
    sqlx::query(
        r#"update compose set "customGitUrl" = $1, "customGitBranch" = $2, "composePath" = $3, "customGitSSHKeyId" = $4,
             "enableSubmodules" = $5 where "composeId" = $6"#,
    )
    .bind(url)
    .bind(branch)
    .bind(path)
    .bind(optional(&i.key))
    .bind(i.submodules.is_some())
    .bind(&id)
    .execute(&app.pool)
    .await?;
    Ok(back(&id))
}

#[derive(Deserialize)]
pub struct OptionsInput {
    env_file: Option<String>,
    pull: Option<String>,
}

pub async fn save_options(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(i): Form<OptionsInput>,
) -> AppResult<Redirect> {
    load(&app, &actor, &id).await?;
    sqlx::query(
        r#"update compose set "createEnvFile" = $1, "pullImages" = $2 where "composeId" = $3"#,
    )
    .bind(i.env_file.is_some())
    .bind(i.pull.is_some())
    .bind(&id)
    .execute(&app.pool)
    .await?;
    Ok(back(&id))
}

#[derive(Deserialize)]
pub struct EnvInput {
    env: String,
}

pub async fn save_env(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(i): Form<EnvInput>,
) -> AppResult<Redirect> {
    let env = i.env.replace('\r', "");
    load(&app, &actor, &id).await?.check(&env)?;
    sqlx::query(r#"update compose set env = $1 where "composeId" = $2"#)
        .bind(crypto::encrypt(&env))
        .bind(&id)
        .execute(&app.pool)
        .await?;
    Ok(back(&id))
}

async fn save_domain(
    app: App,
    actor: Actor,
    id: String,
    domain: Option<String>,
    mut i: DomainInput,
) -> AppResult<Redirect> {
    let service = i.service.trim().to_string();
    let service = service.as_str();
    if !is_docker_name(service) {
        return bad("Enter the service name from the Compose file.");
    }
    let s = load(&app, &actor, &id).await?;
    let new = domain.is_none();
    if new && i.host.trim().is_empty() {
        i.host = test_host(&app, s.app_name()?, s.row["serverId"].as_str()).await?;
    }
    let parsed = Parsed::new(&i, !new)?;
    let mut tx = app.pool.begin().await?;
    let domain = domain.unwrap_or_else(|| random(21));
    let stored = parsed
        .store(&app, &mut tx, &s, "compose", &domain, new)
        .await?;
    if stored == 0 {
        return Err(AppError::NotFound);
    }
    sqlx::query(
        r#"update domain set "serviceName" = $1 where "domainId" = $2 and "composeId" = $3"#,
    )
    .bind(service)
    .bind(&domain)
    .bind(&id)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(back(&id))
}

pub async fn add_domain(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(i): Form<DomainInput>,
) -> AppResult<Redirect> {
    save_domain(app, actor, id, None, i).await
}

pub async fn update_domain(
    State(app): State<App>,
    actor: Actor,
    Path((id, domain)): Path<(String, String)>,
    Form(i): Form<DomainInput>,
) -> AppResult<Redirect> {
    save_domain(app, actor, id, Some(domain), i).await
}

/// Runs a statement that takes the service as `$1` and one of its rows as `$2`.
async fn change(
    app: App,
    actor: Actor,
    id: String,
    row: String,
    sql: &'static str,
) -> AppResult<Redirect> {
    load(&app, &actor, &id).await?;
    if sqlx::query(sql)
        .bind(&id)
        .bind(&row)
        .execute(&app.pool)
        .await?
        .rows_affected()
        == 0
    {
        return Err(AppError::NotFound);
    }
    Ok(back(&id))
}

pub async fn check_domain(
    State(app): State<App>,
    actor: Actor,
    Path((id, domain)): Path<(String, String)>,
) -> AppResult<Html> {
    let s = load(&app, &actor, &id).await?;
    check_page(&app, &actor, &s, &domain, &format!("/compose/{id}")).await
}

pub async fn toggle_domain(
    State(app): State<App>,
    actor: Actor,
    Path((id, domain)): Path<(String, String)>,
) -> AppResult<Redirect> {
    change(
        app,
        actor,
        id,
        domain,
        r#"update domain set enabled = not enabled where "composeId" = $1 and "domainId" = $2"#,
    )
    .await
}

pub async fn delete_domain(
    State(app): State<App>,
    actor: Actor,
    Path((id, domain)): Path<(String, String)>,
) -> AppResult<Redirect> {
    change(
        app,
        actor,
        id,
        domain,
        r#"delete from domain where "composeId" = $1 and "domainId" = $2"#,
    )
    .await
}

/// The Compose file of a service. One from a repository is there only after a deployment.
pub async fn current_file(app: &App, actor: &Actor, s: &Service) -> AppResult<String> {
    if s.text("sourceType") == "raw" {
        return Ok(s.text("composeFile").into());
    }
    let (_, target) = servers::open(app, actor, s.server_id()).await?;
    let path = quote(&format!("{}/code/{}", s.dir()?, file(s)?));
    let out = target
        .root(&format!("[ ! -f {path} ] || cat {path}"))
        .await?
        .ok()?;
    if out.is_empty() {
        return bad("The file is not on the server yet. Deploy the service once first.");
    }
    Ok(out)
}

/// The file with everything that a deployment changes in it, and the second file that it adds.
pub async fn result(app: &App, actor: &Actor, s: &Service) -> AppResult<(String, Option<Value>)> {
    let text = current_file(app, actor, s).await?;
    let domains = domains(&app.pool, &s.id).await?;
    Ok(match changes(app, s, &domains).await? {
        Some(change) => (
            compose_file::change(&text, &change).map_err(AppError::BadRequest)?,
            None,
        ),
        None => (text, override_file(s, &domains)?),
    })
}

pub async fn show_result(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
) -> AppResult<Html> {
    let s = load(&app, &actor, &id).await?;
    let (file, second) = result(&app, &actor, &s).await?;
    Ok(ui::page(
        &actor,
        &format!("File of {}", s.name()),
        html! {
            p { a href=(format!("/compose/{id}")) { "Back to the service" } }
            p { "Variables are filled in by Docker, so they still show their names here." }
            h2 { "Compose file" }
            pre.log { (file) }
            @if let Some(second) = second {
                h2 { "Added by Dokploy" }
                pre.log { (format!("{second:#}")) }
            }
        },
    ))
}

pub fn is_file_name(name: &str) -> bool {
    !name.is_empty() && !name.starts_with('/') && build::is_repo_path(name)
}

pub async fn insert_file(
    db: impl sqlx::PgExecutor<'_>,
    id: &str,
    name: &str,
    content: &str,
) -> AppResult<()> {
    sqlx::query(
        r#"insert into mount ("mountId", type, "filePath", "mountPath", content, "serviceType", "composeId")
           values ($1, 'file', $2, '', $3, 'compose', $4)"#,
    )
    .bind(random(21))
    .bind(name)
    .bind(content)
    .bind(id)
    .execute(db)
    .await?;
    Ok(())
}

/// The network that only this service and the web server share.
fn own_network(s: &Service) -> AppResult<Option<String>> {
    if !s.flag("isolatedDeployment") {
        return Ok(None);
    }
    let name = match s.text("suffix") {
        "" => s.app_name()?,
        suffix => suffix,
    };
    if !is_docker_name(name) || name == SHARED {
        return bad("The suffix is not valid.");
    }
    Ok(Some(name.into()))
}

/// What must be changed in the Compose file itself, or `None` if a second file is enough.
async fn changes(app: &App, s: &Service, domains: &[Value]) -> AppResult<Option<Change>> {
    let isolated = own_network(s)?;
    let suffix = Some(s.text("suffix"))
        .filter(|x| isolated.is_none() && s.flag("randomize") && !x.is_empty())
        .map(str::to_string);
    let wanted = s.row["serviceNetworks"].as_array();
    let known = networks::names(app, s).await?;
    let networks: Vec<Extra> = wanted
        .into_iter()
        .flatten()
        .filter_map(|n| {
            let ids = networks::strings(&n["networkIds"]);
            let names: Vec<String> = known
                .iter()
                .filter(|(id, _)| ids.contains(&id.as_str()))
                .map(|(_, name)| name.clone())
                .collect();
            // A copy on another server loses its networks.
            (!names.is_empty()).then(|| Extra {
                service: n["serviceName"].as_str().unwrap_or("").into(),
                names,
                detach: n["detachDokployNetwork"] == true,
            })
        })
        .collect();
    if isolated.is_none() && suffix.is_none() && networks.is_empty() && s.text("command").is_empty()
    {
        return Ok(None);
    }
    let network = isolated.as_deref().unwrap_or(SHARED);
    let domains = domains
        .iter()
        .map(|d| {
            let labels = match d["enabled"] == true {
                true => Some(labels(s.app_name()?, d, is_stack(s), network)?),
                false => None,
            };
            Ok((d["serviceName"].as_str().unwrap_or("").into(), labels))
        })
        .collect::<AppResult<_>>()?;
    Ok(Some(Change {
        volume_suffix: isolated
            .clone()
            .filter(|_| s.flag("isolatedDeploymentsVolume")),
        suffix,
        isolated,
        networks,
        domains,
        stack: is_stack(s),
        labels: origin(s),
    }))
}

/// The web server joins the network, because it is not reachable from anywhere else.
fn network_script(s: &Service, network: &str) -> String {
    let q = quote(network);
    let driver = if is_stack(s) {
        "--driver overlay --attachable "
    } else {
        ""
    };
    format!(
        "docker network inspect {q} >/dev/null 2>&1 || docker network create {driver}{q} >/dev/null
if docker container inspect dokploy-traefik >/dev/null 2>&1; then
  docker inspect -f '{{{{range $name, $_ := .NetworkSettings.Networks}}}}{{{{println $name}}}}{{{{end}}}}' dokploy-traefik | grep -qxF {q} || docker network connect {q} dokploy-traefik
fi
"
    )
}

fn remove_network(network: &str) -> String {
    let q = quote(network);
    format!(
        "if docker network inspect {q} >/dev/null 2>&1; then
  docker network disconnect -f {q} dokploy-traefik >/dev/null 2>&1 || true
  docker network rm {q} >/dev/null || echo 'The network is still in use and was kept.'
fi
"
    )
}

/// Traefik labels for one domain. Compose fills in `$` itself, so it is doubled in values.
fn labels(app: &str, d: &Value, stack: bool, network: &str) -> AppResult<Map<String, Value>> {
    let text = |key: &str| d[key].as_str().unwrap_or("");
    let Some(host) = traefik::ascii_host(text("host")) else {
        return bad(format!("The domain {} is not valid.", text("host")));
    };
    if d["forwardAuthEnabled"] == true {
        return bad(format!(
            "{host} is protected by single sign-on, which this version does not support yet."
        ));
    }
    let slash = |p: &str| {
        if p.is_empty() {
            "/".to_string()
        } else {
            p.to_string()
        }
    };
    let (path, internal) = (slash(text("path")), slash(text("internalPath")));
    if !traefik::is_path(&path) || !traefik::is_path(&internal) {
        return bad(format!("A path of {host} is not valid."));
    }
    let key = &d["uniqueConfigKey"];
    let mut out = Map::new();
    let mut set = |name: String, value: String| {
        out.insert(format!("traefik.{name}"), value.replace('$', "$$").into());
    };
    set("enable".into(), "true".into());
    set(
        if stack {
            "swarm.network"
        } else {
            "docker.network"
        }
        .into(),
        network.into(),
    );
    let mut chain = Vec::new();
    if d["stripPath"] == true && path != "/" {
        set(
            format!("http.middlewares.stripprefix-{app}-{key}.stripprefix.prefixes"),
            path.clone(),
        );
        chain.push(format!("stripprefix-{app}-{key}"));
    }
    if internal != "/" {
        set(
            format!("http.middlewares.addprefix-{app}-{key}.addprefix.prefix"),
            internal,
        );
        chain.push(format!("addprefix-{app}-{key}"));
    }
    if let Some(custom) = d["middlewares"].as_array() {
        chain.extend(custom.iter().filter_map(|m| m.as_str().map(str::to_string)));
    }
    let mut rule = format!("Host(`{host}`)");
    if path != "/" {
        rule += &format!(" && PathPrefix(`{path}`)");
    }
    let (https, custom) = (d["https"] == true, text("customEntrypoint"));
    let entries = match (custom, https) {
        ("", true) => vec!["web", "websecure"],
        ("", false) => vec!["web"],
        (custom, _) => vec![custom],
    };
    for entry in entries {
        if !is_docker_name(entry) {
            return bad(format!("The entry point of {host} is not valid."));
        }
        let name = format!("{app}-{key}-{entry}");
        let router = format!("http.routers.{name}");
        set(format!("{router}.rule"), rule.clone());
        set(format!("{router}.entrypoints"), entry.into());
        set(format!("{router}.service"), name.clone());
        set(
            format!("http.services.{name}.loadbalancer.server.port"),
            d["port"].to_string(),
        );
        if custom.is_empty() && https && entry == "web" {
            set(
                format!("http.middlewares.{app}-{key}-https.redirectscheme.scheme"),
                "https".into(),
            );
            set(
                format!("http.middlewares.{app}-{key}-https.redirectscheme.permanent"),
                "true".into(),
            );
            set(
                format!("{router}.middlewares"),
                format!("{app}-{key}-https"),
            );
            continue;
        }
        if !chain.is_empty() {
            set(format!("{router}.middlewares"), chain.join(","));
        }
        if https {
            match (text("certificateType"), text("customCertResolver")) {
                ("letsencrypt", _) => {
                    set(format!("{router}.tls.certresolver"), "letsencrypt".into())
                }
                ("custom", r) if !r.is_empty() => {
                    set(format!("{router}.tls.certresolver"), r.into())
                }
                _ => set(format!("{router}.tls"), "true".into()),
            }
        }
    }
    Ok(out)
}

/// A second Compose file that Docker merges into the user's own, which therefore stays as written.
fn override_file(s: &Service, domains: &[Value]) -> AppResult<Option<Value>> {
    let mut services: Map<String, Value> = Map::new();
    for d in domains {
        let name = d["serviceName"].as_str().unwrap_or("");
        if !is_docker_name(name) {
            return bad(format!(
                "The domain {} has no service name.",
                d["host"].as_str().unwrap_or("")
            ));
        }
        let service = services.entry(name).or_insert_with(|| {
            // Naming a network drops Compose's implicit default one, so both are listed.
            json!({"networks": ["default", "dokploy-network"]})
        });
        if d["enabled"] != true {
            continue;
        }
        let new = labels(s.app_name()?, d, is_stack(s), SHARED)?;
        let place = if is_stack(s) {
            &mut service["deploy"]["labels"]
        } else {
            &mut service["labels"]
        };
        if place.is_null() {
            *place = json!({});
        }
        place.as_object_mut().expect("set above").extend(new);
    }
    if services.is_empty() {
        return Ok(None);
    }
    Ok(Some(
        json!({"services": services, "networks": {"dokploy-network": {"external": true}}}),
    ))
}

fn env_lines(s: &Service) -> AppResult<Vec<(String, String)>> {
    let mut text = format!("APP_NAME={0}\nCOMPOSE_PROJECT_NAME={0}\n", s.app_name()?);
    text += &s.env;
    if !text.contains("DOCKER_CONFIG") {
        text += "\nDOCKER_CONFIG=/root/.docker";
    }
    if s.flag("randomize") {
        text += &format!("\nCOMPOSE_PREFIX={}", s.text("suffix"));
    }
    s.resolve(&text)
}

fn is_env_name(name: &str) -> bool {
    name.starts_with(|c: char| c.is_ascii_alphabetic() || c == '_')
        && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
}

/// Quotes a value for a .env file, leaving `${NAME}` references for Compose to fill in.
fn env_value(value: &str) -> String {
    let mut out = String::new();
    let mut rest = value;
    while let Some(c) = rest.chars().next() {
        let reference = rest
            .strip_prefix("${")
            .and_then(|r| r.split_once('}'))
            .is_some_and(|(name, _)| {
                is_env_name(name.split([':', '-', '?', '+']).next().unwrap_or(""))
                    && !name.contains(['{', '$'])
            });
        match c {
            '\\' | '"' => out.extend(['\\', c]),
            '$' if !reference => out.push_str("\\$"),
            _ => out.push(c),
        }
        rest = &rest[c.len_utf8()..];
    }
    format!("\"{out}\"")
}

/// `docker compose` with this service's files, run inside its `code` folder.
/// The main command of a deployment, for people who want to replace it.
pub fn deploy_command(s: &Service) -> AppResult<String> {
    if is_stack(s) {
        return Ok(format!(
            "docker stack deploy --detach=true --prune --with-registry-auth -c {} {}",
            quote(&file(s)?),
            quote(s.app_name()?)
        ));
    }
    let command = compose_command(s)?;
    Ok(format!(
        "{} up -d --build --remove-orphans",
        command.trim_end_matches(" $override")
    ))
}

fn compose_command(s: &Service) -> AppResult<String> {
    let file = file(s)?;
    let folder = file.rsplit_once('/').map_or(".", |(f, _)| f);
    let mut command = format!("docker compose -p {}", quote(s.app_name()?));
    if !s.mounts.is_empty() {
        command += &format!(
            " --project-directory {}",
            quote(&format!("{}/code", s.dir()?))
        );
    }
    if s.flag("createEnvFile") {
        command += &format!(" --env-file {}", quote(&format!("{folder}/.env")));
    }
    Ok(format!("{command} -f {} $override", quote(&file)))
}

/// Collects the files that are merged into the user's own, each behind the option `flag`.
fn find_override(flag: &str) -> String {
    format!(
        "override=; for f in ../{OVERRIDE} ../{LABELS}; do [ ! -f \"$f\" ] || override=\"$override {flag} $f\"; done\n"
    )
}

/// Labels that say what a container belongs to. Compose fills in `$` itself.
fn origin(s: &Service) -> Map<String, Value> {
    let literal = |v: Value| v.as_str().unwrap_or("").replace('$', "$$").into();
    s.labels().map(|(k, v)| (k, literal(v))).collect()
}

/// Only Docker knows the services of a file that came from Git, so the server writes this one.
fn labels_script(s: &Service, list: &str) -> String {
    let labels = Value::Object(origin(s)).to_string();
    let labels = labels.trim_end_matches('}');
    format!(
        "rm -f ../{LABELS}
if names=$({list} config --services 2>/dev/null) && [ -n \"$names\" ]; then
  sep=
  {{ printf '{{\"services\":{{'
  for n in $names; do printf '%s\"%s\":{{\"labels\":%s,\"dokploy.service\":\"%s\"}}}}' \"$sep\" \"$n\" {} \"$n\"; sep=,; done
  printf '}}}}'; }} > ../{LABELS}
fi
",
        quote(labels)
    )
}

/// Shell lines that bring the service's files to the server.
fn fetch_script(s: &Service, source: Option<(&Source, &str)>) -> AppResult<String> {
    let (dir, file) = (s.dir()?, file(s)?);
    let code = format!("{dir}/code");
    let q = quote(&code);
    let mut script = String::from("set -e\n");
    match source {
        None => {
            if s.text("composeFile").trim().is_empty() {
                return bad("Write the Compose file first.");
            }
            script += &format!("rm -rf {q}; mkdir -p {q}\n");
            script += &write_file(&code, &file, s.text("composeFile"));
        }
        Some((source, patches)) => {
            script += &clone_script(s, source)?;
            script += patches;
        }
    }
    script += &s.write_files()?;
    script += &format!(
        "cd {q}\n[ -f {0} ] || {{ echo 'The Compose file was not found.' >&2; exit 1; }}\n",
        quote(&file)
    );
    Ok(script)
}

/// Shell lines that start the service. `changed` is a Compose file that replaces the fetched one.
fn up_script(s: &Service, domains: &[Value], changed: Option<&str>) -> AppResult<String> {
    let (dir, file) = (s.dir()?, file(s)?);
    let code = format!("{dir}/code");
    let mut script = format!("set -e\ncd {}\n", quote(&code));
    if let Some(content) = changed {
        script += &write_file(&code, &file, content);
    }
    let env = env_lines(s)?;
    if s.flag("createEnvFile") {
        let folder = file.rsplit_once('/').map_or("", |(f, _)| f);
        let lines: Vec<String> = env
            .iter()
            .map(|(k, v)| {
                if is_stack(s) {
                    format!("{k}={v}")
                } else {
                    format!("{k}={}", env_value(v))
                }
            })
            .collect();
        let path = if folder.is_empty() {
            ".env".into()
        } else {
            format!("{folder}/.env")
        };
        script += &write_file(&code, &path, &lines.join("\n"));
    }
    let second = match changed {
        Some(_) => None,
        None => override_file(s, domains)?,
    };
    match second {
        Some(content) => script += &write_file(&dir, OVERRIDE, &format!("{content:#}\n")),
        None => script += &format!("rm -f {}\n", quote(&format!("{dir}/{OVERRIDE}"))),
    }
    let app = quote(s.app_name()?);
    let network = own_network(s)?;
    if let Some(network) = &network {
        script += &network_script(s, network);
    }
    let command = match s.text("command") {
        "" => None,
        c => Some(command_line(c).map_err(AppError::BadRequest)?),
    };
    if is_stack(s) {
        for (key, value) in s.resolve(&s.env)? {
            if !is_env_name(&key) {
                return bad(format!(
                    "{key} is not a valid variable name for a Swarm stack."
                ));
            }
            script += &format!("export {key}={}\n", quote(&value));
        }
        script += &match changed {
            Some(_) => format!("rm -f ../{LABELS}\n"),
            None => labels_script(s, &format!("docker compose -f {}", quote(&file))),
        };
        script += &find_override("-c");
        script += &match command {
            Some(command) => format!("{command}\n"),
            None => format!(
                "docker stack deploy --detach=true --prune --with-registry-auth -c {} $override {app}\n",
                quote(&file)
            ),
        };
        return Ok(script + &wait_for_stack(&app));
    }
    let compose = compose_command(s)?;
    script += &match changed {
        Some(_) => format!("rm -f ../{LABELS}\n"),
        None => labels_script(s, compose.trim_end_matches(" $override")),
    };
    script += &find_override("-f");
    // Without this check a misspelt name would surface as "neither an image nor a build context".
    for d in domains.iter().filter(|_| changed.is_none()) {
        let name = d["serviceName"].as_str().unwrap_or("");
        script += &format!(
            "{} config --services | grep -qxF {} || {{ echo {} >&2; exit 1; }}\n",
            compose.trim_end_matches(" $override"),
            quote(name),
            quote(&format!(
                "The Compose file has no service named {name}, which a domain points to."
            ))
        );
    }
    let pull = if s.flag("pullImages") {
        " --pull always"
    } else {
        ""
    };
    let up = command.unwrap_or_else(|| format!("{compose} up -d --build --remove-orphans{pull}"));
    script += &format!("{up}\ndocker compose -p {app} ps -a\n");
    if network.is_none() {
        // Left over from a time when the service was isolated.
        script += &remove_network(s.app_name()?);
    }
    Ok(script)
}

async fn set_status(pool: &PgPool, id: &str, status: &str) -> AppResult<()> {
    sqlx::query(
        r#"update compose set "composeStatus" = $1::"applicationStatus" where "composeId" = $2"#,
    )
    .bind(status)
    .bind(id)
    .execute(pool)
    .await?;
    Ok(())
}

pub async fn deploy(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
) -> AppResult<Redirect> {
    Ok(Redirect::to(&start_deploy(&app, &actor, &id, None).await?))
}

pub async fn start_deploy(
    app: &App,
    actor: &Actor,
    id: &str,
    title: Option<&str>,
) -> AppResult<String> {
    let mut s = load(app, actor, id).await?;
    s.unlock(app).await?;
    let title = title.unwrap_or("Manual deployment").to_string();
    let domains = domains(&app.pool, id).await?;
    let source = match s.text("sourceType") {
        "raw" => None,
        _ => Some(git::source(app, actor, &s).await?),
    };
    let patches = patches::apply_script(app, "compose", &s).await?;
    let source = source.as_ref().map(|s| (s, patches.as_str()));
    let fetch = fetch_script(&s, source)?;
    let change = changes(app, &s, &domains).await?;
    let path = format!("{}/code/{}", s.dir()?, file(&s)?);
    // Mistakes in the settings show up now instead of after the download.
    up_script(&s, &domains, change.as_ref().map(|_| ""))?;
    let (_, target) = servers::open(app, actor, s.server_id()).await?;
    let lock = swarm::lock(app, &s.id)?;
    let pool = app.pool.clone();
    let (notifier, org) = (app.clone(), actor.org_id.clone());
    jobs::spawn(app, actor, format!("Deploy {}", s.name()), |job: Arc<Job>| async move {
        let _lock = lock;
        let deployment = random(21);
        sqlx::query(
            r#"insert into deployment ("deploymentId", title, "logPath", "composeId", "serverId", "createdAt", "startedAt")
               values ($1, $6, $2, $3, $4, $5, $5)"#,
        )
        .bind(&deployment)
        .bind(format!("job:{}", job.id))
        .bind(&s.id)
        .bind(s.row["serverId"].as_str())
        .bind(now_iso())
        .bind(title)
        .execute(&pool)
        .await?;
        set_status(&pool, &s.id, "running").await?;
        let result = async {
            target.root_secret_job(&fetch, &job).await?;
            let changed = match &change {
                Some(change) => {
                    let text = target.root(&format!("cat {}", quote(&path))).await?.ok()?;
                    Some(compose_file::change(&text, change).map_err(AppError::BadRequest)?)
                }
                None => None,
            };
            let up = up_script(&s, &domains, changed.as_deref())?;
            let _turn = jobs::turn(&notifier, s.server_id(), &job).await?;
            target.root_secret_job(&up, &job).await
        }
        .await;
        if s.text("sourceType") != "raw" {
            describe_commit(&pool, &target, &s, &deployment).await?;
        }
        let status = if result.is_ok() { "done" } else { "error" };
        sqlx::query(r#"update deployment set status = $1::"deploymentStatus", "finishedAt" = $2 where "deploymentId" = $3"#)
            .bind(status)
            .bind(now_iso())
            .bind(&deployment)
            .execute(&pool)
            .await?;
        set_status(&pool, &s.id, status).await?;
        let (event, title) = match &result {
            Ok(()) => (Event::Deploy, format!("Deployed {}", s.name())),
            Err(_) => (Event::BuildError, format!("Deployment of {} failed", s.name())),
        };
        let failure = result.as_ref().err().map(|e| format!("{}\n{}", job.tail(), jobs::reason(e)).trim().to_string());
        notify::finished(&notifier, &org, event, &s.id, title, format!("/jobs/{}", job.id), failure).await;
        result
    })
    .await
}

pub async fn clear_history(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
) -> AppResult<Redirect> {
    load(&app, &actor, &id).await?;
    apps::forget(&app, "compose", &id).await?;
    Ok(Redirect::to(&format!("/compose/{id}")))
}

async fn run(
    app: App,
    actor: Actor,
    s: Service,
    verb: &str,
    script: String,
    status: &'static str,
) -> AppResult<Redirect> {
    let (_, target) = servers::open(&app, &actor, s.server_id()).await?;
    let lock = swarm::lock(&app, &s.id)?;
    let pool = app.pool.clone();
    let url = jobs::spawn(
        &app,
        &actor,
        format!("{verb} {}", s.name()),
        |job: Arc<Job>| async move {
            let _lock = lock;
            target.root_job(&script, None, &job).await?;
            if status == "deleted" {
                sqlx::query(r#"delete from compose where "composeId" = $1"#)
                    .bind(&s.id)
                    .execute(&pool)
                    .await?;
                job.line("Deleted.");
                return Ok(());
            }
            set_status(&pool, &s.id, status).await
        },
    )
    .await?;
    Ok(Redirect::to(&url))
}

pub async fn start(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
) -> AppResult<Redirect> {
    let s = load(&app, &actor, &id).await?;
    if is_stack(&s) {
        return bad("A Swarm stack is removed when it is stopped. Use Deploy to start it again.");
    }
    let script = format!(
        "set -e\ncd {} 2>/dev/null || {{ echo 'Deploy this service first.' >&2; exit 1; }}\n{}{} up -d",
        quote(&format!("{}/code", s.dir()?)),
        find_override("-f"),
        compose_command(&s)?
    );
    run(app, actor, s, "Start", script, "done").await
}

/// `docker stack deploy` succeeds even if no container ever starts. Finished one-time jobs
/// show as "0/1 (1/1 completed)" and count as ready.
fn wait_for_stack(app: &str) -> String {
    format!(
        "echo 'Waiting for the containers.'
i=0
while docker stack services --format '{{{{.Replicas}}}}' {app} | awk '/completed/ {{ next }} {{ split($1, n, \"/\"); if (n[1] + 0 < n[2] + 0) waiting = 1 }} END {{ exit !waiting }}'; do
  i=$((i+1))
  if [ $i -gt 90 ]; then
    docker stack ps --no-trunc --format '{{{{.Name}}}}: {{{{.CurrentState}}}} {{{{.Error}}}}' {app} | head -20
    echo 'Not all containers are running after 3 minutes.' >&2
    exit 1
  fi
  sleep 2
done
docker stack services {app}
"
    )
}

/// `docker stack rm` returns before the containers are gone.
pub fn remove_stack(name: &str) -> String {
    let filter = quote(&format!("label=com.docker.stack.namespace={name}"));
    format!(
        "docker stack rm {}\ni=0\nwhile [ -n \"$(docker ps -q --filter {filter})\" ]; do i=$((i+1)); [ $i -gt 60 ] && {{ echo 'The containers did not stop in time.' >&2; exit 1; }}; sleep 1; done\n",
        quote(name)
    )
}

pub async fn restart(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
) -> AppResult<Redirect> {
    let s = load(&app, &actor, &id).await?;
    let name = quote(s.app_name()?);
    let script = if is_stack(&s) {
        format!(
            "set -e
services=$(docker stack services -q {name})
for s in $services; do docker service update --force --detach \"$s\" >/dev/null; done
{}",
            wait_for_stack(&name)
        )
    } else {
        format!("docker compose -p {name} restart")
    };
    run(app, actor, s, "Restart", script, "done").await
}

pub async fn stop(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
) -> AppResult<Redirect> {
    let s = load(&app, &actor, &id).await?;
    let script = if is_stack(&s) {
        remove_stack(s.app_name()?)
    } else {
        format!("docker compose -p {} stop", quote(s.app_name()?))
    };
    run(app, actor, s, "Stop", script, "idle").await
}

/// Shell lines that remove the containers, and the volumes if wanted.
pub fn remove_script(s: &Service, volumes: bool) -> AppResult<String> {
    let name = s.app_name()?;
    let (remove, label) = if is_stack(s) {
        (remove_stack(name), "com.docker.stack.namespace")
    } else {
        (
            format!("docker compose -p {} down --remove-orphans\n", quote(name)),
            "com.docker.compose.project",
        )
    };
    let mut script = format!("set -e\n{remove}");
    let filter = quote(&format!("label={label}={name}"));
    if is_stack(s) {
        script += &format!(
            "old=$(docker ps -aq --filter {filter}); [ -z \"$old\" ] || docker rm -f $old >/dev/null\n"
        );
    }
    if volumes {
        script += &format!(
            "volumes=$(docker volume ls -q --filter {filter}); [ -z \"$volumes\" ] || docker volume rm $volumes\n"
        );
    }
    if let Some(network) = own_network(s)? {
        script += &remove_network(&network);
    }
    Ok(script)
}

#[derive(Deserialize)]
pub struct DeleteInput {
    volumes: Option<String>,
}

pub async fn delete(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(i): Form<DeleteInput>,
) -> AppResult<Redirect> {
    let s = load(&app, &actor, &id).await?;
    let mut script = remove_script(&s, i.volumes.is_some())?;
    script += &format!("rm -rf {}\n", quote(&s.dir()?));
    run(app, actor, s, "Delete", script, "deleted").await
}

pub async fn containers(target: &Target, s: &Service) -> AppResult<Vec<Vec<String>>> {
    let label = if is_stack(s) {
        "com.docker.stack.namespace"
    } else {
        "com.docker.compose.project"
    };
    let out = target
        .root(&format!(
            "docker ps -a --filter {} --format '{{{{.ID}}}}\t{{{{.Names}}}}\t{{{{.Image}}}}\t{{{{.State}}}}\t{{{{.Status}}}}'",
            quote(&format!("label={label}={}", s.app_name()?))
        ))
        .await?
        .ok()?;
    Ok(out
        .lines()
        .map(|l| l.split('\t').map(str::to_string).collect::<Vec<_>>())
        .filter(|c| c.len() == 5)
        .collect())
}

pub async fn logs(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Query(choice): Query<Choice>,
) -> AppResult<Response> {
    let s = load(&app, &actor, &id).await?;
    let (_, target) = servers::open(&app, &actor, s.server_id()).await?;
    let rows = containers(&target, &s).await?;
    let text = if is_stack(&s) || rows.is_empty() {
        String::new()
    } else {
        target
            .root(&format!(
                "docker compose -p {} logs --no-color {} 2>&1 || true",
                quote(s.app_name()?),
                choice.options()
            ))
            .await?
            .stdout
    };
    let text = choice.filter(&text);
    if let Some(answer) = choice.plain(s.app_name()?, &text) {
        return Ok(answer);
    }
    Ok(ui::page(
        &actor,
        &format!("{} containers", s.name()),
        html! {
            p { a href=(format!("/compose/{id}")) { "Back to the service" } }
            @if rows.is_empty() { p.muted { "No containers. Deploy the service first." } } @else {
                (ui::table(&["Container", "Image", "State", ""], html! {
                    @for c in &rows {
                        tr {
                            td { (c[1]) }
                            td { (c[2]) }
                            td { (ui::badge(&c[3])) " " (c[4]) }
                            td { a href=(format!("/servers/{}/docker/logs?id={}", s.server_id(), c[0])) { "Logs" } " "
                                a href=(format!("/servers/{}/docker/details?id={}", s.server_id(), c[0])) { "Details" } }
                        }
                    }
                }))
            }
            @if !is_stack(&s) && !rows.is_empty() { h2 { "Log of all containers" } (choice.show(&text, &[])) }
        },
    )
    .into_response())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::swarm::tests::service;

    fn compose(kind: &str) -> Service {
        let mut s = service(json!({
            "name": "x", "appName": "x-1", "sourceType": "raw", "composeType": kind,
            "composeFile": "services:\n  web:\n    image: nginx\n", "createEnvFile": true,
        }));
        s.folder = swarm::COMPOSE_DIR;
        s.env = "PASS='a$b\"c'\nURL='${HOST}/x'".into();
        s
    }

    fn domain() -> Value {
        json!({
            "host": "a.example.com", "serviceName": "web", "port": 80, "uniqueConfigKey": 3, "https": true,
            "certificateType": "letsencrypt", "enabled": true, "path": "/a$b", "stripPath": true,
        })
    }

    #[test]
    fn env_values_survive_compose() {
        assert_eq!(env_value(r#"a$b"c\"#), r#""a\$b\"c\\""#);
        assert_eq!(env_value("${HOST}/x$"), r#""${HOST}/x\$""#);
        assert_eq!(env_value("${1}"), r#""\${1}""#);
    }

    #[test]
    fn labels_go_where_traefik_looks() {
        let file = override_file(&compose("docker-compose"), &[domain()])
            .unwrap()
            .unwrap();
        let web = &file["services"]["web"];
        assert_eq!(
            web["labels"]["traefik.http.routers.x-1-3-websecure.tls.certresolver"],
            "letsencrypt"
        );
        assert_eq!(
            web["labels"]["traefik.http.routers.x-1-3-web.middlewares"],
            "x-1-3-https"
        );
        assert_eq!(
            web["labels"]["traefik.http.middlewares.stripprefix-x-1-3.stripprefix.prefixes"],
            "/a$$b"
        );
        let file = override_file(&compose("stack"), &[domain()])
            .unwrap()
            .unwrap();
        assert!(file["services"]["web"]["deploy"]["labels"]["traefik.swarm.network"].is_string());
        assert!(override_file(&compose("stack"), &[]).unwrap().is_none());
    }

    #[test]
    fn scripts_are_valid_shell() {
        for (kind, isolated) in [("docker-compose", false), ("stack", false), ("stack", true)] {
            let mut s = compose(kind);
            s.row["isolatedDeployment"] = isolated.into();
            let text = fetch_script(&s, None).unwrap()
                + &up_script(&s, &[domain()], isolated.then_some("{}")).unwrap();
            let ok = std::process::Command::new("sh")
                .args(["-n", "-c", &text])
                .status()
                .unwrap();
            assert!(ok.success(), "{text}");
        }
    }
}
