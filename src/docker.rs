use axum::Form;
use axum::extract::{Path, Query, State};
use axum::response::{IntoResponse, Redirect, Response};
use maud::{Html, html};
use serde::Deserialize;
use serde_json::Value;
use sqlx::AssertSqlSafe;

use crate::access::Actor;
use crate::error::{AppResult, bad};
use crate::exec::Target;
use crate::logs::Choice;
use crate::notify::{self, Event, Message};
use crate::runs::SERVICES;
use crate::util::{is_docker_name, is_image_ref, quote, random};
use crate::{App, ai, jobs, servers, ui};

fn rows(section: &str) -> Vec<Value> {
    section
        .lines()
        .filter_map(|l| serde_json::from_str(l).ok())
        .collect()
}

fn field<'a>(row: &'a Value, name: &str) -> &'a str {
    row[name].as_str().unwrap_or("")
}

pub async fn show(State(app): State<App>, actor: Actor, Path(id): Path<String>) -> AppResult<Html> {
    let (view, target) = servers::open(&app, &actor, &id).await?;
    let text = target
        .root(
            "command -v docker >/dev/null || { echo 'Docker is not installed. Use Prepare server on the Overview tab.' >&2; exit 1; }
set -e
docker ps -a --format '{{json .}}'; echo '--split--'
docker images --format '{{json .}}'; echo '--split--'
docker volume ls --format '{{json .}}'; echo '--split--'
docker system df",
        )
        .await?
        .ok()?;
    let mut sections = text.split("--split--\n");
    let containers = rows(sections.next().unwrap_or(""));
    let images = rows(sections.next().unwrap_or(""));
    let volumes = rows(sections.next().unwrap_or(""));
    let usage = sections.next().unwrap_or("");
    let nightly = is_nightly(&app, &id).await?;
    let base = format!("/servers/{id}/docker");
    let container = format!("{base}/container");
    Ok(ui::server_page(
        &actor,
        &view,
        "Docker",
        html! {
            p { a href=(format!("/servers/{id}/docker/events")) { "What happened lately" } }
            h2 { "Containers" }
            @if containers.is_empty() { p.muted { "No containers." } } @else {
                (ui::table(&["Name", "Image", "Status", ""], html! {
                    @for c in &containers {
                        @let name = field(c, "Names");
                        @let cid = field(c, "ID");
                        tr {
                            td { (name) }
                            td { (field(c, "Image")) }
                            td { (ui::state(field(c, "State"))) " " (field(c, "Status")) }
                            td {
                                a href=(format!("{base}/logs?id={cid}")) { "Logs" } " "
                                a href=(format!("{base}/details?id={cid}")) { "Details" } " "
                                @if field(c, "State") == "running" {
                                    a href=(format!("/servers/{id}/terminal?container={cid}")) { "Terminal" } " "
                                    @if actor.is_admin() { a href=(format!("/servers/{id}/files?container={cid}")) { "Files" } " " }
                                    (ui::action(&container, "Restart", None, &[("action", "restart"), ("id", cid)]))
                                    (ui::action(&container, "Stop", Some(&format!("Stop {name}?")), &[("action", "stop"), ("id", cid)]))
                                } @else {
                                    (ui::action(&container, "Start", None, &[("action", "start"), ("id", cid)]))
                                }
                                (ui::action(&container, "Delete", Some(&format!("Delete the container {name}?")), &[("action", "rm"), ("id", cid)]))
                            }
                        }
                    }
                }))
            }
            h2 { "Images" }
            @if images.is_empty() { p.muted { "No images." } } @else {
                (ui::table(&["Image", "Size", "Created", ""], html! {
                    @for i in &images {
                        @let name = format!("{}:{}", field(i, "Repository"), field(i, "Tag"));
                        @let reference = if name.contains("<none>") { field(i, "ID") } else { &name };
                        tr {
                            td { (name) }
                            td { (field(i, "Size")) }
                            td { (field(i, "CreatedSince")) }
                            td { (ui::action(&format!("{base}/remove-image"), "Delete", Some(&format!("Delete the image {name}?")), &[("name", reference)])) }
                        }
                    }
                }))
            }
            h2 { "Pull an image" }
            form method="post" action=(format!("{base}/pull")) {
                label { "Image, such as nginx:latest" input name="name" required autocapitalize="off"; }
                button { "Pull image" }
            }
            h2 { "Build an image" }
            form method="post" action=(format!("{base}/build")) {
                label { "Image name and tag" input name="tag" required placeholder="my-app:latest" autocapitalize="off"; }
                label { "Public Git repository (https)" input name="git" type="url" placeholder="https://github.com/owner/repo"; }
                label { "Branch, tag or commit" input name="reference" autocapitalize="off"; }
                label { "Folder in the repository" input name="folder" autocapitalize="off"; }
                label { "Dockerfile name" input name="file" value="Dockerfile" autocapitalize="off"; }
                label { "Or paste a Dockerfile instead of using a repository" textarea name="dockerfile" spellcheck="false" {} }
                button { "Build image" }
            }
            h2 { "Volumes" }
            @if volumes.is_empty() { p.muted { "No volumes." } } @else {
                (ui::table(&["Name", "Driver", ""], html! {
                    @for v in &volumes {
                        @let name = field(v, "Name");
                        tr {
                            td { (name) }
                            td { (field(v, "Driver")) }
                            td { (ui::action(&format!("{base}/remove-volume"), "Delete", Some(&format!("Delete the volume {name} and all data in it?")), &[("name", name)])) }
                        }
                    }
                }))
            }
            h2 { "Disk usage" }
            pre.log { (usage) }
            (ui::action(&format!("{base}/prune"), "Clean up",
                Some("Delete stopped containers, unused images and build cache? Volumes and older versions of your applications are kept."), &[]))
            details {
                summary { "Clean up one kind only" }
                (ui::action(&format!("{base}/clean"), "Stopped containers", Some("Delete stopped containers? Those of Compose services are kept."), &[("what", "containers")]))
                (ui::action(&format!("{base}/clean"), "Unused images", Some("Delete unused images? Older versions of your applications are kept."), &[("what", "images")]))
                (ui::action(&format!("{base}/clean"), "Build cache", Some("Delete the build cache? The next builds take longer."), &[("what", "cache")]))
                (ui::action(&format!("{base}/clean"), "Unused volumes", Some("Delete all volumes that no container uses, with the data in them? Volumes of services in OpenDeploy are kept, also of stopped ones."), &[("what", "volumes")]))
            }
            @if nightly { p { "This also runs every night at 23:50 UTC." }
                (ui::action(&format!("{base}/nightly"), "Do not clean up every night", None, &[("on", "")]))
            } @else { (ui::action(&format!("{base}/nightly"), "Clean up every night", Some("Clean up Docker on this server every night at 23:50 UTC?"), &[("on", "1")])) }
        },
    ))
}

