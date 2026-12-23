use std::sync::Arc;

use axum::Form;
use axum::extract::{Path, State};
use axum::http::HeaderMap;
use axum::response::Redirect;
use maud::{Html, html};
use serde::Deserialize;
use serde_json::json;
use sqlx::{AssertSqlSafe, PgPool, Row};

use crate::access::{ASK, Actor, Created};
use crate::build::{self, Build};
use crate::error::{AppError, AppResult, bad};
use crate::exec::Target;
use crate::jobs::Job;
use crate::notify::{self, Event};
use crate::orgs::clean_name;
use crate::previews::Preview;
use crate::registries::{self, Registry};
use crate::swarm::{self, APPS_DIR, Defaults, RegistryAuth, Service};
use crate::util::{app_name, is_docker_name, is_image_ref, now_iso, quote, random};
use crate::{
    App, ai, copies, crypto, databases, git, jobs, networks, patches, previews, servers, ui,
    uploads, webhook,
};

const KEPT_IMAGES: i64 = 5;
const MB: i64 = 1024 * 1024;

pub async fn list(State(app): State<App>, actor: Actor) -> AppResult<Html> {
    let rows = sqlx::query(
        r#"select a."applicationId", a.name, a."applicationStatus"::text, coalesce(s.name, 'This server'), p.name || ' / ' || e.name
           from application a join environment e on e."environmentId" = a."environmentId"
           join project p on p."projectId" = e."projectId"
           left join server s on s."serverId" = a."serverId"
           where p."organizationId" = $1 and ($2::text[] is null or a."applicationId" = any($2)) order by a."createdAt" desc"#,
    )
    .bind(&actor.org_id)
    .bind(actor.services())
    .fetch_all(&app.pool)
    .await?;
    let environments = databases::environments(&app, &actor).await?;
    let servers = servers::for_services(&app, &actor).await?;
    Ok(ui::page(
        &actor,
        "Applications",
        html! {
            @if rows.is_empty() { p.muted { "No applications yet." } } @else {
                (ui::table(&["Name", "Status", "Server", "Project"], html! {
                    @for r in &rows {
                        tr {
                            td { a href=(format!("/applications/{}", r.get::<String, _>(0))) { (r.get::<String, _>(1)) } }
                            td { (ui::badge(r.get(2))) }
                            td { (r.get::<String, _>(3)) }
                            td { (r.get::<String, _>(4)) }
                        }
                    }
                }))
            }
            h2 { "New application" }
            @if !actor.may("create_services") {
                p.muted { (ASK) }
            } @else if environments.is_empty() {
                p { a href="/projects" { "Create a project" } " first." }
            } @else if servers.is_empty() {
                p { a href="/servers" { "Add a server" } " first." }
            } @else {
                form method="post" action="/applications" {
                    label { "Name" input name="name" required maxlength="100"; }
                    label { "Server" select name="server" { @for (id, name) in &servers { option value=(id) { (name) } } } }
                    label { "Project" select name="environment" { @for (id, name) in &environments { option value=(id) { (name) } } } }
                    label { "Source" select name="source" {
                        option value="git" { "Git repository" }
                        option value="docker" { "Docker image" }
                        option value="drop" { "Uploaded zip file" }
                    } }
                    button { "Create application" }
                }
            }
        },
    ))
}

#[derive(Deserialize)]
pub struct CreateInput {
    name: String,
    server: String,
    environment: String,
    source: String,
}

pub async fn create(
    State(app): State<App>,
    actor: Actor,
    Form(input): Form<CreateInput>,
) -> AppResult<Redirect> {
    let name = clean_name(&input.name)?;
    if !matches!(input.source.as_str(), "git" | "docker" | "drop") {
        return bad("Choose a source.");
    }
    if !databases::environments(&app, &actor)
        .await?
        .iter()
        .any(|(id, _)| *id == input.environment)
    {
        return bad("Choose one of this organization's projects.");
    }
    if !servers::for_services(&app, &actor)
        .await?
        .iter()
        .any(|(id, _)| *id == input.server)
    {
        return bad("Choose one of this organization's servers.");
    }
    let id = random(21);
    sqlx::query(
        r#"insert into application ("applicationId", name, "appName", "createdAt", "environmentId", "serverId",
             "sourceType", "buildType", "refreshToken", "autoDeploy", "customGitBranch")
           values ($1, $2, $3, $4, $5, $6, $7::"sourceType", 'dockerfile', $8, true, 'main')"#,
    )
    .bind(&id)
    .bind(name)
    .bind(app_name(name))
    .bind(now_iso())
    .bind(&input.environment)
    .bind((input.server != "local").then_some(&input.server))
    .bind(&input.source)
    .bind(random(21))
    .execute(&app.pool)
    .await?;
    actor.created(&app, Created::Service, &id).await?;
    Ok(Redirect::to(&format!("/applications/{id}")))
}

pub async fn load(app: &App, actor: &Actor, id: &str) -> AppResult<Service> {
    swarm::load(app, actor, "application", id).await
}

pub fn check(name: &'static str, on: bool, text: &str) -> Html {
    html! { label.check { input type="checkbox" name=(name) value="yes" checked[on]; (text) } }
}

pub fn code(name: &'static str, value: &str, text: &str) -> Html {
    // HTML drops one newline right after <textarea>, so one is added to keep the value exact.
    html! { label { (text) textarea name=(name) spellcheck="false" autocomplete="off" { "\n" (value) } } }
}

