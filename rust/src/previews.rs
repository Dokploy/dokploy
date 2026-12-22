//! A temporary copy of an application for every pull request on GitHub.

use std::sync::Arc;
use std::time::Duration;

use axum::Form;
use axum::extract::{Path, State};
use axum::response::Redirect;
use maud::{Html, html};
use serde::Deserialize;
use serde_json::Value;
use sqlx::Row;

use crate::access::Actor;
use crate::apps::{check, code};
use crate::error::{AppError, AppResult, bad};
use crate::git::PullRequests;
use crate::jobs::Job;
use crate::swarm::{self, Service};
use crate::util::{is_host, now_iso, random};
use crate::{App, apps, crypto, domains, jobs, servers, traefik, ui, webhook};

const DEFAULT_WILDCARD: &str = "*.sslip.io";
const DEFAULT_LIMIT: i64 = 3;
/// A part of a domain name cannot be longer, and neither can the name of a Swarm service.
const LABEL: usize = 63;
const BLOCKED: &str = "### Preview deployment blocked";

pub struct Preview {
    pub id: String,
    pub app_name: String,
    pub domain: Value,
    application: String,
    number: String,
    comment: String,
}

impl Preview {
    fn read(r: &sqlx::postgres::PgRow) -> Self {
        let row: Value = r.get(0);
        let text = |key: &str| row[key].as_str().unwrap_or("").to_string();
        Self {
            id: text("previewDeploymentId"),
            app_name: text("appName"),
            application: text("applicationId"),
            number: text("pullRequestNumber"),
            comment: text("pullRequestCommentId"),
            domain: r.get::<Option<Value>, _>(1).unwrap_or_default(),
        }
    }

    async fn find(app: &App, id: &str) -> AppResult<Self> {
        let row = sqlx::query(
            r#"select to_jsonb(p), to_jsonb(d) from preview_deployments p
               left join domain d on d."domainId" = p."domainId" where p."previewDeploymentId" = $1"#,
        )
        .bind(id)
        .fetch_one(&app.pool)
        .await?;
        Ok(Self::read(&row))
    }

    fn host(&self) -> &str {
        self.domain["host"].as_str().unwrap_or("")
    }

    fn url(&self) -> String {
        address(&self.domain)
    }
}

fn address(domain: &Value) -> String {
    let scheme = if domain["https"] == true {
        "https"
    } else {
        "http"
    };
    let path = domain["path"].as_str().unwrap_or("/");
    format!("{scheme}://{}{path}", domain["host"].as_str().unwrap_or(""))
}

pub async fn of_application(
    db: impl sqlx::PgExecutor<'_>,
    application: &str,
) -> AppResult<Vec<Preview>> {
    let rows = sqlx::query(
        r#"select to_jsonb(p), to_jsonb(d) from preview_deployments p
           left join domain d on d."domainId" = p."domainId" where p."applicationId" = $1"#,
    )
    .bind(application)
    .fetch_all(db)
    .await?;
    Ok(rows.iter().map(Preview::read).collect())
}

/// Returns the name of the service and its domain. Both contain the name of the application as far
/// as there is room.
fn names(app_name: &str, wildcard: &str, ip: &str) -> Result<(String, String), String> {
    let Some(rest) = wildcard.strip_prefix("*.") else {
        return Err("The domain for previews must start with *.".into());
    };
    let ip = match (rest, ip) {
        ("sslip.io", "") => {
            return Err(
                "The public IP address of the server is not known. Enter it on the Web server page of this Dokploy, or use a wildcard domain of your own.".into(),
            );
        }
        ("sslip.io", ip) => format!("-{}", ip.replace(['.', ':'], "-")),
        _ => String::new(),
    };
    let ending = format!("-{}", random(6).to_lowercase());
    let room = LABEL.saturating_sub("preview-".len() + ending.len() + ip.len());
    let name: String = app_name.chars().take(room).collect();
    let name = format!("preview-{}{ending}", name.trim_end_matches('-'));
    let host = format!("{name}{ip}.{rest}").to_lowercase();
    Ok((name, host))
}

