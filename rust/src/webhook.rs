//! Deployments started from outside: by a push to a Git repository or a new Docker image.

use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use axum::Form;
use axum::Json;
use axum::body::Bytes;
use axum::extract::{Path, State};
use axum::http::{HeaderMap, StatusCode, header};
use axum::response::{IntoResponse, Redirect, Response};
use globset::GlobBuilder;
use maud::{Html, html};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::{AssertSqlSafe, Row};

use hmac::{Hmac, Mac};
use sha2::Sha256;

use crate::access::Actor;
use crate::apps::{check, code};
use crate::error::{AppResult, bad};
use crate::notify::{self, Event};
use crate::swarm::{self, Service};
use crate::util::random;
use crate::{App, apps, compose, jobs, previews, runs};

pub const BODY_LIMIT: usize = 25 * 1024 * 1024;
pub const MAX_WAIT: Duration = Duration::from_secs(2 * 60 * 60);

pub type Waiting = Arc<Mutex<HashSet<String>>>;

async fn start(
    app: &App,
    actor: &Actor,
    table: &str,
    id: &str,
    title: Option<&str>,
) -> AppResult<String> {
    match table {
        "application" => apps::start_deploy(app, actor, id, title).await,
        "preview" => previews::start_deploy(app, actor, id, title).await,
        _ => compose::start_deploy(app, actor, id, title).await,
    }
}

/// Deploys now, or once the action that is still running for this service has finished. Returns the
/// page of the job when it has started. Requests that arrive while one waits need no turn of their
/// own, because the waiting deployment fetches the newest code anyway.
pub async fn deploy(
    app: &App,
    actor: Actor,
    table: &'static str,
    id: &str,
    title: Option<&str>,
) -> AppResult<Option<String>> {
    let failure = match start(app, &actor, table, id, title).await {
        Ok(url) => return Ok(Some(url)),
        Err(e) => e,
    };
    if !swarm::is_busy(app, id) {
        return Err(failure);
    }
    if !app.waiting.lock().unwrap().insert(id.into()) {
        return Ok(None);
    }
    let (app, id, title) = (app.clone(), id.to_string(), title.map(str::to_string));
    tokio::spawn(async move {
        let begun = std::time::Instant::now();
        let failure = loop {
            tokio::time::sleep(Duration::from_secs(1)).await;
            if swarm::is_busy(&app, &id) && begun.elapsed() < MAX_WAIT {
                continue;
            }
            // A push from now on may be too late for this deployment, so it must be able to wait.
            app.waiting.lock().unwrap().remove(&id);
            match start(&app, &actor, table, &id, title.as_deref()).await {
                Ok(_) => return,
                Err(_) if swarm::is_busy(&app, &id) && begun.elapsed() < MAX_WAIT => {
                    if !app.waiting.lock().unwrap().insert(id.clone()) {
                        return;
                    }
                }
                Err(e) => break e,
            }
        };
        if table == "preview" {
            // Most likely the pull request was closed in the meantime.
            tracing::warn!("a preview could not start: {}", jobs::describe(failure));
            return;
        }
        let area = if table == "application" {
            "applications"
        } else {
            "compose"
        };
        notify::finished(
            &app,
            &actor.org_id,
            Event::BuildError,
            &id,
            "A deployment could not start".into(),
            format!("/{area}/{id}"),
            Some(jobs::describe(failure)),
        )
        .await;
    });
    Ok(None)
}

#[derive(Debug, PartialEq)]
enum Verdict {
    Deploy(Option<String>),
    Skip(String),
}

fn skip(reason: impl Into<String>) -> Verdict {
    Verdict::Skip(reason.into())
}