pub async fn show(
    State(app): State<App>,
    actor: Actor,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> AppResult<Html> {
    let s = load(&app, &actor, &id).await?;
    let base = format!("/applications/{id}");
    let status = s.text("applicationStatus");
    let source = s.text("sourceType");
    let deployments = sqlx::query(
        r#"select "deploymentId", title, coalesce(description, ''), coalesce(status::text, ''), "logPath", left("createdAt", 16)
           from deployment where "applicationId" = $1 order by "createdAt" desc limit 20"#,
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
    let megabytes = |column: &str| s.text(column).parse::<i64>().ok().map(|b| b / MB);
    let cpus = |column: &str| s.text(column).parse::<f64>().ok().map(|n| n / 1e9);
    let (build_args, build_secrets) = (
        swarm::decrypt(s.row["buildArgs"].as_str())?,
        swarm::decrypt(s.row["buildSecrets"].as_str())?,
    );
    let place_of_images = image_section(&app, &actor, &s, &base).await?;
    let place = copies::section(&app, &actor, &s, &base).await?;
    let networks = networks::section(&app, &s, &base).await?;
    Ok(ui::page(
        &actor,
        s.name(),
        html! {
            p { (s.project.name) " / " (s.environment.name) " " (ui::badge(status)) }
            (ui::action(&format!("{base}/deploy"), "Deploy", None, &[]))
            (ui::action(&format!("{base}/start"), "Start", None, &[]))
            (ui::action(&format!("{base}/stop"), "Stop", Some("Stop this application?"), &[]))
            a href=(format!("{base}/logs")) { "Logs" } " "
            a href=(format!("{base}/domains")) { "Domains" } " "
            a href=(format!("{base}/monitoring")) { "Monitoring" }

            h2 { "Deployments" }
            @if deployments.is_empty() { p.muted { "Not deployed yet." } } @else {
                (ui::table(&["Version", "Status", "Started (UTC)", ""], html! {
                    @for (i, d) in deployments.iter().enumerate() {
                        @let did: String = d.get(0);
                        @let log: String = d.get(4);
                        @let state: String = d.get(3);
                        tr {
                            td { (d.get::<String, _>(1)) br; span.muted { (d.get::<String, _>(2)) } }
                            td { (ui::badge(&state)) }
                            td { (d.get::<String, _>(5).replace('T', " ")) }
                            td {
                                @if let Some(job) = log.strip_prefix("job:") {
                                    a href=(format!("/jobs/{job}")) { "Log" } " "
                                    @if i > 0 && state == "done" && source != "docker" {
                                        (ui::action(&format!("{base}/rollback"), "Go back to this version",
                                            Some("Run this version again? The current variables and settings are kept."), &[("deployment", &did)]))
                                    }
                                }
                            }
                        }
                    }
                }))
            }

            (history_section(&base, deployments.len()))

            h2 { "Source" }
            @match source {
                "docker" => form method="post" action=(format!("{base}/docker")) {
                    label { "Docker image" input name="image" value=(s.text("dockerImage")) required autocapitalize="off"; }
                    label { "Registry (empty for Docker Hub)" input name="registry" value=(s.text("registryUrl")) autocapitalize="off"; }
                    label { "User name, for a private image" input name="username" value=(s.text("username")) autocomplete="off"; }
                    label { "Password or token" input name="password" type="password" autocomplete="new-password"
                        placeholder=[(!s.text("password").is_empty()).then_some("Saved. Leave empty to keep it.")]; }
                    button { "Save source" }
                },
                "git" => form method="post" action=(format!("{base}/git")) {
                    label { "Repository address" input name="url" value=(s.text("customGitUrl")) required autocapitalize="off" placeholder="https://github.com/owner/repo.git"; }
                    label { "Branch" input name="branch" value=(s.text("customGitBranch")) required autocapitalize="off"; }
                    label { "Folder in the repository" input name="folder" value=(s.text("customGitBuildPath")) placeholder="/" autocapitalize="off"; }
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
                "drop" => (uploads::form(&s, &base)),
                other if git::kind(other).is_some() => (git::summary(&s, &base)),
                other => p.error { "This application uses " (other) " as its source, which this version cannot deploy yet." }
            }
            (git::switch_form(&s, &base))

            @if source != "docker" {
                h2 { "Build" }
                form method="post" action=(format!("{base}/build")) {
                    label { "Build type" select name="build_type" {
                        @for (value, text) in build::TYPES {
                            option value=(value) selected[value == s.text("buildType")] { (text) }
                        }
                    } }
                    label { "Dockerfile path" input name="dockerfile" value=(s.text("dockerfile")) autocapitalize="off"; }
                    label { "Docker context folder (empty for the Dockerfile's folder)" input name="context" value=(s.text("dockerContextPath")) autocapitalize="off"; }
                    label { "Docker build stage" input name="stage" value=(s.text("dockerBuildStage")) autocapitalize="off"; }
                    label { "Publish folder, for Nixpacks and static sites" input name="publish" value=(s.text("publishDirectory")) autocapitalize="off"; }
                    label { "Railpack version" input name="railpack" value=(s.text("railpackVersion")) placeholder=(build::RAILPACK_VERSION) autocapitalize="off"; }
                    label { "Heroku builder version" input name="heroku" value=(s.text("herokuVersion")) placeholder=(build::HEROKU_VERSION) autocapitalize="off"; }
                    (check("spa", s.flag("isStaticSpa"), "Single-page app: send unknown addresses to index.html"))
                    (check("env_file", s.flag("createEnvFile"), "Write the variables to a .env file before a Dockerfile build"))
                    (check("no_cache", s.flag("cleanCache"), "Build without cache"))
                    (code("build_args", &build_args, "Build arguments, one NAME=value per line"))
                    (code("build_secrets", &build_secrets, "Build secrets, one NAME=value per line"))
                    button { "Save build settings" }
                }
            }

            (patches::link(&s, &base))
            (previews::link(&s, &base))
            (place_of_images)
            (webhook::section(&s, "application", &headers))

            h2 { "Environment variables" }
            form method="post" action=(format!("{base}/env")) {
                (code("env", &s.env, "One NAME=value per line. Use ${{project.NAME}} or ${{environment.NAME}} for shared variables."))
                button { "Save variables" }
            }

            h2 { "Resources" }
            form method="post" action=(format!("{base}/resources")) {
                label { "Copies to run" input name="replicas" type="number" min="1" max="100" value=(s.number("replicas").unwrap_or(1)) required; }
                label { "Memory limit in MB (empty for none)" input name="memory" type="number" min="6" value=[megabytes("memoryLimit")]; }
                label { "CPU limit in cores (empty for none)" input name="cpu" type="number" min="0.01" step="0.01" value=[cpus("cpuLimit")]; }
                label { "Start command (empty for the image's own)" input name="command" value=(s.text("command")) autocapitalize="off"; }
                button { "Save resources" }
            }
            p { a href=(format!("{base}/swarm")) { "Health check, restarts, updates and other Swarm settings" } }

            h2 { "Published ports" }
            p.muted { "A published port is open to the whole internet, and ufw does not filter it." }
            @if !s.ports.is_empty() {
                (ui::table(&["Server port", "Container port", "Protocol", ""], html! {
                    @for p in &s.ports {
                        tr {
                            td { (p["publishedPort"]) }
                            td { (p["targetPort"]) }
                            td { (p["protocol"].as_str().unwrap_or("")) }
                            td { (ui::action(&format!("{base}/ports/delete"), "Delete", None, &[("id", p["portId"].as_str().unwrap_or(""))])) }
                        }
                    }
                }))
            }
            form method="post" action=(format!("{base}/ports")) {
                label { "Server port" input name="published" type="number" min="1" max="65535" required; }
                label { "Container port" input name="target" type="number" min="1" max="65535" required; }
                label { "Protocol" select name="protocol" { option value="tcp" { "TCP" } option value="udp" { "UDP" } } }
                button { "Add port" }
            }

            h2 { "Storage" }
            @if !s.mounts.is_empty() {
                (ui::table(&["Type", "Source", "Path in the container", ""], html! {
                    @for m in &s.mounts {
                        tr {
                            td { (m["type"].as_str().unwrap_or("")) }
                            td { (["volumeName", "hostPath", "filePath"].iter().find_map(|k| m[k].as_str()).unwrap_or("")) }
                            td { (m["mountPath"].as_str().unwrap_or("")) }
                            td { (ui::action(&format!("{base}/mounts/delete"), "Detach", Some("Detach this storage? The data itself is kept."), &[("id", m["mountId"].as_str().unwrap_or(""))])) }
                        }
                    }
                }))
            }
            form method="post" action=(format!("{base}/mounts")) {
                label { "Type" select name="kind" {
                    option value="volume" { "Docker volume" }
                    option value="bind" { "Folder on the server" }
                    option value="file" { "File with the content below" }
                } }
                label { "Volume name, server folder or file name" input name="source" required autocapitalize="off"; }
                label { "Path in the container" input name="target" required placeholder="/data" autocapitalize="off"; }
                (code("content", "", "File content"))
                button { "Add storage" }
            }
            p.muted { "Changes to settings take effect with the next deployment." }

            (networks)
            (place)
            @if actor.may("delete_services") {
                h2 { "Delete" }
                form method="post" action=(format!("{base}/delete")) data-confirm=(format!("Delete the application {}?", s.name())) {
                    (check("volumes", false, "Also delete its Docker volumes and their data for good"))
                    button.quiet.danger { "Delete application" }
                }
            }
        },
    ))
}

/// Only for admins, because registries and servers belong to the whole organization.
async fn image_section(app: &App, actor: &Actor, s: &Service, base: &str) -> AppResult<Html> {
    if !actor.is_admin() || s.text("sourceType") == "docker" {
        return Ok(html! {});
    }
    let registries = registries::options(app, actor).await?;
    let builders = servers::builders(app, actor).await?;
    let archive = if s.flag("rollbackActive") {
        s.text("rollbackRegistryId")
    } else {
        ""
    };
    let choice = |name: &str, text: &str, none: &str, list: &[(String, String)], now: &str| {
        html! {
            label { (text) select name=(name) {
                option value="" { (none) }
                @for (id, name) in list { option value=(id) selected[id == now] { (name) } }
            } }
        }
    };
    Ok(html! {
        h2 { "Build server and registry" }
        @if registries.is_empty() {
            p.muted { "To build on another server or keep images outside this one, " a href="/registries" { "add a registry" } " first." }
        } @else {
            form method="post" action=(format!("{base}/images")) {
                (choice("registry", "Send each image to", "No registry", &registries, main_registry(s)))
                (choice("builder", "Build on", "The server that runs it", &builders, s.text("buildServerId")))
                (choice("archive", "Keep old versions for going back in", "This server only, the last 5", &registries, archive))
                button { "Save" }
            }
            p.muted { "Dokploy never deletes images from a registry." @if builders.is_empty() { " To build elsewhere, add a server that is only for builds." } }
        }
    })
}

#[derive(Deserialize)]
pub struct ImagesInput {
    registry: String,
    builder: String,
    archive: String,
}

pub async fn save_images(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(i): Form<ImagesInput>,
) -> AppResult<Redirect> {
    let known = registries::options(&app, &actor).await?;
    for chosen in [&i.registry, &i.archive] {
        if !chosen.is_empty() && !known.iter().any(|(id, _)| id == chosen) {
            return bad("Choose one of this organization's registries.");
        }
    }
    if !i.builder.is_empty() {
        let builders = servers::builders(&app, &actor).await?;
        if !builders.iter().any(|(id, _)| *id == i.builder) {
            return bad("Choose one of this organization's build servers.");
        }
        if i.registry.is_empty() {
            return bad("A build server needs a registry that passes the image on.");
        }
    }
    let columns = json!({
        "registryId": optional(&i.registry), "buildRegistryId": null, "buildServerId": optional(&i.builder),
        "rollbackRegistryId": optional(&i.archive), "rollbackActive": !i.archive.is_empty(),
    });
    save(&app, &actor, &id, columns).await
}

async fn save(
    app: &App,
    actor: &Actor,
    id: &str,
    columns: serde_json::Value,
) -> AppResult<Redirect> {
    load(app, actor, id).await?;
    swarm::update(app, "application", id, &columns).await?;
    Ok(back(id))
}

fn back(id: &str) -> Redirect {
    Redirect::to(&format!("/applications/{id}"))
}

pub fn optional(text: &str) -> Option<&str> {
    Some(text.trim()).filter(|t| !t.is_empty())
}

#[derive(Deserialize)]
pub struct DockerInput {
    image: String,
    registry: String,
    username: String,
    password: String,
}

pub async fn save_docker(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(i): Form<DockerInput>,
) -> AppResult<Redirect> {
    let registry = i
        .registry
        .trim()
        .trim_start_matches("https://")
        .trim_end_matches('/');
    if !is_image_ref(i.image.trim()) || !(registry.is_empty() || is_image_ref(registry)) {
        return bad("Enter a valid image name and registry.");
    }
    if i.username.contains(char::is_control) || i.username.starts_with('-') {
        return bad("Enter a valid user name.");
    }
    let mut columns = json!({
        "dockerImage": i.image.trim(), "registryUrl": optional(registry), "username": optional(&i.username),
    });
    if i.username.trim().is_empty() {
        columns["password"] = json!(null);
    } else if !i.password.is_empty() {
        columns["password"] = json!(i.password);
    }
    save(&app, &actor, &id, columns).await
}

#[derive(Deserialize)]
pub struct GitInput {
    url: String,
    branch: String,
    folder: String,
    key: String,
    submodules: Option<String>,
}

pub async fn save_git(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(i): Form<GitInput>,
) -> AppResult<Redirect> {
    let (url, branch, folder) = (i.url.trim(), i.branch.trim(), i.folder.trim());
    build::check_source(url, branch)?;
    if !build::is_repo_path(folder) {
        return bad("Enter a valid folder.");
    }
    if !i.key.is_empty() {
        git_key(&app.pool, &actor, &i.key).await?;
    }
    save(
        &app,
        &actor,
        &id,
        json!({
            "customGitUrl": url, "customGitBranch": branch, "customGitBuildPath": optional(folder),
            "customGitSSHKeyId": optional(&i.key), "enableSubmodules": i.submodules.is_some(),
        }),
    )
    .await
}

pub async fn git_key(pool: &PgPool, actor: &Actor, id: &str) -> AppResult<String> {
    sqlx::query_scalar(
        r#"select "privateKey" from "ssh-key" where "sshKeyId" = $1 and "organizationId" = $2"#,
    )
    .bind(id)
    .bind(&actor.org_id)
    .fetch_optional(pool)
    .await?
    .ok_or(AppError::BadRequest(
        "Choose one of this organization's SSH keys.".into(),
    ))
}

#[derive(Deserialize)]
pub struct BuildInput {
    build_type: String,
    dockerfile: String,
    context: String,
    stage: String,
    publish: String,
    #[serde(default)]
    railpack: String,
    #[serde(default)]
    heroku: String,
    spa: Option<String>,
    env_file: Option<String>,
    no_cache: Option<String>,
    build_args: String,
    build_secrets: String,
}

pub async fn save_build(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(i): Form<BuildInput>,
) -> AppResult<Redirect> {
    if !build::TYPES.iter().any(|(t, _)| *t == i.build_type) {
        return bad("Choose a build type.");
    }
    let (railpack, heroku) = (i.railpack.trim(), i.heroku.trim());
    if [railpack, heroku]
        .iter()
        .any(|v| !v.is_empty() && !build::is_version(v))
    {
        return bad("Enter a version such as 0.15.4.");
    }
    if ![&i.dockerfile, &i.context, &i.publish]
        .iter()
        .all(|p| build::is_repo_path(p.trim()))
    {
        return bad("Paths must stay inside the repository.");
    }
    if !i.stage.trim().is_empty() && !is_docker_name(i.stage.trim()) {
        return bad("Enter a valid build stage name.");
    }
    let s = load(&app, &actor, &id).await?;
    let (args, secrets) = (
        i.build_args.replace('\r', ""),
        i.build_secrets.replace('\r', ""),
    );
    s.check(&args)?;
    s.check(&secrets)?;
    save(&app, &actor, &id, json!({
        "buildType": i.build_type, "dockerfile": optional(&i.dockerfile), "dockerContextPath": optional(&i.context),
        "dockerBuildStage": optional(&i.stage), "publishDirectory": optional(&i.publish),
        "railpackVersion": optional(railpack), "herokuVersion": optional(heroku),
        "isStaticSpa": i.spa.is_some(), "createEnvFile": i.env_file.is_some(), "cleanCache": i.no_cache.is_some(),
        "buildArgs": crypto::encrypt(&args), "buildSecrets": crypto::encrypt(&secrets),
    }))
    .await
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
    save(&app, &actor, &id, json!({"env": crypto::encrypt(&env)})).await
}

#[derive(Deserialize)]
pub struct ResourceInput {
    replicas: i32,
    memory: String,
    cpu: String,
    command: String,
}

pub async fn save_resources(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(i): Form<ResourceInput>,
) -> AppResult<Redirect> {
    if !(1..=100).contains(&i.replicas) {
        return bad("Choose between 1 and 100 copies.");
    }
    let memory = match optional(&i.memory).map(str::parse::<i64>) {
        None => None,
        Some(Ok(mb)) if (6..=16_777_216).contains(&mb) => Some((mb * MB).to_string()),
        _ => return bad("Enter a memory limit of at least 6 MB."),
    };
    let cpu = match optional(&i.cpu).map(str::parse::<f64>) {
        None => None,
        Some(Ok(n)) if (0.01..=1024.0).contains(&n) => Some(((n * 1e9).round() as i64).to_string()),
        _ => return bad("Enter a CPU limit such as 0.5 or 2."),
    };
    save(&app, &actor, &id, json!({
        "replicas": i.replicas, "memoryLimit": memory, "cpuLimit": cpu, "command": optional(&i.command),
    }))
    .await
}

#[derive(Deserialize)]
pub struct PortInput {
    published: u16,
    target: u16,
    protocol: String,
}

pub async fn add_port(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(i): Form<PortInput>,
) -> AppResult<Redirect> {
    if i.published == 0 || i.target == 0 || !matches!(i.protocol.as_str(), "tcp" | "udp") {
        return bad("Enter ports from 1 to 65535.");
    }
    load(&app, &actor, &id).await?;
    sqlx::query(
        r#"insert into port ("portId", "publishedPort", "targetPort", protocol, "applicationId")
           values ($1, $2, $3, $4::"protocolType", $5)"#,
    )
    .bind(random(21))
    .bind(i32::from(i.published))
    .bind(i32::from(i.target))
    .bind(&i.protocol)
    .bind(&id)
    .execute(&app.pool)
    .await?;
    Ok(back(&id))
}

#[derive(Deserialize)]
pub struct IdInput {
    id: String,
}

pub async fn delete_port(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(i): Form<IdInput>,
) -> AppResult<Redirect> {
    load(&app, &actor, &id).await?;
    sqlx::query(r#"delete from port where "portId" = $1 and "applicationId" = $2"#)
        .bind(&i.id)
        .bind(&id)
        .execute(&app.pool)
        .await?;
    Ok(back(&id))
}

#[derive(Deserialize)]
pub struct MountInput {
    kind: String,
    source: String,
    target: String,
    content: String,
}

pub async fn add_mount(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(i): Form<MountInput>,
) -> AppResult<Redirect> {
    let (source, target) = (i.source.trim(), i.target.trim());
    let plain = |p: &str| !p.contains(char::is_control) && !p.split('/').any(|x| x == "..");
    if !target.starts_with('/') || !plain(target) {
        return bad("The path in the container must start with a slash.");
    }
    let column = match i.kind.as_str() {
        "volume" if is_docker_name(source) => "volumeName",
        "bind" if source.starts_with('/') && plain(source) => "hostPath",
        "file" if !source.starts_with('/') && !source.is_empty() && plain(source) => "filePath",
        _ => {
            return bad(
                "Enter a valid volume name, an absolute server folder, or a relative file name.",
            );
        }
    };
    load(&app, &actor, &id).await?;
    sqlx::query(sqlx::AssertSqlSafe(format!(
        r#"insert into mount ("mountId", type, "{column}", "mountPath", content, "serviceType", "applicationId")
           values ($1, $2::"mountType", $3, $4, $5, 'application', $6)"#
    )))
    .bind(random(21))
    .bind(&i.kind)
    .bind(source)
    .bind(target)
    .bind((i.kind == "file").then(|| i.content.replace('\r', "")))
    .bind(&id)
    .execute(&app.pool)
    .await?;
    Ok(back(&id))
}

pub async fn delete_mount(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(i): Form<IdInput>,
) -> AppResult<Redirect> {
    load(&app, &actor, &id).await?;
    sqlx::query(r#"delete from mount where "mountId" = $1 and "applicationId" = $2"#)
        .bind(&i.id)
        .bind(&id)
        .execute(&app.pool)
        .await?;
    Ok(back(&id))
}

/// The server with the code of an application, which is also where its image is built.
pub fn build_server(s: &Service) -> &str {
    Some(s.text("buildServerId"))
        .filter(|b| !b.is_empty())
        .unwrap_or(s.server_id())
}

/// Where the images of an application are kept besides its own server.
struct Registries {
    main: Option<Registry>,
    archive: Option<Registry>,
}

impl Registries {
    async fn load(app: &App, actor: &Actor, s: &Service) -> AppResult<Self> {
        let find = async |id: &str| match id {
            "" => Ok(None),
            id => Registry::load(app, &actor.org_id, id).await.map(Some),
        };
        let archive = Some(s.text("rollbackRegistryId"))
            .filter(|id| s.flag("rollbackActive") && *id != main_registry(s))
            .unwrap_or("");
        Ok(Self {
            main: find(main_registry(s)).await?,
            archive: find(archive).await?,
        })
    }

    fn all(&self) -> impl Iterator<Item = &Registry> {
        self.main.iter().chain(&self.archive)
    }

    fn push(&self, image: &str) -> String {
        self.all().map(|r| r.push(image)).collect()
    }

    /// The name under which every node of the Swarm finds the image.
    fn name(&self, image: &str) -> String {
        self.main.as_ref().map_or(image.into(), |r| r.image(image))
    }
}

fn main_registry(s: &Service) -> &str {
    Some(s.text("registryId"))
        .filter(|r| !r.is_empty())
        .unwrap_or(s.text("buildRegistryId"))
}

fn build_spec(s: &Service, image: &str) -> AppResult<serde_json::Value> {
    let ports: Vec<_> = s
        .ports
        .iter()
        .map(|p| {
            json!({
                "PublishMode": p["publishMode"], "Protocol": p["protocol"],
                "TargetPort": p["targetPort"], "PublishedPort": p["publishedPort"],
            })
        })
        .collect();
    // With a port bound on the host, the old container must release it before the new one starts.
    let order = if s.ports.iter().any(|p| p["publishMode"] == "host") {
        "stop-first"
    } else {
        "start-first"
    };
    swarm::spec(
        s,
        Defaults {
            image: image.into(),
            env: s.resolve(&s.env)?,
            command: None,
            args: None,
            endpoint: json!({"Ports": ports}),
            update: json!({"Parallelism": 1, "Order": order, "FailureAction": "rollback"}),
            stop_grace_ns: None,
        },
    )
}

async fn set_preview_status(pool: &PgPool, id: &str, status: &str) -> AppResult<()> {
    sqlx::query(r#"update preview_deployments set "previewStatus" = $1::"applicationStatus" where "previewDeploymentId" = $2"#)
        .bind(status)
        .bind(id)
        .execute(pool)
        .await?;
    Ok(())
}

async fn set_status(pool: &PgPool, id: &str, status: &str) -> AppResult<()> {
    sqlx::query(r#"update application set "applicationStatus" = $1::"applicationStatus" where "applicationId" = $2"#)
        .bind(status)
        .bind(id)
        .execute(pool)
        .await?;
    Ok(())
}

struct Plan {
    service: Service,
    deployment: String,
    title: String,
    image: String,
    /// Makes the image on the server that has the code.
    script: String,
    /// The other server that runs `script`, and the lines that bring the image from there.
    builder: Option<(Target, String)>,
    /// The names of this application's images, without their tags.
    repositories: Vec<String>,
    auth: Option<RegistryAuth>,
    built: bool,
    from_git: bool,
    preview: Option<Preview>,
}

async fn start(app: &App, actor: &Actor, plan: Plan) -> AppResult<String> {
    let s = plan.service;
    let spec = build_spec(&s, &plan.image)?;
    let files = s.write_files()?;
    let (_, target) = servers::open(app, actor, s.server_id()).await?;
    let owner = plan.preview.as_ref().map_or(&s.id, |p| &p.id).clone();
    let lock = swarm::lock(app, &owner)?;
    let pool = app.pool.clone();
    let (app_, actor_) = (app.clone(), actor.clone());
    let title = format!("Deploy {}", s.name());
    jobs::spawn(app, actor, title, |job: Arc<Job>| async move {
        let _lock = lock;
        sqlx::query(
            r#"insert into deployment ("deploymentId", title, "logPath", "applicationId", "serverId", "createdAt", "startedAt", "buildServerId", "previewDeploymentId", "isPreviewDeployment")
               values ($1, $2, $3, $4, $5, $6, $6, $7, $8, $8 is not null)"#,
        )
        .bind(&plan.deployment)
        .bind(&plan.title)
        .bind(format!("job:{}", job.id))
        .bind(plan.preview.is_none().then_some(&s.id))
        .bind(s.row["serverId"].as_str())
        .bind(now_iso())
        .bind(plan.builder.is_some().then(|| s.text("buildServerId")))
        .bind(plan.preview.as_ref().map(|p| &p.id))
        .execute(&pool)
        .await?;
        let set_status = async |status| match &plan.preview {
            Some(p) => set_preview_status(&pool, &p.id, status).await,
            None => set_status(&pool, &s.id, status).await,
        };
        set_status("running").await?;
        let result = async {
            if let Some(p) = &plan.preview {
                previews::begin(&app_, &actor_, &s, p, &job).await?;
            }
            let mut script = plan.script;
            let turn = match plan.built {
                true => Some(jobs::turn(&app_, build_server(&s), &job).await?),
                false => None,
            };
            if let Some((builder, fetch)) = &plan.builder {
                builder.root_secret_job(&script, &job).await?;
                drop(turn);
                job.line("Fetching the image on the server that runs it.");
                script = format!("set -e\n{fetch}");
                target.root_secret_job(&format!("{script}\n{files}"), &job).await?;
            } else {
                target.root_secret_job(&format!("{script}\n{files}"), &job).await?;
                drop(turn);
            }
            swarm::deploy(&target, spec, plan.auth.as_ref(), &job).await
        }
        .await;
        if plan.from_git {
            let code = plan.builder.as_ref().map_or(&target, |(builder, _)| builder);
            describe_commit(&pool, code, &s, &plan.deployment).await?;
        }
        let status = if result.is_ok() { "done" } else { "error" };
        sqlx::query(r#"update deployment set status = $1::"deploymentStatus", "finishedAt" = $2 where "deploymentId" = $3"#)
            .bind(status)
            .bind(now_iso())
            .bind(&plan.deployment)
            .execute(&pool)
            .await?;
        set_status(status).await?;
        if let Some(p) = &plan.preview {
            previews::finish(&app_, &s, p, result.is_ok(), &job).await;
        }
        let (event, title) = match &result {
            Ok(()) => (Event::Deploy, format!("Deployed {}", s.name())),
            Err(_) => (Event::BuildError, format!("Deployment of {} failed", s.name())),
        };
        let failure = result.as_ref().err().map(|e| format!("{}\n{}", job.tail(), jobs::reason(e)).trim().to_string());
        if plan.preview.is_none() {
            notify::finished(&app_, &actor_.org_id, event, &s.id, title, format!("/jobs/{}", job.id), failure).await;
        }
        result?;
        job.line("The application is running.");
        if plan.built {
            let builder = plan.builder.as_ref().map(|(builder, _)| builder);
            for server in [&target].into_iter().chain(builder) {
                remove_old_images(&pool, server, &owner, &plan.repositories, &job).await?;
            }
        }
        Ok(())
    })
    .await
}

pub async fn describe_commit(
    pool: &PgPool,
    target: &Target,
    s: &Service,
    deployment: &str,
) -> AppResult<()> {
    let dir = quote(&format!("{}/code", s.dir()?));
    let out = target
        .root(&format!(
            "git -c safe.directory='*' -C {dir} log -1 --format='%H%n%s'"
        ))
        .await;
    // Only a label, so a missing one must not turn a good deployment into a failed one.
    if let Some((hash, title)) = out
        .ok()
        .filter(|o| o.code == 0)
        .as_ref()
        .and_then(|o| o.stdout.split_once('\n'))
    {
        sqlx::query(
            r#"update deployment set title = $1, description = $2 where "deploymentId" = $3"#,
        )
        .bind(title.trim())
        .bind(format!("Commit: {hash}"))
        .bind(deployment)
        .execute(pool)
        .await?;
    }
    Ok(())
}

fn image_tag(app_name: &str, deployment: &str) -> String {
    format!("{app_name}:d-{deployment}")
}

fn repositories(s: &Service, registries: &Registries) -> AppResult<Vec<String>> {
    let name = s.app_name()?;
    let remote = registries.all().map(|r| r.image(name));
    Ok(std::iter::once(name.into()).chain(remote).collect())
}

/// Every deployment has its own tag, so Swarm and "Go back" can return to an older image.
async fn remove_old_images(
    pool: &PgPool,
    target: &Target,
    owner: &str,
    repositories: &[String],
    job: &Job,
) -> AppResult<()> {
    let kept: Vec<String> = sqlx::query_scalar(
        r#"select "deploymentId" from deployment where ("applicationId" = $1 or "previewDeploymentId" = $1) and status = 'done'
           order by "createdAt" desc limit $2"#,
    )
    .bind(owner)
    .bind(KEPT_IMAGES)
    .fetch_all(pool)
    .await?;
    let keep: String = kept.iter().map(|d| format!("*:d-{d}|")).collect();
    let script = format!(
        "for repository in {}; do docker images --format '{{{{.Repository}}}}:{{{{.Tag}}}}' \"$repository\"; done | grep ':d-' | while read -r image; do
  case \"$image\" in {}) ;; *) docker rmi \"$image\" >/dev/null 2>&1 || true ;; esac
done",
        repositories.iter().map(|r| quote(r)).collect::<Vec<_>>().join(" "),
        keep.trim_end_matches('|')
    );
    target.root_job(&script, None, job).await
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
    let plan = if s.text("sourceType") == "docker" {
        let (username, password) = (s.text("username"), s.text("password"));
        let auth = (!username.is_empty() && !password.is_empty()).then(|| RegistryAuth {
            server: s.text("registryUrl").into(),
            username: username.into(),
            password: password.into(),
        });
        Plan {
            script: build::pull_script(&s)?,
            image: s.text("dockerImage").into(),
            title: title.unwrap_or(s.text("dockerImage")).into(),
            built: false,
            from_git: false,
            builder: None,
            repositories: Vec::new(),
            deployment: random(21),
            auth,
            preview: None,
            service: s,
        }
    } else {
        built(app, actor, s, title.unwrap_or("Manual deployment"), None).await?
    };
    start(app, actor, plan).await
}

/// Deploys `s`, which is the application as the preview needs it.
pub async fn start_preview(
    app: &App,
    actor: &Actor,
    mut s: Service,
    preview: Preview,
    title: &str,
) -> AppResult<String> {
    s.unlock(app).await?;
    let plan = built(app, actor, s, title, Some(preview)).await?;
    start(app, actor, plan).await
}

async fn built(
    app: &App,
    actor: &Actor,
    s: Service,
    title: &str,
    preview: Option<Preview>,
) -> AppResult<Plan> {
    let deployment = random(21);
    let source = match s.text("sourceType") {
        "drop" => None,
        _ => Some(git::source(app, actor, &s).await?),
    };
    let registries = Registries::load(app, actor, &s).await?;
    let image = image_tag(s.app_name()?, &deployment);
    let builder = match build_server(&s) {
        server if server == s.server_id() => None,
        server => {
            let Some(registry) = &registries.main else {
                return bad(
                    "This application is built on another server. Choose the registry that passes the image on.",
                );
            };
            let (_, target) = servers::open(app, actor, server).await?;
            Some((target, registry.pull(&image)))
        }
    };
    let build = Build {
        app: &s,
        image: &image,
        source: source.as_ref(),
        folder: source
            .as_ref()
            .map_or(s.text("dropBuildPath"), |s| &s.folder),
        build_args: swarm::decrypt(s.row["buildArgs"].as_str())?,
        build_secrets: swarm::decrypt(s.row["buildSecrets"].as_str())?,
        patches: if preview.is_some() {
            // They were written for the branch of the application and need not fit other code.
            String::new()
        } else {
            patches::apply_script(app, "application", &s).await?
        },
    };
    let script = format!("{}\n{}", build.script()?, registries.push(&image));
    Ok(Plan {
        script,
        image: registries.name(&image),
        repositories: repositories(&s, &registries)?,
        builder,
        title: title.into(),
        built: true,
        from_git: source.is_some(),
        deployment,
        auth: registries.main.map(|r| r.auth),
        service: s,
        preview,
    })
}

pub fn history_section(base: &str, count: usize) -> Html {
    html! {
        @if count > 1 {
            (ui::action(&format!("{base}/history/delete"), "Clear history",
                Some("Delete the list and logs of all deployments except the newest? You cannot go back to those versions afterwards."), &[]))
        }
    }
}

/// Forgets all finished deployments but the newest. `table` must be a constant.
pub async fn forget(app: &App, table: &'static str, id: &str) -> AppResult<()> {
    sqlx::query(AssertSqlSafe(format!(
        r#"with old as (delete from deployment d where d."{table}Id" = $1 and d.status <> 'running'
               and d."deploymentId" <> (select "deploymentId" from deployment where "{table}Id" = $1 order by "createdAt" desc limit 1)
             returning "logPath")
           delete from dokploy_rs.job where id in (select substr("logPath", 5) from old where "logPath" like 'job:%')"#
    )))
    .bind(id)
    .execute(&app.pool)
    .await?;
    Ok(())
}

pub async fn clear_history(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
) -> AppResult<Redirect> {
    load(&app, &actor, &id).await?;
    forget(&app, "application", &id).await?;
    Ok(Redirect::to(&format!("/applications/{id}")))
}

#[derive(Deserialize)]
pub struct RollbackInput {
    deployment: String,
}

pub async fn rollback(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(i): Form<RollbackInput>,
) -> AppResult<Redirect> {
    let mut s = load(&app, &actor, &id).await?;
    s.unlock(&app).await?;
    let title: String = sqlx::query_scalar(
        r#"select title from deployment where "deploymentId" = $1 and "applicationId" = $2 and status = 'done' and "logPath" like 'job:%'"#,
    )
    .bind(&i.deployment)
    .bind(&id)
    .fetch_one(&app.pool)
    .await?;
    let old = image_tag(s.app_name()?, &i.deployment);
    let deployment = random(21);
    // Tagged again under the new deployment, so clean-up counts it as recent.
    let image = image_tag(s.app_name()?, &deployment);
    let registries = Registries::load(&app, &actor, &s).await?;
    let fetch: String = registries
        .archive
        .iter()
        .chain(&registries.main)
        .map(|r| {
            let pull = r.pull(&old);
            format!(
                "docker image inspect {} >/dev/null 2>&1 || {} || true\n",
                quote(&old),
                pull.trim_end()
            )
        })
        .collect();
    let script = format!(
        "set -e
{fetch}docker image inspect {old} >/dev/null 2>&1 || {{ echo 'The image of that version was already removed. Only the last {KEPT_IMAGES} versions are kept.' >&2; exit 1; }}
docker tag {old} {}
{}",
        quote(&image),
        registries.push(&image),
        old = quote(&old)
    );
    let title = format!("Back to: {}", title.trim_start_matches("Back to: "));
    let url = start(
        &app,
        &actor,
        Plan {
            service: s,
            deployment,
            title,
            image: registries.name(&image),
            repositories: Vec::new(),
            builder: None,
            script,
            auth: registries.main.map(|r| r.auth),
            built: false,
            from_git: false,
            preview: None,
        },
    )
    .await?;
    Ok(Redirect::to(&url))
}

async fn scale(app: App, actor: Actor, id: String, on: bool) -> AppResult<Redirect> {
    let s = load(&app, &actor, &id).await?;
    let (_, target) = servers::open(&app, &actor, s.server_id()).await?;
    let copies = if on {
        s.number("replicas").unwrap_or(1)
    } else {
        0
    };
    let script = swarm::scale_script(s.app_name()?, copies);
    let lock = swarm::lock(&app, &s.id)?;
    let pool = app.pool.clone();
    let title = format!("{} {}", if on { "Start" } else { "Stop" }, s.name());
    let url = jobs::spawn(&app, &actor, title, |job: Arc<Job>| async move {
        let _lock = lock;
        target.root_job(&script, None, &job).await?;
        set_status(&pool, &s.id, if on { "done" } else { "idle" }).await
    })
    .await?;
    Ok(Redirect::to(&url))
}

pub async fn start_service(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
) -> AppResult<Redirect> {
    scale(app, actor, id, true).await
}

pub async fn stop_service(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
) -> AppResult<Redirect> {
    scale(app, actor, id, false).await
}

pub async fn logs(State(app): State<App>, actor: Actor, Path(id): Path<String>) -> AppResult<Html> {
    let s = load(&app, &actor, &id).await?;
    let (_, target) = servers::open(&app, &actor, s.server_id()).await?;
    let text = target
        .root(&format!(
            "docker service logs --raw --tail 500 {} 2>&1 || true",
            quote(s.app_name()?)
        ))
        .await?
        .ok()?;
    let explain = ai::explain_form(&app, &actor, ai::Log::Service(&text)).await?;
    Ok(ui::page(
        &actor,
        &format!("{} logs", s.name()),
        html! {
            p { a href=(format!("/applications/{id}")) { "Back to the application" } }
            (explain)
            pre.log { (text) }
        },
    ))
}

#[derive(Deserialize)]
pub struct DeleteInput {
    volumes: Option<String>,
}

/// Takes the service `name` and everything that was made for it off the servers.
pub struct Removal {
    target: Target,
    script: String,
    builder: Option<Target>,
    clean: String,
}

impl Removal {
    /// `more` are shell lines that run when the service has stopped.
    pub async fn new(
        app: &App,
        actor: &Actor,
        s: &Service,
        name: &str,
        more: &str,
    ) -> AppResult<Self> {
        let (_, target) = servers::open(app, actor, s.server_id()).await?;
        let builder = match build_server(s) {
            server if server == s.server_id() => None,
            server => Some(servers::open(app, actor, server).await?.1),
        };
        let clean = format!(
            "images=$(docker images -q {} | sort -u); [ -z \"$images\" ] || docker rmi -f $images >/dev/null\nrm -rf {}\n",
            quote(name),
            quote(&format!("{APPS_DIR}/{name}")),
        );
        let script = format!(
            "set -e\n{}{more}{clean}rm -f {}\n",
            swarm::remove_script(name),
            quote(&format!("/etc/dokploy/traefik/dynamic/{name}.yml"))
        );
        Ok(Self {
            target,
            script,
            builder,
            clean,
        })
    }

    pub async fn run(&self, job: &Job) -> AppResult<()> {
        self.target.root_job(&self.script, None, job).await?;
        if let Some(builder) = &self.builder {
            builder.root_job(&self.clean, None, job).await?;
        }
        Ok(())
    }
}

pub async fn delete(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(i): Form<DeleteInput>,
) -> AppResult<Redirect> {
    let s = load(&app, &actor, &id).await?;
    let volumes = match i.volumes {
        Some(_) => swarm::remove_volumes_script(&s),
        None => String::new(),
    };
    let mut removals = vec![Removal::new(&app, &actor, &s, s.app_name()?, &volumes).await?];
    let mut locks = Vec::new();
    for p in previews::of_application(&app.pool, &s.id).await? {
        locks.push(swarm::lock(&app, &p.id)?);
        removals.push(Removal::new(&app, &actor, &s, &p.app_name, "").await?);
    }
    let lock = swarm::lock(&app, &s.id)?;
    let pool = app.pool.clone();
    let title = format!("Delete {}", s.name());
    let url = jobs::spawn(&app, &actor, title, |job: Arc<Job>| async move {
        let _locks = (lock, locks);
        for removal in removals {
            removal.run(&job).await?;
        }
        sqlx::query(r#"delete from application where "applicationId" = $1"#)
            .bind(&s.id)
            .execute(&pool)
            .await?;
        job.line("Deleted.");
        Ok(())
    })
    .await?;
    Ok(Redirect::to(&url))
}