fn wildcard(s: &Service) -> &str {
    Some(s.text("previewWildcard"))
        .filter(|w| !w.is_empty())
        .unwrap_or(DEFAULT_WILDCARD)
}

fn labels(s: &Service) -> Vec<&str> {
    s.row["previewLabels"]
        .as_array()
        .map(|l| l.iter().filter_map(Value::as_str).collect())
        .unwrap_or_default()
}

/// The application as it runs for one pull request.
fn variant(mut s: Service, p: &Preview) -> AppResult<Service> {
    let extra = format!("DOKPLOY_DEPLOY_URL={}", p.host());
    let with = |column: &str| -> AppResult<String> {
        let own = swarm::decrypt(s.row[column].as_str())?;
        Ok(format!("{}\n{extra}", own.trim_end())
            .trim_start()
            .to_string())
    };
    let (env, args, secrets) = (
        with("previewEnv")?,
        with("previewBuildArgs")?,
        with("previewBuildSecrets")?,
    );
    s.env = env;
    s.row["buildArgs"] = crypto::encrypt(&args).into();
    s.row["buildSecrets"] = crypto::encrypt(&secrets).into();
    s.row["appName"] = p.app_name.as_str().into();
    // The branch itself may be in a fork; this one always belongs to the repository.
    s.row["branch"] = format!("refs/pull/{}/head", p.number).into();
    s.row["rollbackActive"] = false.into();
    // Code that nobody has reviewed yet must not reach the data or take the ports of the
    // application.
    if let Some(endpoint) = s.row["endpointSpecSwarm"].as_object_mut() {
        endpoint.remove("Ports");
    }
    s.ports.clear();
    s.mounts.retain(|m| m["type"] == "file");
    Ok(s)
}

pub async fn start_deploy(
    app: &App,
    actor: &Actor,
    id: &str,
    title: Option<&str>,
) -> AppResult<String> {
    let preview = Preview::find(app, id).await?;
    let s = swarm::load(app, actor, "application", &preview.application).await?;
    if s.text("sourceType") != "github" {
        return bad("Previews need a repository at GitHub as the source.");
    }
    let s = variant(s, &preview)?;
    let title = title.unwrap_or("Preview deployment");
    apps::start_preview(app, actor, s, preview, title).await
}

/// Publishes the preview's address and says on the pull request that it is being built.
pub async fn begin(app: &App, actor: &Actor, s: &Service, p: &Preview, job: &Job) -> AppResult<()> {
    domains::publish_preview(app, actor, s, p).await?;
    comment(app, s, p, "🔄 Building", job).await;
    Ok(())
}

pub async fn finish(app: &App, s: &Service, p: &Preview, good: bool, job: &Job) {
    let state = if good { "✅ Done" } else { "❌ Failed" };
    comment(app, s, p, state, job).await;
}

/// Keeps one comment on the pull request up to date. A comment is only a convenience, so a problem
/// with it does not stop the deployment.
async fn comment(app: &App, s: &Service, p: &Preview, state: &str, job: &Job) {
    let text = format!(
        "### Dokploy Preview Deployment\n\n| Name | Status | Preview | Updated (UTC) |\n| --- | --- | --- | --- |\n| {} | {state} | [Preview URL]({}) | {} |\n",
        s.name().replace('|', "\\|"),
        p.url(),
        now_iso().replace('T', " ").split('.').next().unwrap_or(""),
    );
    let result = async {
        let current: String = sqlx::query_scalar(
            r#"select "pullRequestCommentId" from preview_deployments where "previewDeploymentId" = $1"#,
        )
        .bind(&p.id)
        .fetch_one(&app.pool)
        .await?;
        let github = PullRequests::of(app, s).await?;
        let id = github.comment(&p.number, &current, &text).await?;
        if id != p.comment {
            sqlx::query(
                r#"update preview_deployments set "pullRequestCommentId" = $1 where "previewDeploymentId" = $2"#,
            )
            .bind(&id)
            .bind(&p.id)
            .execute(&app.pool)
            .await?;
        }
        AppResult::Ok(())
    };
    if let Err(e) = result.await {
        job.line(&format!(
            "The comment on the pull request could not be written: {}",
            jobs::describe(e)
        ));
    }
}