/// The same order of rules as in micromatch: a later pattern overrides an earlier one, and with
/// only excluding patterns everything else counts.
fn watched(patterns: &[String], files: &[&str]) -> bool {
    let rules: Vec<_> = patterns
        .iter()
        .filter_map(|p| {
            let (exclude, glob) = match p.strip_prefix('!') {
                Some(rest) => (true, rest),
                None => (false, p.as_str()),
            };
            let glob = glob.trim_start_matches("./");
            let glob = GlobBuilder::new(glob).literal_separator(true).build();
            Some((exclude, glob.ok()?.compile_matcher()))
        })
        .collect();
    let start = rules.iter().all(|(exclude, _)| *exclude);
    files.iter().any(|file| {
        rules
            .iter()
            .rfind(|(_, rule)| rule.is_match(file))
            .map_or(start, |(exclude, _)| !exclude)
    })
}

fn image_name(image: &str) -> (String, String) {
    let slash = image.rfind('/').map_or(0, |i| i + 1);
    let (name, tag) = match image[slash..].rfind(':') {
        Some(i) => (&image[..slash + i], &image[slash + i + 1..]),
        None => (image, "latest"),
    };
    let name = ["https://", "docker.io/", "index.docker.io/", "library/"]
        .iter()
        .fold(name, |n, prefix| n.strip_prefix(prefix).unwrap_or(n));
    (name.to_lowercase(), tag.into())
}

/// The image a registry reports, or `None` when the request does not name one. The tag is missing
/// for the per-platform parts of an image, which GitHub reports one by one.
fn pushed_image(event: &str, body: &Value) -> Option<(String, Option<String>)> {
    if matches!(event, "registry_package" | "package") {
        let version = &body[event]["package_version"];
        let url = version["package_url"].as_str()?;
        let tag = version["container_metadata"]["tag"]["name"]
            .as_str()
            .map(str::trim)
            .filter(|t| !t.is_empty() && !t.starts_with("sha256:"));
        let bare = url.trim_end_matches(':');
        let (name, from_url) = image_name(bare);
        let has_tag = bare.len() == url.len() && bare.rsplit('/').next()?.contains(':');
        return Some((
            name,
            tag.map(str::to_string).or(has_tag.then_some(from_url)),
        ));
    }
    let name = body["repository"]["repo_name"].as_str()?;
    let tag = body["push_data"]["tag"].as_str()?;
    Some((image_name(name).0, Some(tag.into())))
}

/// The files changed by a push, or `None` when the sender does not list them.
fn changed_files(body: &Value) -> Option<Vec<&str>> {
    let commits = body["commits"].as_array()?;
    Some(
        commits
            .iter()
            .flat_map(|c| ["added", "modified", "removed"].map(|k| &c[k]))
            .filter_map(Value::as_array)
            .flatten()
            .filter_map(Value::as_str)
            .collect(),
    )
}

