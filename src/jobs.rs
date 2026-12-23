use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use axum::Json;
use axum::extract::{Path, Query, State};
use axum::response::Redirect;
use maud::{Html, html};
use serde::Deserialize;
use sqlx::{AssertSqlSafe, Row};
use tokio::sync::Notify;

use crate::access::Actor;
use crate::error::{AppError, AppResult, bad};
use crate::exec::Target;
use crate::util::random;
use crate::{App, ai, ui};

const MAX_OUTPUT: usize = 2 * 1024 * 1024;

pub struct Job {
    pub id: String,
    organization_id: String,
    title: String,
    state: Mutex<JobState>,
    stop: Notify,
}

struct JobState {
    output: String,
    status: &'static str,
}

pub type Jobs = Arc<Mutex<HashMap<String, Arc<Job>>>>;

/// Records the success of a job that ends with a restart of OpenDeploy, which would otherwise show it as
/// interrupted.
pub async fn finish_early(app: &App, job: &Job) -> AppResult<()> {
    let output = job.state.lock().unwrap().output.replace('\0', "");
    sqlx::query(
        "update opendeploy.job set status = 'done', output = $2, finished_at = now() where id = $1",
    )
    .bind(&job.id)
    .bind(output)
    .execute(&app.pool)
    .await?;
    Ok(())
}

impl Job {
    pub fn write(&self, text: &str) {
        let mut state = self.state.lock().unwrap();
        if state.output.len() >= MAX_OUTPUT {
            return;
        }
        state.output.push_str(text);
        if state.output.len() >= MAX_OUTPUT {
            state.output.push_str("\n[output truncated]\n");
        }
    }

    /// The end of the output so far, for a message about a failure.
    pub fn tail(&self) -> String {
        let state = self.state.lock().unwrap();
        let lines: Vec<&str> = state.output.trim_end().lines().collect();
        lines[lines.len().saturating_sub(30)..].join("\n")
    }

    pub fn line(&self, text: &str) {
        self.write(&format!("{text}\n"));
    }

    /// Returns when someone asks to stop the job. Every request ends one step only, so that a job
    /// can still tidy up after itself.
    pub async fn stopped(&self) {
        self.stop.notified().await;
    }

    pub async fn pause(&self, time: Duration) -> AppResult<()> {
        tokio::select! {
            () = tokio::time::sleep(time) => Ok(()),
            () = self.stopped() => Err(stopped()),
        }
    }
}

pub fn stopped() -> AppError {
    AppError::BadRequest("It was stopped.".into())
}

/// Jobs that build on a server, in the order they came.
pub type Queues = Arc<Mutex<HashMap<String, Vec<String>>>>;

/// The right to build on a server. Dropping it lets the next job in.
pub struct Turn {
    queues: Queues,
    server: String,
    job: String,
}

impl Drop for Turn {
    fn drop(&mut self) {
        let mut queues = self.queues.lock().unwrap();
        if let Some(queue) = queues.get_mut(&self.server) {
            queue.retain(|j| *j != self.job);
        }
    }
}