async fn start_delete(app: &App, actor: &Actor, p: &Preview) -> AppResult<String> {
    let s = swarm::load(app, actor, "application", &p.application).await?;
    let lock = swarm::lock(app, &p.id)?;
    let removal = apps::Removal::new(app, actor, &s, &p.app_name, "").await?;
    let (pool, id) = (app.pool.clone(), p.id.clone());
    let title = format!("Delete a preview of {}", s.name());
    jobs::spawn(app, actor, title, |job: Arc<Job>| async move {
        let _lock = lock;
        removal.run(&job).await?;
        sqlx::query(r#"delete from preview_deployments where "previewDeploymentId" = $1"#)
            .bind(&id)
            .execute(&pool)
            .await?;
        job.line("Deleted.");
        Ok(())
    })
    .await
}

/// Deletes previews, each as soon as nothing else is running for it.
fn close(app: &App, actor: &Actor, previews: Vec<Preview>) {
    for p in previews {
        let (app, actor) = (app.clone(), actor.clone());
        tokio::spawn(async move {
            let begun = std::time::Instant::now();
            loop {
                match start_delete(&app, &actor, &p).await {
                    Ok(_) => return,
                    Err(_)
                        if swarm::is_busy(&app, &p.id) && begun.elapsed() < webhook::MAX_WAIT =>
                    {
                        tokio::time::sleep(Duration::from_secs(1)).await;
                    }
                    Err(e) => {
                        tracing::warn!("a preview was not deleted: {}", jobs::describe(e));
                        return;
                    }
                }
            }
        });
    }
}

/// Finds the preview of a pull request or creates it. `None` means that no more are allowed.
async fn create(app: &App, s: &Service, request: &Value) -> AppResult<Option<(String, bool)>> {
    let text = |v: &Value| match v {
        Value::String(s) => s.clone(),
        Value::Number(n) => n.to_string(),
        _ => String::new(),
    };
    let ip = servers::address(app, s.row["serverId"].as_str()).await?;
    let mut tx = app.pool.begin().await?;
    // GitHub sends "opened" and "labeled" at the same moment.
    sqlx::query("select pg_advisory_xact_lock(hashtext($1))")
        .bind(format!("previews:{}", s.id))
        .execute(&mut *tx)
        .await?;
    let rows = sqlx::query(
        r#"select "previewDeploymentId", "pullRequestId" from preview_deployments where "applicationId" = $1"#,
    )
    .bind(&s.id)
    .fetch_all(&mut *tx)
    .await?;
    let pull = text(&request["id"]);
    if let Some(r) = rows.iter().find(|r| r.get::<String, _>(1) == pull) {
        return Ok(Some((r.get(0), false)));
    }
    if rows.len() as i64 >= s.number("previewLimit").unwrap_or(DEFAULT_LIMIT) {
        return Ok(None);
    }
    let (name, host) =
        names(s.app_name()?, wildcard(s), &ip.unwrap_or_default()).map_err(AppError::BadRequest)?;
    let (id, domain) = (random(21), random(21));
    sqlx::query(
        r#"insert into preview_deployments ("previewDeploymentId", branch, "pullRequestId", "pullRequestNumber",
             "pullRequestURL", "pullRequestTitle", "pullRequestCommentId", "appName", "applicationId", "createdAt")
           values ($1, $2, $3, $4, $5, $6, '', $7, $8, $9)"#,
    )
    .bind(&id)
    .bind(text(&request["head"]["ref"]))
    .bind(&pull)
    .bind(text(&request["number"]))
    .bind(text(&request["html_url"]))
    .bind(text(&request["title"]))
    .bind(&name)
    .bind(&s.id)
    .bind(now_iso())
    .execute(&mut *tx)
    .await?;
    sqlx::query(
        r#"insert into domain ("domainId", host, https, port, path, "certificateType", "customCertResolver",
             "domainType", "previewDeploymentId", "createdAt")
           select $1, $2, "previewHttps", coalesce("previewPort", 3000), coalesce(nullif("previewPath", ''), '/'),
             "certificateType", "previewCustomCertResolver", 'preview', $3, $4
           from application where "applicationId" = $5"#,
    )
    .bind(&domain)
    .bind(&host)
    .bind(&id)
    .bind(now_iso())
    .bind(&s.id)
    .execute(&mut *tx)
    .await?;
    sqlx::query(
        r#"update preview_deployments set "domainId" = $1 where "previewDeploymentId" = $2"#,
    )
    .bind(&domain)
    .bind(&id)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Some((id, true)))
}