fn judge(s: &Service, headers: &HeaderMap, body: &Value) -> Verdict {
    let text = |name: &str| headers.get(name).and_then(|v| v.to_str().ok());
    let github = text("x-gitea-event").or(text("x-github-event"));
    let event = github.unwrap_or("");
    let branch_column = match s.text("sourceType") {
        "docker" => {
            let (name, tag) = image_name(s.text("dockerImage"));
            return match pushed_image(event, body) {
                None => Verdict::Deploy(None),
                Some((pushed, _)) if pushed != name => skip(format!(
                    "The image {pushed} is not the image of this service."
                )),
                Some((_, None)) => skip("This image has no tag."),
                Some((_, Some(pushed))) if pushed != tag => {
                    skip(format!("The tag {pushed} is not the tag of this service."))
                }
                Some((name, Some(tag))) => Verdict::Deploy(Some(format!("New image {name}:{tag}"))),
            };
        }
        "raw" => return Verdict::Deploy(None),
        source => crate::git::kind(source).map_or("customGitBranch", |k| k.branch),
    };
    let bitbucket = text("x-event-key");
    let is_push = match (
        github,
        text("x-gitlab-event"),
        bitbucket,
        text("x-softserve-event"),
    ) {
        (Some(e), ..) | (_, _, _, Some(e)) => e == "push",
        (_, Some(e), ..) => e == "Push Hook",
        (_, _, Some(e), _) => e == "repo:push",
        _ => true,
    };
    if !is_push {
        return skip("Only pushes start a deployment.");
    }
    let wanted = s.text(branch_column);
    if bitbucket.is_some() {
        let changes = body["push"]["changes"].as_array();
        let pushed = changes.is_some_and(|c| {
            c.iter()
                .any(|c| c["new"]["type"] != "tag" && c["new"]["name"] == wanted)
        });
        // Bitbucket does not say which files changed, so watch paths cannot hold it back.
        return if pushed {
            Verdict::Deploy(None)
        } else {
            skip(format!("The push was not to the branch {wanted}."))
        };
    }
    match body["ref"].as_str() {
        Some(r) => {
            if r.strip_prefix("refs/heads/").unwrap_or(r) != wanted {
                return skip(format!("The push was not to the branch {wanted}."));
            }
        }
        // Something like curl from a build script. The address itself is the secret.
        None if github.is_none() && text("x-gitlab-event").is_none() => {
            return Verdict::Deploy(None);
        }
        None => return skip("The push names no branch."),
    }
    let after = body["after"].as_str().unwrap_or("");
    if !after.is_empty() && after.bytes().all(|b| b == b'0') {
        return skip("The branch was deleted.");
    }
    let patterns: Vec<String> =
        serde_json::from_value(s.row["watchPaths"].clone()).unwrap_or_default();
    if let Some(files) = changed_files(body)
        && !patterns.is_empty()
        && !watched(&patterns, &files)
    {
        return skip("None of the watched paths changed.");
    }
    Verdict::Deploy(None)
}

fn answer(status: StatusCode, message: &str) -> Response {
    (status, Json(json!({"message": message}))).into_response()
}

fn parse(headers: &HeaderMap, body: &[u8]) -> Option<Value> {
    let form = headers
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|t| t.starts_with("application/x-www-form-urlencoded"));
    if form {
        // GitHub sends its JSON inside a form unless told otherwise.
        let form: HashMap<String, String> = serde_urlencoded::from_bytes(body).ok()?;
        return match form.get("payload") {
            Some(text) => serde_json::from_str(text).ok(),
            None => Some(Value::Null),
        };
    }
    if body.iter().all(u8::is_ascii_whitespace) {
        return Some(Value::Null);
    }
    serde_json::from_slice(body).ok()
}

async fn receive(
    app: App,
    table: &'static str,
    token: String,
    headers: HeaderMap,
    body: Bytes,
) -> AppResult<Response> {
    if headers.get("x-github-event").is_some_and(|e| e == "ping") {
        return Ok(answer(StatusCode::OK, "The webhook works."));
    }
    let row = sqlx::query(AssertSqlSafe(format!(
        r#"select d."{table}Id", coalesce(d."autoDeploy", false), p."organizationId" from "{table}" d
           join environment e on e."environmentId" = d."environmentId"
           join project p on p."projectId" = e."projectId" where d."refreshToken" = $1"#
    )))
    .bind(&token)
    .fetch_optional(&app.pool)
    .await?;
    let Some(row) = row else {
        return Ok(answer(StatusCode::NOT_FOUND, "This address is not in use."));
    };
    let (id, on): (String, bool) = (row.get(0), row.get(1));
    if !on {
        return Ok(answer(
            StatusCode::BAD_REQUEST,
            "Automatic deployment is off for this service.",
        ));
    }
    let Some(body) = parse(&headers, &body) else {
        return Ok(answer(
            StatusCode::BAD_REQUEST,
            "The body is not valid JSON.",
        ));
    };
    let actor = system(row.get(2));
    let service = swarm::load(&app, &actor, table, &id).await?;
    let title = match judge(&service, &headers, &body) {
        Verdict::Skip(reason) => {
            return Ok(answer(StatusCode::OK, &format!("Not deployed. {reason}")));
        }
        Verdict::Deploy(title) => title,
    };
    Ok(
        match deploy(&app, actor, table, &id, title.as_deref()).await? {
            Some(_) => answer(StatusCode::OK, "The deployment has started."),
            None => answer(
                StatusCode::OK,
                "The deployment starts when the running one has finished.",
            ),
        },
    )
}