async fn run(
    app: &App,
    actor: &Actor,
    id: &str,
    title: String,
    script: String,
    stdin: Option<Vec<u8>>,
) -> AppResult<Redirect> {
    let (view, target) = servers::open(app, actor, id).await?;
    let url = jobs::root_script(
        app,
        actor,
        target,
        format!("{}: {title}", view.name),
        script,
        stdin,
    )
    .await?;
    Ok(Redirect::to(&url))
}

#[derive(Deserialize)]
pub struct ContainerInput {
    action: String,
    id: String,
}

pub async fn container(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(input): Form<ContainerInput>,
) -> AppResult<Redirect> {
    if !is_docker_name(&input.id) {
        return bad("That is not a valid container.");
    }
    if !matches!(
        input.action.as_str(),
        "start" | "stop" | "restart" | "kill" | "rm"
    ) {
        return bad("Unknown action.");
    }
    let force = if input.action == "rm" { " -f" } else { "" };
    let script = format!("docker {}{force} {}", input.action, quote(&input.id));
    run(
        &app,
        &actor,
        &id,
        format!("{} container {}", input.action, input.id),
        script,
        None,
    )
    .await
}

#[derive(Deserialize)]
pub struct LogsQuery {
    id: String,
}

pub async fn details(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Query(q): Query<LogsQuery>,
) -> AppResult<Html> {
    if !is_docker_name(&q.id) {
        return bad("That is not a valid container.");
    }
    let (view, target) = servers::open(&app, &actor, &id).await?;
    let text = target
        .root(&format!(
            "docker container inspect --format '{{{{json .}}}}' {}",
            quote(&q.id)
        ))
        .await?
        .ok()?;
    let c: Value = serde_json::from_str(text.trim()).map_err(anyhow::Error::from)?;
    let mounts = c["Mounts"].as_array().map_or(&[][..], Vec::as_slice);
    let networks = c["NetworkSettings"]["Networks"].as_object();
    let ports = c["NetworkSettings"]["Ports"].as_object();
    let published = |to: &Value| {
        let to = to.as_array().into_iter().flatten();
        let to = to.map(|p| format!("{}:{}", field(p, "HostIp"), field(p, "HostPort")));
        to.collect::<Vec<_>>().join(", ")
    };
    Ok(ui::server_page(
        &actor,
        &view,
        "Docker",
        html! {
            h2 { (field(&c, "Name").trim_start_matches('/')) " " (ui::state(field(&c["State"], "Status"))) }
            p { (field(&c["Config"], "Image")) }
            p.muted { "Started " (field(&c["State"], "StartedAt")) ". Restarts by Docker: " (c["RestartCount"]) "." }
            h2 { "Storage" }
            @if mounts.is_empty() { p.muted { "Nothing is mounted. Files that the container writes are lost when it is replaced." } } @else {
                (ui::table(&["Kind", "On the server", "In the container", ""], html! {
                    @for m in mounts {
                        tr {
                            td { (field(m, "Type")) }
                            td { (m["Name"].as_str().unwrap_or(field(m, "Source"))) }
                            td { code { (field(m, "Destination")) } }
                            td { @if m["RW"] == false { "Read only" } }
                        }
                    }
                }))
            }
            h2 { "Networks" }
            (ui::table(&["Name", "Address", "Names in the network"], html! {
                @for (name, n) in networks.into_iter().flatten() {
                    tr {
                        td { (name) }
                        td { (field(n, "IPAddress")) " " (field(n, "GlobalIPv6Address")) }
                        td { (n["DNSNames"].as_array().into_iter().flatten().filter_map(Value::as_str).collect::<Vec<_>>().join(", ")) }
                    }
                }
            }))
            @if let Some(ports) = ports.filter(|p| !p.is_empty()) {
                h2 { "Ports" }
                (ui::table(&["In the container", "On the server"], html! {
                    @for (port, to) in ports { tr { td { (port) } td { (published(to)) } } }
                }))
            }
            details {
                summary { "Everything Docker knows" }
                p.muted { "The variables can hold passwords." }
                pre.log { (serde_json::to_string_pretty(&c).unwrap_or_default()) }
            }
        },
    ))
}