pub async fn builds_at_once(app: &App, server: &str) -> AppResult<i32> {
    let limit: Option<i32> = if server == "local" {
        sqlx::query_scalar(r#"select "buildsConcurrency" from "webServerSettings" limit 1"#)
            .fetch_optional(&app.pool)
            .await?
    } else {
        sqlx::query_scalar(r#"select "buildsConcurrency" from server where "serverId" = $1"#)
            .bind(server)
            .fetch_optional(&app.pool)
            .await?
    };
    Ok(limit.unwrap_or(1).max(1))
}

/// Waits until the server has room for another build.
pub async fn turn(app: &App, server: &str, job: &Job) -> AppResult<Turn> {
    let turn = Turn {
        queues: app.builds.clone(),
        server: server.into(),
        job: job.id.clone(),
    };
    let place = || {
        let queues = app.builds.lock().unwrap();
        let queue = queues.get(server);
        queue.and_then(|q| q.iter().position(|j| *j == job.id))
    };
    app.builds
        .lock()
        .unwrap()
        .entry(server.into())
        .or_default()
        .push(job.id.clone());
    let mut told = false;
    while place().unwrap_or(0) >= builds_at_once(app, server).await? as usize {
        if !told {
            job.line("Waiting for another build on this server to finish.");
            told = true;
        }
        job.pause(Duration::from_secs(1)).await?;
    }
    Ok(turn)
}

/// Starts background work and returns the page that follows its log.
pub async fn spawn<F, Fut>(app: &App, actor: &Actor, title: String, work: F) -> AppResult<String>
where
    F: FnOnce(Arc<Job>) -> Fut,
    Fut: Future<Output = AppResult<()>> + Send + 'static,
{
    let id = random(21);
    sqlx::query(
        "insert into opendeploy.job (id, organization_id, user_email, title, status)
         values ($1, $2, $3, $4, 'running')",
    )
    .bind(&id)
    .bind(&actor.org_id)
    .bind(&actor.email)
    .bind(&title)
    .execute(&app.pool)
    .await?;
    let job = Arc::new(Job {
        id: id.clone(),
        organization_id: actor.org_id.clone(),
        title,
        state: Mutex::new(JobState {
            output: String::new(),
            status: "running",
        }),
        stop: Notify::new(),
    });
    app.jobs.lock().unwrap().insert(id.clone(), job.clone());

    let (app, job_id, work) = (app.clone(), id.clone(), work(job.clone()));
    tokio::spawn(async move {
        // A nested task, so a panic marks the job as failed instead of leaving it running.
        let result = tokio::spawn(work).await;
        let status = match result {
            Ok(Ok(())) => "done",
            Ok(Err(e)) => {
                job.line(&format!("\nFailed: {}", describe(e)));
                "error"
            }
            Err(e) => {
                tracing::error!("job {job_id} panicked: {e}");
                job.line("\nFailed: internal error");
                "error"
            }
        };
        let output = job.state.lock().unwrap().output.replace('\0', "");
        let saved = sqlx::query(
            "update opendeploy.job set status = $2, output = $3, finished_at = now() where id = $1",
        )
        .bind(&job_id)
        .bind(status)
        .bind(output)
        .execute(&app.pool)
        .await;
        job.state.lock().unwrap().status = status;
        match saved {
            Ok(_) => {
                app.jobs.lock().unwrap().remove(&job_id);
            }
            Err(e) => tracing::error!("could not save job {job_id}: {e}"),
        }
    });
    Ok(format!("/jobs/{id}"))
}

/// Waits for the end of another job.
pub async fn wait(app: &App, id: &str, job: &Job) -> AppResult<()> {
    while app.jobs.lock().unwrap().contains_key(id) {
        job.pause(Duration::from_millis(500)).await?;
    }
    let (status, output): (String, String) =
        sqlx::query_as("select status, output from opendeploy.job where id = $1")
            .bind(id)
            .fetch_one(&app.pool)
            .await?;
    if status == "done" {
        return Ok(());
    }
    job.write(&output);
    bad("A part of this did not succeed. Its log is above.")
}

/// The text of a failure as people may see it.
pub fn reason(e: &AppError) -> String {
    match e {
        AppError::BadRequest(m) | AppError::Remote(m) => m.clone(),
        AppError::Forbidden(m) => m.to_string(),
        AppError::NotFound => "not found".into(),
        AppError::LoginRequired => "login required".into(),
        AppError::Internal(_) => "internal error, see the server log".into(),
    }
}

pub fn describe(e: AppError) -> String {
    if let AppError::Internal(e) = &e {
        tracing::error!("{e:#}");
    }
    reason(&e)
}

pub async fn root_script(
    app: &App,
    actor: &Actor,
    target: Target,
    title: String,
    script: String,
    stdin: Option<Vec<u8>>,
) -> AppResult<String> {
    spawn(app, actor, title, |job| async move {
        target.root_job(&script, stdin.as_deref(), &job).await
    })
    .await
}

pub async fn mark_interrupted(app: &App) -> anyhow::Result<()> {
    sqlx::query(
        "update opendeploy.job set status = 'interrupted', finished_at = now() where status = 'running'",
    )
    .execute(&app.pool)
    .await?;
    sqlx::raw_sql(
        r#"with stopped as (
             update deployment set status = 'error', "errorMessage" = 'OpenDeploy was restarted during this deployment.'
             where status = 'running' and "logPath" like 'job:%' returning "applicationId", "composeId", "previewDeploymentId"),
           previews as (update preview_deployments set "previewStatus" = 'error' where "previewDeploymentId" in (select "previewDeploymentId" from stopped)),
           composes as (update compose set "composeStatus" = 'error' where "composeId" in (select "composeId" from stopped))
           update application set "applicationStatus" = 'error' where "applicationId" in (select "applicationId" from stopped)"#,
    )
    .execute(&app.pool)
    .await?;
    Ok(())
}

pub struct Snapshot {
    pub title: String,
    pub status: String,
    pub output: String,
}

/// A member sees what they started themselves and the runs of services they may use.
const VISIBLE: &str = r#"($2::text[] is null or j.user_email = $3 or exists (
    select 1 from deployment d
      left join backup b on b."backupId" = d."backupId"
      left join volume_backup v on v."volumeBackupId" = d."volumeBackupId"
      left join schedule s on s."scheduleId" = d."scheduleId"
      left join preview_deployments p on p."previewDeploymentId" = d."previewDeploymentId"
    where d."logPath" = 'job:' || j.id and coalesce(d."applicationId", d."composeId", p."applicationId",
      b."composeId", b."postgresId", b."mysqlId", b."mariadbId", b."mongoId", b."libsqlId",
      v."applicationId", v."composeId", v."postgresId", v."mysqlId", v."mariadbId", v."mongoId", v."redisId", v."libsqlId",
      s."applicationId", s."composeId") = any($2)))"#;