/// Tells the author once why nothing happens.
async fn explain(github: &PullRequests, number: &str, author: &str) -> AppResult<()> {
    let comments = github.comments(number).await?;
    if comments
        .iter()
        .any(|c| c["body"].as_str().is_some_and(|b| b.starts_with(BLOCKED)))
    {
        return Ok(());
    }
    let text = format!(
        "{BLOCKED}\n\n`{author}` has no write access to this repository. A preview runs the code of the pull request on the server, so only people with write access can start one.\n\nA maintainer can give write access, or turn the check off in the preview settings of the application in Dokploy. Do not turn it off for a public repository.\n"
    );
    github.comment(number, "", &text).await?;
    Ok(())
}

/// Handles a pull request event of a GitHub app whose signature was checked.
pub async fn event(app: &App, actor: &Actor, account: &str, event: &Value) -> AppResult<String> {
    let action = event["action"].as_str().unwrap_or("");
    let request = &event["pull_request"];
    if action == "closed" {
        let rows = sqlx::query(
            r#"select to_jsonb(v), to_jsonb(d) from preview_deployments v
               left join domain d on d."domainId" = v."domainId"
               join application a on a."applicationId" = v."applicationId"
               join environment e on e."environmentId" = a."environmentId"
               join project p on p."projectId" = e."projectId"
               where v."pullRequestId" = $1 and p."organizationId" = $2"#,
        )
        .bind(request["id"].to_string())
        .bind(&actor.org_id)
        .fetch_all(&app.pool)
        .await?;
        close(app, actor, rows.iter().map(Preview::read).collect());
        return Ok(format!("Previews that are deleted: {}.", rows.len()));
    }
    if !matches!(action, "opened" | "synchronize" | "reopened" | "labeled") {
        return Ok("Nothing to do for this event.".into());
    }
    let (Some(author), Some(number)) = (
        request["user"]["login"].as_str(),
        request["number"].as_i64(),
    ) else {
        return bad("The event does not name the author and number of the pull request.");
    };
    let number = number.to_string();
    let ids: Vec<String> = sqlx::query_scalar(
        r#"select "applicationId" from application where "sourceType" = 'github' and "isPreviewDeploymentsActive"
             and "githubId" = $1 and owner = $2 and repository = $3 and branch = $4"#,
    )
    .bind(account)
    .bind(event["repository"]["owner"]["login"].as_str())
    .bind(event["repository"]["name"].as_str())
    .bind(request["base"]["ref"].as_str())
    .fetch_all(&app.pool)
    .await?;
    let has: Vec<&str> = request["labels"]
        .as_array()
        .map(|l| l.iter().filter_map(|l| l["name"].as_str()).collect())
        .unwrap_or_default();
    let (mut started, mut blocked, mut full, mut problems) = (0, 0, 0, Vec::new());
    let mut trusted = None;
    for id in ids {
        let one = async {
            let s = swarm::load(app, actor, "application", &id).await?;
            let wanted = labels(&s);
            if !wanted.is_empty() && !wanted.iter().any(|l| has.contains(l)) {
                return Ok(());
            }
            if s.row["previewRequireCollaboratorPermissions"] != false {
                if trusted.is_none() {
                    let github = PullRequests::of(app, &s).await?;
                    let allowed = github.may_write(author).await?;
                    if !allowed && let Err(e) = explain(&github, &number, author).await {
                        tracing::warn!("no comment on a pull request: {}", jobs::describe(e));
                    }
                    trusted = Some(allowed);
                }
                if trusted == Some(false) {
                    blocked += 1;
                    return Ok(());
                }
            }
            match create(app, &s, request).await? {
                None => full += 1,
                // A new label does not change the code.
                Some((_, false)) if action == "labeled" => {}
                Some((preview, _)) => {
                    webhook::deploy(app, actor.clone(), "preview", &preview, None).await?;
                    started += 1;
                }
            }
            AppResult::Ok(())
        };
        if let Err(e) = one.await {
            problems.push(jobs::describe(e));
        }
    }
    if !problems.is_empty() {
        return Err(AppError::Remote(problems.join(" ")));
    }
    let mut answer = format!("Previews that deploy because of this: {started}.");
    if blocked > 0 {
        answer += &format!(" Blocked, because {author} has no write access: {blocked}.");
    }
    if full > 0 {
        answer += &format!(" Skipped, because the limit is reached: {full}.");
    }
    Ok(answer)
}

