use axum::Form;
use axum::extract::{Path, Query, State};
use axum::response::Redirect;
use maud::{Html, html};
use serde::Deserialize;
use serde_json::Value;

use crate::access::Actor;
use crate::error::{AppResult, bad};
use crate::util::{is_docker_name, is_image_ref, quote};
use crate::{App, jobs, servers, ui};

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
    let base = format!("/servers/{id}/docker");
    let container = format!("{base}/container");
    Ok(ui::server_page(
        &actor,
        &view,
        "Docker",
        html! {
            h2 { "Containers" }
            @if containers.is_empty() { p.muted { "No containers." } } @else {
                (ui::table(&["Name", "Image", "Status", ""], html! {
                    @for c in &containers {
                        @let name = field(c, "Names");
                        @let cid = field(c, "ID");
                        tr {
                            td { (name) }
                            td { (field(c, "Image")) }
                            td { (ui::badge(field(c, "State"))) " " (field(c, "Status")) }
                            td {
                                a href=(format!("{base}/logs?id={cid}")) { "Logs" } " "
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
                Some("Delete stopped containers, unused images and build cache? Volumes are kept."), &[]))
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
    if !matches!(input.action.as_str(), "start" | "stop" | "restart" | "rm") {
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

pub async fn logs(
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
        .root(&format!("docker logs --tail 500 {} 2>&1", quote(&q.id)))
        .await?
        .ok()?;
    Ok(ui::server_page(
        &actor,
        &view,
        "Docker",
        html! {
            h2 { "Last 500 log lines of " (q.id) }
            pre.log { (text) }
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
        "docker system prune -af".into(),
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