pub async fn logs(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Query(q): Query<LogsQuery>,
    Query(choice): Query<Choice>,
) -> AppResult<Response> {
    if !is_docker_name(&q.id) {
        return bad("That is not a valid container.");
    }
    let (view, target) = servers::open(&app, &actor, &id).await?;
    let text = target
        .root(&format!(
            "docker logs {} {} 2>&1",
            choice.options(),
            quote(&q.id)
        ))
        .await?
        .ok()?;
    let text = choice.filter(&text);
    if let Some(answer) = choice.plain(&q.id, &text) {
        return Ok(answer);
    }
    let explain = ai::explain_form(&app, &actor, ai::Log::Service(&text)).await?;
    Ok(ui::server_page(
        &actor,
        &view,
        "Docker",
        html! {
            h2 { "Log of " (q.id) }
            (explain)
            (choice.show(&text, &[("id", &q.id)]))
        },
    )
    .into_response())
}

#[derive(Deserialize)]
pub struct EventsQuery {
    minutes: Option<u32>,
}

const SPANS: [(u32, &str); 4] = [
    (15, "15 minutes"),
    (60, "1 hour"),
    (360, "6 hours"),
    (1440, "1 day"),
];
const SHOWN_EVENTS: usize = 500;

/// The newest events, last one first.
pub async fn events_of(target: &Target, minutes: u32) -> AppResult<Vec<Value>> {
    // Health checks run a command in the container every few seconds and would hide the rest.
    let script = format!(
        "docker events --since {minutes}m --until 0s --format '{{{{json .}}}}' | grep -v '\"Action\":\"exec_' | tail -n {SHOWN_EVENTS} || true"
    );
    let text = target.root(&script).await?.ok()?;
    let read = |line| serde_json::from_str(line).ok();
    Ok(text.lines().rev().filter_map(read).collect())
}