pub fn link(s: &Service, base: &str) -> Html {
    html! {
        @if s.text("sourceType") == "github" {
            p {
                a href=(format!("{base}/previews")) { "Previews of pull requests" }
                @if s.flag("isPreviewDeploymentsActive") { " are on." } @else { " are off." }
            }
        }
    }
}

pub async fn show(State(app): State<App>, actor: Actor, Path(id): Path<String>) -> AppResult<Html> {
    let s = swarm::load(&app, &actor, "application", &id).await?;
    let base = format!("/applications/{id}/previews");
    let previews = sqlx::query(
        r#"select p."previewDeploymentId", p."pullRequestNumber", p."pullRequestTitle", p."pullRequestURL", p.branch,
             p."previewStatus"::text, left(p."createdAt", 16), to_jsonb(d)
           from preview_deployments p left join domain d on d."domainId" = p."domainId"
           where p."applicationId" = $1 order by p."createdAt" desc"#,
    )
    .bind(&id)
    .fetch_all(&app.pool)
    .await?;
    let runs = sqlx::query(
        r#"select p."pullRequestNumber", d.title, coalesce(d.status::text, ''), d."logPath", left(d."createdAt", 16)
           from deployment d join preview_deployments p on p."previewDeploymentId" = d."previewDeploymentId"
           where p."applicationId" = $1 order by d."createdAt" desc limit 20"#,
    )
    .bind(&id)
    .fetch_all(&app.pool)
    .await?;
    let secret = |column: &str| swarm::decrypt(s.row[column].as_str());
    let (env, args, secrets) = (
        secret("previewEnv")?,
        secret("previewBuildArgs")?,
        secret("previewBuildSecrets")?,
    );
    let certificate = s.text("certificateType");
    let mode = match (s.flag("previewHttps"), certificate) {
        (false, _) => "off",
        (true, "none") => "own",
        (true, other) => other,
    };
    let on = s.flag("isPreviewDeploymentsActive");
    Ok(ui::page(
        &actor,
        &format!("{}: previews", s.name()),
        html! {
            p { a href=(format!("/applications/{id}")) { "Back to the application" } }
            p { "Every pull request to the branch " code { (s.text("branch")) } " gets its own copy of this application and its own address. It is updated with every push and deleted when the pull request is closed." }
            @if s.text("sourceType") != "github" {
                p.error { "Previews need a repository at GitHub as the source." }
            }
            @if previews.is_empty() { p.muted { "No previews at the moment." } } @else {
                (ui::table(&["Pull request", "Status", "Address", "Since (UTC)", ""], html! {
                    @for p in &previews {
                        @let one = format!("{base}/{}", p.get::<String, _>(0));
                        @let link: String = p.get(3);
                        @let title = format!("#{} {}", p.get::<String, _>(1), p.get::<String, _>(2));
                        @let url = address(&p.get::<Option<Value>, _>(7).unwrap_or_default());
                        tr {
                            td {
                                @if link.starts_with("https://") { a href=(link) rel="noreferrer" { (title) } } @else { (title) }
                                br; span.muted { (p.get::<String, _>(4)) }
                            }
                            td { (ui::badge(p.get(5))) }
                            td { a href=(url) rel="noreferrer" { (url) } }
                            td { (p.get::<String, _>(6).replace('T', " ")) }
                            td {
                                (ui::action(&format!("{one}/deploy"), "Deploy again", None, &[])) " "
                                (ui::action(&format!("{one}/delete"), "Delete", Some("Delete this preview? The next push to the pull request creates it again."), &[]))
                            }
                        }
                    }
                }))
            }
            @if !runs.is_empty() {
                h2 { "Deployments" }
                (ui::table(&["Version", "Status", "Started (UTC)", ""], html! {
                    @for r in &runs {
                        @let log: String = r.get(3);
                        tr {
                            td { "#" (r.get::<String, _>(0)) " " (r.get::<String, _>(1)) }
                            td { (ui::badge(r.get(2))) }
                            td { (r.get::<String, _>(4).replace('T', " ")) }
                            td { @if let Some(job) = log.strip_prefix("job:") { a href=(format!("/jobs/{job}")) { "Log" } } }
                        }
                    }
                }))
            }

            h2 { "Settings" }
            form method="post" action=(base) {
                (check("on", on, "Create previews for pull requests"))
                (check("trusted", s.row["previewRequireCollaboratorPermissions"] != false,
                    "Only for authors with write access to the repository. Without this, anyone who can open a pull request runs code on your server."))
                label { "Domain for previews" input name="wildcard" value=(wildcard(&s)) required autocapitalize="off"; }
                p.muted { "The star is replaced by a name for each preview. " code { (DEFAULT_WILDCARD) } " works without any DNS setup. For your own domain, point a wildcard DNS record to the server." }
                label { "Container port" input name="port" type="number" min="1" max="65535" required value=(s.number("previewPort").unwrap_or(3000)); }
                label { "Path" input name="path" value=(Some(s.text("previewPath")).filter(|p| !p.is_empty()).unwrap_or("/")) autocapitalize="off"; }
                label { "HTTPS" select name="https" {
                    option value="off" selected[mode == "off"] { "Off, only HTTP" }
                    option value="letsencrypt" selected[mode == "letsencrypt"] { "Free certificate from Let's Encrypt" }
                    option value="own" selected[mode == "own"] { "My own certificate" }
                    @if mode == "custom" { option value="custom" selected { "Custom resolver: " (s.text("previewCustomCertResolver")) } }
                } }
                label { "Previews at the same time" input name="limit" type="number" min="1" max="100" required value=(s.number("previewLimit").unwrap_or(DEFAULT_LIMIT)); }
                label { "Only for pull requests with one of these labels, one per line (empty for all)"
                    textarea name="labels" spellcheck="false" { "\n" (labels(&s).join("\n")) } }
                (code("env", &env, "Environment variables, one NAME=value per line"))
                (code("build_args", &args, "Build arguments, one NAME=value per line"))
                (code("build_secrets", &secrets, "Build secrets, one NAME=value per line"))
                button { "Save preview settings" }
            }
            p.muted { "Previews do not get the application's own variables, volumes, folders or published ports, so unreviewed code cannot reach its data. The variable DOKPLOY_DEPLOY_URL holds the domain of the preview. New address settings apply to new previews." }
        },
    ))
}