/// GitHub signs what it sends with the secret of the app.
fn signed(secret: &str, headers: &HeaderMap, body: &[u8]) -> bool {
    let signature = headers
        .get("x-hub-signature-256")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("sha256="))
        .and_then(|v| hex::decode(v).ok());
    let mut mac =
        Hmac::<Sha256>::new_from_slice(secret.as_bytes()).expect("HMAC takes keys of any length");
    mac.update(body);
    !secret.is_empty() && signature.is_some_and(|s| mac.verify_slice(&s).is_ok())
}

const SKIP_WORDS: [&str; 5] = [
    "[skip ci]",
    "[ci skip]",
    "[no ci]",
    "[skip actions]",
    "[actions skip]",
];

/// Everything that happens to repositories of a connected GitHub app arrives here.
pub async fn github_app(State(app): State<App>, headers: HeaderMap, body: Bytes) -> Response {
    // GitHub stops listening after ten seconds, which must not stop the work.
    let work = tokio::spawn(async move { github_event(app, headers, body).await });
    respond(
        work.await
            .unwrap_or_else(|e| Err(anyhow::anyhow!(e).into())),
    )
}

async fn github_event(app: App, headers: HeaderMap, body: Bytes) -> AppResult<Response> {
    let refuse = |status, text| Ok(answer(status, text));
    let Some(event) = parse(&headers, &body).filter(Value::is_object) else {
        return refuse(StatusCode::BAD_REQUEST, "The body is not valid JSON.");
    };
    let installation = &event["installation"]["id"];
    let apps = sqlx::query(
        r#"select a."githubId", coalesce(a."githubWebhookSecret", ''), g."organizationId"
           from github a join git_provider g on g."gitProviderId" = a."gitProviderId"
           where a."githubInstallationId" = $1"#,
    )
    .bind(installation.to_string())
    .fetch_all(&app.pool)
    .await?;
    // The test message at creation comes before the installation, so it has nothing to check.
    let ping = headers.get("x-github-event").is_some_and(|e| e == "ping");
    if ping {
        return refuse(StatusCode::OK, "The webhook works.");
    }
    let Some(account) = apps.iter().find(|a| signed(a.get(1), &headers, &body)) else {
        return refuse(
            StatusCode::UNAUTHORIZED,
            "The signature does not belong to a connected GitHub app.",
        );
    };
    if headers
        .get("x-github-event")
        .is_some_and(|e| e == "pull_request")
    {
        let id: String = account.get(0);
        let text = previews::event(&app, &system(account.get(2)), &id, &event).await?;
        return refuse(StatusCode::OK, &text);
    }
    if headers.get("x-github-event").is_none_or(|e| e != "push") {
        return refuse(StatusCode::OK, "Nothing to do for this event.");
    }
    let message = event["head_commit"]["message"].as_str().unwrap_or("");
    if SKIP_WORDS.iter().any(|w| message.contains(w)) {
        return refuse(
            StatusCode::OK,
            "Skipped, because the commit message asks for it.",
        );
    }
    let repository = &event["repository"];
    let owner = repository["owner"]["login"]
        .as_str()
        .or(repository["owner"]["name"].as_str());
    let tag = event["ref"]
        .as_str()
        .and_then(|r| r.strip_prefix("refs/tags/"));
    let deleted = event["deleted"] == true;
    let title = match tag {
        Some(tag) => format!("Tag {tag}"),
        None => message.lines().next().unwrap_or("").to_string(),
    };
    let title = Some(title.as_str()).filter(|t| !t.is_empty());
    let (mut started, mut problems) = (0, Vec::new());
    for table in ["application", "compose"] {
        let ids: Vec<String> = sqlx::query_scalar(AssertSqlSafe(format!(
            r#"select "{table}Id" from "{table}" where "sourceType" = 'github' and "autoDeploy" and "githubId" = $1
                 and owner = $2 and repository = $3 and coalesce("triggerType"::text, 'push') = $4"#
        )))
        .bind(account.get::<String, _>(0))
        .bind(owner)
        .bind(repository["name"].as_str())
        .bind(if tag.is_some() { "tag" } else { "push" })
        .fetch_all(&app.pool)
        .await?;
        for id in ids {
            let actor = system(account.get(2));
            let one = async {
                let service = swarm::load(&app, &actor, table, &id).await?;
                let wanted = match tag {
                    Some(_) => !deleted,
                    None => matches!(judge(&service, &headers, &event), Verdict::Deploy(_)),
                };
                if wanted {
                    deploy(&app, actor.clone(), table, &id, title).await?;
                }
                AppResult::Ok(wanted)
            };
            match one.await {
                Ok(wanted) => started += usize::from(wanted),
                Err(e) => problems.push(jobs::describe(e)),
            }
        }
    }
    if !problems.is_empty() {
        tracing::warn!(
            "a push did not start every deployment: {}",
            problems.join(" ")
        );
        return Ok(answer(StatusCode::BAD_GATEWAY, &problems.join(" ")));
    }
    Ok(answer(
        StatusCode::OK,
        &format!("Services that deploy because of this: {started}."),
    ))
}