pub async fn events(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Query(q): Query<EventsQuery>,
) -> AppResult<Html> {
    let (view, target) = servers::open(&app, &actor, &id).await?;
    let minutes = q.minutes.unwrap_or(15).clamp(1, 1440);
    let events = events_of(&target, minutes).await?;
    let text = |v: &Value| v.as_str().unwrap_or("").to_string();
    Ok(ui::server_page(
        &actor,
        &view,
        "Docker",
        html! {
            p { a href=(format!("/servers/{id}/docker")) { "Back to Docker" } }
            h2 { "What happened lately" }
            form {
                label { "Time" select name="minutes" {
                    @for (m, label) in SPANS { option value=(m) selected[m == minutes] { (label) } }
                } }
                button { "Show" }
            }
            @if events.is_empty() { p { "Nothing happened in this time." } } @else {
                (ui::table(&["Time (UTC)", "What", "Event", "Name", "Details"], html! {
                    @for e in &events {
                        @let facts = &e["Actor"]["Attributes"];
                        @let time = chrono::DateTime::from_timestamp(e["time"].as_i64().unwrap_or(0), 0);
                        tr {
                            td { (time.map(|t| t.format("%Y-%m-%d %H:%M:%S").to_string()).unwrap_or_default()) }
                            td { (text(&e["Type"])) }
                            td { (text(&e["Action"])) }
                            td { (facts["name"].as_str().map_or_else(|| text(&e["Actor"]["ID"]).chars().take(20).collect(), str::to_string)) }
                            td { (text(&facts["image"])) @if let Some(code) = facts["exitCode"].as_str() { " exit code " (code) } }
                        }
                    }
                }))
                @if events.len() == SHOWN_EVENTS { p.muted { "Only the newest " (SHOWN_EVENTS) " events are shown." } }
            }
        },
    ))
}

#[derive(Deserialize)]
pub struct NameInput {
    name: String,
}

pub async fn pull(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(input): Form<NameInput>,
) -> AppResult<Redirect> {
    let name = input.name.trim();
    if !is_image_ref(name) {
        return bad("That is not a valid image name.");
    }
    run(
        &app,
        &actor,
        &id,
        format!("pull {name}"),
        format!("docker pull {}", quote(name)),
        None,
    )
    .await
}

pub async fn remove_image(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(input): Form<NameInput>,
) -> AppResult<Redirect> {
    if !is_image_ref(&input.name) {
        return bad("That is not a valid image name.");
    }
    run(
        &app,
        &actor,
        &id,
        format!("delete image {}", input.name),
        format!("docker rmi {}", quote(&input.name)),
        None,
    )
    .await
}

pub async fn remove_volume(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(input): Form<NameInput>,
) -> AppResult<Redirect> {
    if !is_docker_name(&input.name) {
        return bad("That is not a valid volume name.");
    }
    run(
        &app,
        &actor,
        &id,
        format!("delete volume {}", input.name),
        format!("docker volume rm {}", quote(&input.name)),
        None,
    )
    .await
}

const CLEAN_CONTAINERS: &str = r#"echo "Stopped containers:"; docker container prune -f --filter 'label!=com.docker.compose.project'
"#;

/// Images that OpenDeploy built for applications have tags starting with "d-". Swarm no longer uses the
/// older ones, but "Go back" needs them, so a plain `docker system prune -a` would break that.
const CLEAN_IMAGES: &str = r#"echo "Unused images:"; docker image prune -f
used=$( { docker ps -aq | xargs -r docker inspect -f '{{.Image}}'; docker service ls --format '{{.Image}}' 2>/dev/null; } )
docker images --no-trunc --format '{{.ID}} {{.Repository}} {{.Tag}}' | while read -r id name tag; do
  case "$name $tag" in *"<none>"*|*" d-"*) continue ;; esac
  printf '%s\n' "$used" | grep -qxF -e "$id" -e "$name:$tag" && continue
  printf '%s\n' "$used" | grep -qF "$name:$tag@" && continue
  docker rmi "$name:$tag" || true
done
"#;

const CLEAN_CACHE: &str = "echo 'Build cache:'; docker builder prune -af\n";