#[derive(Deserialize)]
pub struct SettingsInput {
    on: Option<String>,
    trusted: Option<String>,
    wildcard: String,
    port: u16,
    path: String,
    https: String,
    limit: i32,
    labels: String,
    env: String,
    build_args: String,
    build_secrets: String,
}

pub async fn save(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(i): Form<SettingsInput>,
) -> AppResult<Redirect> {
    let s = swarm::load(&app, &actor, "application", &id).await?;
    let wildcard = i.wildcard.trim().to_lowercase();
    if !wildcard
        .strip_prefix("*.")
        .is_some_and(|d| is_host(d) && d.contains('.'))
    {
        return bad("Enter a domain that starts with a star, such as *.preview.example.com.");
    }
    let path = match i.path.trim().trim_end_matches('/') {
        "" => "/",
        p => p,
    };
    if i.port == 0 || !traefik::is_path(path) {
        return bad("The path must start with a slash, and the port must be from 1 to 65535.");
    }
    if !(1..=100).contains(&i.limit) {
        return bad("Allow from 1 to 100 previews at the same time.");
    }
    let (https, certificate) = match i.https.as_str() {
        "off" => (false, Some("none")),
        "own" => (true, Some("none")),
        "letsencrypt" => (true, Some("letsencrypt")),
        "custom" if s.text("certificateType") == "custom" => (true, None),
        _ => return bad("Choose an HTTPS option."),
    };
    if i.on.is_some() {
        if s.text("sourceType") != "github" {
            return bad("Previews need a repository at GitHub as the source.");
        }
        let ip = servers::address(&app, s.row["serverId"].as_str()).await?;
        names(s.app_name()?, &wildcard, &ip.unwrap_or_default()).map_err(AppError::BadRequest)?;
    }
    for text in [&i.env, &i.build_args, &i.build_secrets] {
        s.resolve(text)?;
    }
    let labels: Vec<&str> = i
        .labels
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .collect();
    sqlx::query(
        r#"update application set "isPreviewDeploymentsActive" = $1, "previewRequireCollaboratorPermissions" = $2,
             "previewWildcard" = $3, "previewPort" = $4, "previewPath" = $5, "previewHttps" = $6,
             "certificateType" = coalesce($7::"certificateType", "certificateType"), "previewLimit" = $8, "previewLabels" = $9,
             "previewEnv" = $10, "previewBuildArgs" = $11, "previewBuildSecrets" = $12
           where "applicationId" = $13"#,
    )
    .bind(i.on.is_some())
    .bind(i.trusted.is_some())
    .bind(&wildcard)
    .bind(i32::from(i.port))
    .bind(path)
    .bind(https)
    .bind(certificate)
    .bind(i.limit)
    .bind(labels)
    .bind(crypto::encrypt(&i.env))
    .bind(crypto::encrypt(&i.build_args))
    .bind(crypto::encrypt(&i.build_secrets))
    .bind(&id)
    .execute(&app.pool)
    .await?;
    Ok(Redirect::to(&format!("/applications/{id}/previews")))
}