fn system(organization: String) -> Actor {
    Actor {
        user: crate::auth::User {
            email: "Webhook".into(),
            ..runs::timetable(organization).user
        },
        limits: None,
    }
}

fn respond(result: AppResult<Response>) -> Response {
    result.unwrap_or_else(|e| {
        let status = e.status();
        answer(status, &jobs::describe(e))
    })
}

pub async fn application(
    State(app): State<App>,
    Path(token): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    respond(receive(app, "application", token, headers, body).await)
}

pub async fn compose_service(
    State(app): State<App>,
    Path(token): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    respond(receive(app, "compose", token, headers, body).await)
}

/// The address people used to open this page, so the webhook address works from the same places.
pub fn origin(headers: &HeaderMap) -> String {
    let text = |name: &str| headers.get(name).and_then(|v| v.to_str().ok());
    let https = text("x-forwarded-proto") == Some("https");
    format!(
        "{}://{}",
        if https { "https" } else { "http" },
        text("host").unwrap_or("localhost")
    )
}

pub fn section(s: &Service, table: &str, headers: &HeaderMap) -> Html {
    let (area, path) = match table {
        "application" => ("applications", ""),
        _ => ("compose", "compose/"),
    };
    let base = format!("/{area}/{}/auto", s.id);
    let token = s.text("refreshToken");
    let source = s.text("sourceType");
    let watched: Vec<String> =
        serde_json::from_value(s.row["watchPaths"].clone()).unwrap_or_default();
    html! {
        h2 { "Automatic deployment" }
        form method="post" action=(base) {
            (check("on", s.flag("autoDeploy"), "Deploy by itself"))
            @if !matches!(source, "docker" | "raw") {
                (code("watch", &watched.join("\n"), "Only when these files change, one pattern per line, such as src/** (empty for all files)"))
            }
            button { "Save" }
        }
        @if !token.is_empty() {
            p { @match source {
                "docker" => "Add this address as a webhook in the registry, or call it with a POST request after a build:",
                "raw" => "Call this address with a POST request:",
                "github" => "The connected GitHub app already reports every push. This address is only for calls from elsewhere, such as a build:",
                _ => "Add this address as a push webhook in the repository's settings:",
            } }
            p { code { (origin(headers)) "/api/deploy/" (path) (token) } }
            p.muted { "Anyone who knows this address can start a deployment." }
        }
        (crate::ui::action(&format!("{base}/new-address"), "Create a new address", Some("Create a new address? The current one stops working."), &[]))
    }
}