pub async fn load(app: &App, actor: &Actor, id: &str) -> AppResult<Snapshot> {
    if !actor.is_admin() {
        let visible: bool = sqlx::query_scalar(AssertSqlSafe(format!(
            "select {VISIBLE} from opendeploy.job j where j.id = $1"
        )))
        .bind(id)
        .bind(actor.services())
        .bind(&actor.email)
        .fetch_one(&app.pool)
        .await?;
        if !visible {
            return Err(AppError::NotFound);
        }
    }
    let live = app.jobs.lock().unwrap().get(id).cloned();
    if let Some(job) = live.filter(|j| j.organization_id == actor.org_id) {
        let state = job.state.lock().unwrap();
        return Ok(Snapshot {
            title: job.title.clone(),
            status: state.status.into(),
            output: state.output.clone(),
        });
    }
    let row = sqlx::query(
        "select title, status, output from opendeploy.job where id = $1 and organization_id = $2",
    )
    .bind(id)
    .bind(&actor.org_id)
    .fetch_one(&app.pool)
    .await?;
    Ok(Snapshot {
        title: row.get(0),
        status: row.get(1),
        output: row.get(2),
    })
}

#[derive(Deserialize)]
pub struct LogQuery {
    from: usize,
}

pub async fn log(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Query(q): Query<LogQuery>,
) -> AppResult<Json<serde_json::Value>> {
    let snapshot = load(&app, &actor, &id).await?;
    let text = snapshot.output.get(q.from..).unwrap_or("");
    Ok(Json(serde_json::json!({
        "text": text,
        "next": snapshot.output.len(),
        "status": snapshot.status,
    })))
}

/// The log of a job, which grows on the page while the job runs.
pub fn live_log(id: &str, job: &Snapshot) -> Html {
    html! {
        p { "Status: " span #job-status { (ui::badge(&job.status)) } }
        pre.log #job-log data-job=(id) data-next=(job.output.len()) data-status=(job.status) { (job.output) }
    }
}

pub async fn show(State(app): State<App>, actor: Actor, Path(id): Path<String>) -> AppResult<Html> {
    let job = load(&app, &actor, &id).await?;
    let explain = ai::explain_form(&app, &actor, ai::Log::Job(&id)).await?;
    Ok(ui::page(
        &actor,
        &job.title,
        html! {
            p { a href="/jobs" { "All activity" } }
            @if job.status == "running" {
                (ui::action(&format!("/jobs/{id}/stop"), "Stop", Some("Stop this now? What it was changing may stay half done."), &[]))
            }
            (live_log(&id, &job))
            @if job.status != "running" { (explain) }
        },
    ))
}

pub async fn stop(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
) -> AppResult<Redirect> {
    load(&app, &actor, &id).await?;
    let live = app.jobs.lock().unwrap().get(&id).cloned();
    let Some(job) = live.filter(|j| j.organization_id == actor.org_id) else {
        return bad("This has already finished.");
    };
    job.line(&format!("\nStopped by {}.", actor.email));
    job.stop.notify_one();
    Ok(Redirect::to(&format!("/jobs/{id}")))
}

pub async fn recent(app: &App, actor: &Actor, count: i64) -> AppResult<Html> {
    let rows = sqlx::query(AssertSqlSafe(format!(
        "select id, title, status, user_email, to_char(created_at at time zone 'utc', 'YYYY-MM-DD HH24:MI')
         from opendeploy.job j where organization_id = $1 and {VISIBLE} order by created_at desc limit $4"
    )))
    .bind(&actor.org_id)
    .bind(actor.services())
    .bind(&actor.email)
    .bind(count)
    .fetch_all(&app.pool)
    .await?;
    if rows.is_empty() {
        return Ok(html! { p.muted { "Nothing has run yet." } });
    }
    Ok(ui::table(
        &["Action", "Status", "By", "Started (UTC)"],
        html! {
            @for r in &rows {
                tr {
                    td { a href=(format!("/jobs/{}", r.get::<String, _>(0))) { (r.get::<String, _>(1)) } }
                    td { (ui::badge(r.get(2))) }
                    td { (r.get::<String, _>(3)) }
                    td { (r.get::<String, _>(4)) }
                }
            }
        },
    ))
}

pub async fn list(State(app): State<App>, actor: Actor) -> AppResult<Html> {
    let rows = recent(&app, &actor, 200).await?;
    Ok(ui::page(&actor, "Activity", rows))
}