fn clean_all() -> String {
    [CLEAN_CONTAINERS, CLEAN_IMAGES, CLEAN_CACHE].concat()
}

/// Deletes volumes that no container uses. A stopped service may have no container, so everything
/// that OpenDeploy knows by name is kept.
async fn clean_volumes(app: &App, id: &str) -> AppResult<String> {
    let known: Vec<String> = sqlx::query_scalar(AssertSqlSafe(format!(
        r#"with svc as ({SERVICES})
           select "appName" from svc where coalesce("serverId", 'local') = $1 and "appName" <> ''
           union select "volumeName" from mount where "volumeName" <> ''"#
    )))
    .bind(id)
    .fetch_all(&app.pool)
    .await?;
    Ok(format!(
        r#"set -e
known={}
used=$(docker service ls -q | xargs -r docker service inspect -f '{{{{range .Spec.TaskTemplate.ContainerSpec.Mounts}}}}{{{{println .Source}}}}{{{{end}}}}')
docker volume ls -qf dangling=true | while read -r volume; do
  printf '%s\n' "$used" | grep -qxF -e "$volume" && continue
  printf '%s\n' "$known" | awk -v v="$volume" '$0 == v || index(v, $0 "-") == 1 || index(v, $0 "_") == 1 {{ found = 1 }} END {{ exit !found }}' && {{ echo "Kept, because a service of OpenDeploy uses it: $volume"; continue; }}
  docker volume rm "$volume" || true
done"#,
        quote(&known.join("\n"))
    ))
}

#[derive(Deserialize)]
pub struct CleanInput {
    what: String,
}

pub async fn clean(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(input): Form<CleanInput>,
) -> AppResult<Redirect> {
    let (title, script) = match input.what.as_str() {
        "containers" => ("delete stopped containers", CLEAN_CONTAINERS.to_string()),
        "images" => ("delete unused images", CLEAN_IMAGES.to_string()),
        "cache" => ("delete the build cache", CLEAN_CACHE.to_string()),
        "volumes" => ("delete unused volumes", clean_volumes(&app, &id).await?),
        _ => return bad("Choose what to delete."),
    };
    run(&app, &actor, &id, title.into(), script, None).await
}