#[derive(Deserialize)]
pub struct AutoInput {
    on: Option<String>,
    watch: Option<String>,
}

pub fn clean_patterns(patterns: Vec<String>) -> AppResult<Vec<String>> {
    let patterns: Vec<String> = patterns
        .iter()
        .map(|p| p.trim().to_string())
        .filter(|p| !p.is_empty())
        .collect();
    if let Some(wrong) = patterns
        .iter()
        .find(|p| GlobBuilder::new(p.trim_start_matches('!')).build().is_err())
    {
        return bad(format!("{wrong} is not a valid pattern."));
    }
    Ok(patterns)
}

async fn save(
    app: &App,
    actor: &Actor,
    table: &'static str,
    id: &str,
    i: AutoInput,
) -> AppResult<()> {
    swarm::load(app, actor, table, id).await?;
    let watch = i
        .watch
        .map(|w| clean_patterns(w.lines().map(str::to_string).collect()))
        .transpose()?;
    sqlx::query(AssertSqlSafe(format!(
        r#"update "{table}" set "autoDeploy" = $1, "watchPaths" = coalesce($2, "watchPaths") where "{table}Id" = $3"#
    )))
    .bind(i.on.is_some())
    .bind(watch)
    .bind(id)
    .execute(&app.pool)
    .await?;
    Ok(())
}

pub async fn renew(app: &App, actor: &Actor, table: &'static str, id: &str) -> AppResult<()> {
    swarm::load(app, actor, table, id).await?;
    sqlx::query(AssertSqlSafe(format!(
        r#"update "{table}" set "refreshToken" = $1 where "{table}Id" = $2"#
    )))
    .bind(random(32))
    .bind(id)
    .execute(&app.pool)
    .await?;
    Ok(())
}

pub async fn save_application(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(i): Form<AutoInput>,
) -> AppResult<Redirect> {
    save(&app, &actor, "application", &id, i).await?;
    Ok(Redirect::to(&format!("/applications/{id}")))
}

pub async fn renew_application(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
) -> AppResult<Redirect> {
    renew(&app, &actor, "application", &id).await?;
    Ok(Redirect::to(&format!("/applications/{id}")))
}

pub async fn save_compose(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(i): Form<AutoInput>,
) -> AppResult<Redirect> {
    save(&app, &actor, "compose", &id, i).await?;
    Ok(Redirect::to(&format!("/compose/{id}")))
}