async fn owned(app: &App, application: &str, preview: &str) -> AppResult<Preview> {
    let p = Preview::find(app, preview).await?;
    // The access check looks at the application in the address.
    if p.application != application {
        return Err(AppError::NotFound);
    }
    Ok(p)
}

pub async fn deploy(
    State(app): State<App>,
    actor: Actor,
    Path((id, preview)): Path<(String, String)>,
) -> AppResult<Redirect> {
    let p = owned(&app, &id, &preview).await?;
    Ok(Redirect::to(
        &start_deploy(&app, &actor, &p.id, None).await?,
    ))
}

pub async fn delete(
    State(app): State<App>,
    actor: Actor,
    Path((id, preview)): Path<(String, String)>,
) -> AppResult<Redirect> {
    let p = owned(&app, &id, &preview).await?;
    Ok(Redirect::to(&start_delete(&app, &actor, &p).await?))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_fit_into_a_domain() {
        let long = "a-very-long-application-name-that-goes-on-x1y2z3";
        for (wildcard, ip) in [
            ("*.sslip.io", "203.113.200.100"),
            ("*.sslip.io", "2001:db8:1111:2222:3333:4444:5555:6666"),
            ("*.preview.example.com", ""),
        ] {
            let (name, host) = names(long, wildcard, ip).unwrap();
            assert!(name.starts_with("preview-a"), "{name}");
            assert!(host.starts_with(&name), "{host}");
            assert!(host.split('.').all(|l| l.len() <= LABEL), "{host}");
            assert!(traefik::ascii_host(&host).is_some(), "{host}");
        }
        let (name, host) = names("shop-abc123", "*.sslip.io", "10.0.0.5").unwrap();
        assert_eq!(host, format!("{name}-10-0-0-5.sslip.io"));
        assert!(names("shop", "*.sslip.io", "").is_err());
        assert!(names("shop", "preview.example.com", "").is_err());
    }
}