pub async fn is_nightly(app: &App, id: &str) -> AppResult<bool> {
    let on: Option<bool> = if id == "local" {
        sqlx::query_scalar(r#"select "enableDockerCleanup" from "webServerSettings" limit 1"#)
            .fetch_optional(&app.pool)
            .await?
    } else {
        sqlx::query_scalar(r#"select "enableDockerCleanup" from server where "serverId" = $1"#)
            .bind(id)
            .fetch_optional(&app.pool)
            .await?
    };
    Ok(on.unwrap_or(false))
}

#[derive(Deserialize)]
pub struct NightlyInput {
    on: String,
}

pub async fn set_nightly(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(input): Form<NightlyInput>,
) -> AppResult<Redirect> {
    servers::open(&app, &actor, &id).await?;
    let on = !input.on.is_empty();
    if id == "local" {
        let saved = sqlx::query(r#"update "webServerSettings" set "enableDockerCleanup" = $1"#)
            .bind(on)
            .execute(&app.pool)
            .await?;
        if saved.rows_affected() == 0 {
            sqlx::query(
                r#"insert into "webServerSettings" (id, "enableDockerCleanup") values ($1, $2)"#,
            )
            .bind(random(21))
            .bind(on)
            .execute(&app.pool)
            .await?;
        }
    } else {
        sqlx::query(r#"update server set "enableDockerCleanup" = $1 where "serverId" = $2"#)
            .bind(on)
            .bind(&id)
            .execute(&app.pool)
            .await?;
    }
    Ok(Redirect::to(&format!("/servers/{id}/docker")))
}

pub async fn nightly(app: &App, actor: &Actor, id: &str) -> AppResult<String> {
    let (view, target) = servers::open(app, actor, id).await?;
    let (notifier, org) = (app.clone(), actor.org_id.clone());
    let title = format!("Docker clean-up on {}", view.name);
    jobs::spawn(app, actor, title.clone(), |job| async move {
        let result = target.root_job(&clean_all(), None, &job).await;
        let message = Message {
            title: match &result {
                Ok(()) => title,
                Err(_) => format!("{title} failed"),
            },
            good: result.is_ok(),
            facts: vec![("Server", "serverName", view.name.clone())],
            detail: job.tail(),
            kind: "docker-cleanup",
            path: format!("/jobs/{}", job.id),
            link: None,
        };
        notify::send(&notifier, &org, Event::Cleanup, message);
        result
    })
    .await
}

pub async fn prune(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
) -> AppResult<Redirect> {
    run(
        &app,
        &actor,
        &id,
        "Docker clean-up".into(),
        clean_all(),
        None,
    )
    .await
}

#[derive(Deserialize)]
pub struct BuildInput {
    tag: String,
    git: String,
    reference: String,
    folder: String,
    file: String,
    dockerfile: String,
}

fn is_path(s: &str) -> bool {
    !s.starts_with(['-', '/'])
        && !s.split('/').any(|p| p == "..")
        && s.chars()
            .all(|c| c.is_ascii_alphanumeric() || "._-/".contains(c))
}

fn build_script(input: &BuildInput) -> Result<(String, Option<Vec<u8>>), &'static str> {
    let tag = input.tag.trim();
    if !is_image_ref(tag) || tag.contains('@') {
        return Err("Enter a valid image name, such as my-app:latest.");
    }
    let git = input.git.trim();
    if git.is_empty() {
        let text = input.dockerfile.replace('\r', "");
        if text.trim().is_empty() {
            return Err("Enter a Git repository or paste a Dockerfile.");
        }
        return Ok((
            format!("docker build -t {} -", quote(tag)),
            Some(text.into_bytes()),
        ));
    }
    if !input.dockerfile.trim().is_empty() {
        return Err("Use either a Git repository or a pasted Dockerfile, not both.");
    }
    if !git.starts_with("https://")
        || git.contains(['@', '#', '?'])
        || git.chars().any(|c| c.is_whitespace() || c.is_control())
    {
        return Err("Enter a public https:// repository address without a user name or token.");
    }
    let (reference, folder, file) = (
        input.reference.trim(),
        input.folder.trim().trim_matches('/'),
        input.file.trim(),
    );
    if ![reference, folder, file].into_iter().all(is_path) {
        return Err(
            "The branch, folder or Dockerfile name contains characters that are not allowed.",
        );
    }
    // Docker only treats an https address as a repository when it ends in .git.
    let git = git.trim_end_matches('/');
    let git = if git.ends_with(".git") {
        git.to_string()
    } else {
        format!("{git}.git")
    };
    let fragment = match (reference, folder) {
        ("", "") => String::new(),
        (r, "") => format!("#{r}"),
        (r, f) => format!("#{r}:{f}"),
    };
    let file = if file.is_empty() { "Dockerfile" } else { file };
    Ok((
        format!(
            "docker build -t {} -f {} {}",
            quote(tag),
            quote(file),
            quote(&(git + &fragment))
        ),
        None,
    ))
}

pub async fn build(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(input): Form<BuildInput>,
) -> AppResult<Redirect> {
    match build_script(&input) {
        Ok((script, stdin)) => {
            run(
                &app,
                &actor,
                &id,
                format!("build {}", input.tag.trim()),
                script,
                stdin,
            )
            .await
        }
        Err(message) => bad(message),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn input(git: &str, reference: &str, folder: &str) -> BuildInput {
        BuildInput {
            tag: "app:1".into(),
            git: git.into(),
            reference: reference.into(),
            folder: folder.into(),
            file: String::new(),
            dockerfile: String::new(),
        }
    }

    #[test]
    fn git_builds_use_a_repository_context() {
        let (script, stdin) =
            build_script(&input("https://github.com/a/b", "main", "/api/")).unwrap();
        assert_eq!(
            script,
            "docker build -t 'app:1' -f 'Dockerfile' 'https://github.com/a/b.git#main:api'"
        );
        assert!(stdin.is_none());
    }

    #[test]
    fn unsafe_build_input_is_rejected() {
        for bad in [
            input("file:///etc", "", ""),
            input("https://user:token@github.com/a/b", "", ""),
            input("https://github.com/a/b", "--upload-pack=x", ""),
            input("https://github.com/a/b", "", "../../etc"),
            input("", "", ""),
        ] {
            assert!(build_script(&bad).is_err());
        }
    }
}