pub async fn renew_compose(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
) -> AppResult<Redirect> {
    renew(&app, &actor, "compose", &id).await?;
    Ok(Redirect::to(&format!("/compose/{id}")))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::swarm::tests::service;

    fn headers(list: &[(&'static str, &str)]) -> HeaderMap {
        list.iter()
            .map(|(k, v)| {
                (
                    header::HeaderName::from_static(k),
                    v.parse().expect("a valid header"),
                )
            })
            .collect()
    }

    fn deploys(s: &Service, h: &[(&'static str, &str)], body: Value) -> bool {
        matches!(judge(s, &headers(h), &body), Verdict::Deploy(_))
    }

    #[test]
    fn only_the_chosen_branch_deploys() {
        let s = service(json!({"sourceType": "git", "customGitBranch": "feature/a"}));
        let push = |r: &str| json!({"ref": r, "after": "ab12", "commits": []});
        for sender in [
            ("x-github-event", "push"),
            ("x-gitea-event", "push"),
            ("x-gitlab-event", "Push Hook"),
            ("x-softserve-event", "push"),
        ] {
            assert!(
                deploys(&s, &[sender], push("refs/heads/feature/a")),
                "{sender:?}"
            );
            assert!(!deploys(&s, &[sender], push("refs/heads/a")), "{sender:?}");
            assert!(
                !deploys(&s, &[sender], push("refs/tags/feature/a")),
                "{sender:?}"
            );
        }
        assert!(!deploys(
            &s,
            &[("x-github-event", "create")],
            push("feature/a")
        ));
        assert!(!deploys(&s, &[("x-github-event", "issues")], json!({})));
        let gone = json!({"ref": "refs/heads/feature/a", "after": "0".repeat(40)});
        assert!(!deploys(&s, &[("x-github-event", "push")], gone));
        assert!(deploys(&s, &[], Value::Null));

        let bitbucket = [("x-event-key", "repo:push")];
        let change =
            |name: &str| json!({"push": {"changes": [{"new": {"type": "branch", "name": name}}]}});
        assert!(deploys(&s, &bitbucket, change("feature/a")));
        assert!(!deploys(&s, &bitbucket, change("main")));
        assert!(!deploys(
            &s,
            &bitbucket,
            json!({"push": {"changes": [{"new": null}]}})
        ));
    }

    #[test]
    fn watched_paths_follow_micromatch() {
        let yes = |patterns: &[&str], files: &[&str]| {
            watched(
                &patterns.iter().map(|p| p.to_string()).collect::<Vec<_>>(),
                files,
            )
        };
        assert!(yes(&["src/**"], &["README.md", "src/a/b.rs"]));
        assert!(!yes(&["src/*"], &["src/a/b.rs"]));
        assert!(yes(&["*.{js,ts}"], &["index.ts"]));
        assert!(!yes(&["src/**"], &[]));
        assert!(!yes(&["!docs/**"], &["docs/a.md"]));
        assert!(yes(&["!docs/**"], &["docs/a.md", "src/a"]));
        assert!(!yes(&["src/**", "!**/*.md"], &["src/a.md"]));
        assert!(yes(&["!**/*.md", "src/keep.md"], &["src/keep.md"]));
    }

    #[test]
    fn images_are_compared_by_name_and_tag() {
        let s = service(json!({"sourceType": "docker", "dockerImage": "nginx:1.27"}));
        let hub = |name: &str, tag: &str| json!({"push_data": {"tag": tag}, "repository": {"repo_name": name}});
        assert!(deploys(&s, &[], hub("library/nginx", "1.27")));
        assert!(!deploys(&s, &[], hub("library/nginx", "latest")));
        assert!(!deploys(&s, &[], hub("acme/nginx", "1.27")));
        assert!(deploys(&s, &[], Value::Null));

        let s = service(json!({"sourceType": "docker", "dockerImage": "ghcr.io/Acme/app"}));
        let github = [("x-github-event", "registry_package")];
        let package =
            |url: &str| json!({"registry_package": {"package_version": {"package_url": url}}});
        assert!(deploys(&s, &github, package("ghcr.io/acme/app:latest")));
        assert!(!deploys(&s, &github, package("ghcr.io/acme/app:")));
        assert!(!deploys(&s, &github, package("ghcr.io/acme/app:dev")));
        assert_eq!(
            image_name("host:5000/a/b"),
            ("host:5000/a/b".into(), "latest".into())
        );
        assert_eq!(
            image_name("host:5000/a/b:2024"),
            ("host:5000/a/b".into(), "2024".into())
        );
    }

    #[test]
    fn forms_with_a_payload_are_read() {
        let form = headers(&[("content-type", "application/x-www-form-urlencoded")]);
        assert_eq!(
            parse(&form, b"payload=%7B%22ref%22%3A%22x%22%7D").unwrap()["ref"],
            "x"
        );
        assert_eq!(parse(&form, b""), Some(Value::Null));
        assert_eq!(parse(&HeaderMap::new(), b"{"), None);
    }
}
