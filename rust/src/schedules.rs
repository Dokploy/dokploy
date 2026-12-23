use std::sync::Arc;

use axum::Form;
use axum::extract::{Path, State};
use axum::response::Redirect;
use maud::{Html, html};
use serde::Deserialize;
use serde_json::Value;
use sqlx::{AssertSqlSafe, Row};

use crate::access::Actor;
use crate::apps::{check, code, optional};
use crate::error::{AppError, AppResult, bad};
use crate::jobs::Job;
use crate::orgs::clean_name;
use crate::runs::{self, SERVICES, cron_field, find_container, next_run, tracked};
use crate::util::{app_name, is_docker_name, now_iso, quote, random};
use crate::{App, servers, swarm, ui};

pub async fn list(State(app): State<App>, actor: Actor) -> AppResult<Html> {
    let rows = sqlx::query(AssertSqlSafe(format!(
        r#"with svc as ({SERVICES})
           select s."scheduleId", s.name, s."cronExpression", coalesce(s.timezone, ''), s.enabled,
                  coalesce(svc.name || coalesce(' / ' || s."serviceName", ''), r.name, 'This server'),
                  coalesce((select status::text from deployment d where d."scheduleId" = s."scheduleId" order by d."createdAt" desc limit 1), '')
           from schedule s left join svc on svc.id = coalesce(s."applicationId", s."composeId")
           left join server r on r."serverId" = s."serverId"
           where coalesce(svc."organizationId", r."organizationId", s."organizationId") = $1 and ($2::text[] is null or svc.id = any($2)) order by s.name"#
    )))
    .bind(&actor.org_id)
    .bind(actor.services())
    .fetch_all(&app.pool)
    .await?;
    let servers = if actor.is_admin() {
        servers::options(&app, &actor).await?
    } else {
        Vec::new()
    };
    let mut targets: Vec<(String, String)> = servers
        .into_iter()
        .map(|(id, name)| (format!("server:{id}"), format!("{name} (server)")))
        .collect();
    targets.extend(runs::services(&app, &actor, &["application", "compose"]).await?);
    Ok(ui::page(
        &actor,
        "Schedules",
        html! {
            p.muted { "Run a command on a server or inside a service at fixed times." }
            @if rows.is_empty() { p.muted { "No schedules yet." } } @else {
                (ui::table(&["Name", "Runs in", "Next run", "Last run"], html! {
                    @for r in &rows {
                        tr {
                            td { a href=(format!("/schedules/{}", r.get::<String, _>(0))) { (r.get::<String, _>(1)) } }
                            td { (r.get::<String, _>(5)) }
                            td { (next_run(r.get(2), r.get(3), r.get(4))) }
                            td { @let last: String = r.get(6); @if last.is_empty() { "-" } @else { (ui::badge(&last)) } }
                        }
                    }
                }))
            }
            h2 { "New schedule" }
            @if targets.is_empty() && !actor.is_admin() { p.muted { "You have no applications or Compose services to run commands in." } }
            @else if targets.is_empty() { p { a href="/servers" { "Add a server" } " first." } } @else {
                form method="post" action="/schedules" {
                    label { "Run in" select name="target" { @for (v, n) in &targets { option value=(v) { (n) } } } }
                    (fields(None))
                    button { "Create schedule" }
                }
            }
        },
    ))
}

fn fields(row: Option<&Value>) -> Html {
    let get = |key: &str| row.and_then(|r| r[key].as_str()).unwrap_or("");
    html! {
        label { "Name" input name="name" required maxlength="100" value=(get("name")); }
        label { "Service name, only for Compose" input name="service" value=(get("serviceName")) autocapitalize="off"; }
        (code("command", if get("script").is_empty() { get("command") } else { get("script") }, "Commands. On a server they run as root."))
        label { "Shell" select name="shell" { @for s in ["bash", "sh"] { option selected[get("shellType") == s] { (s) } } } }
        (cron_field("cron", row.map_or("0 3 * * *", |_| get("cronExpression"))))
        label { "Time zone" input name="zone" value=(Some(get("timezone")).filter(|z| !z.is_empty()).unwrap_or("UTC")) placeholder="Asia/Dhaka" autocapitalize="off"; }
        (check("enabled", row.is_none_or(|r| r["enabled"] == true), "Run on this timetable"))
    }
}

#[derive(Deserialize)]
pub struct ScheduleInput {
    #[serde(default)]
    target: String,
    name: String,
    service: String,
    command: String,
    shell: String,
    cron: String,
    zone: String,
    enabled: Option<String>,
}

impl ScheduleInput {
    fn check(&self, compose: bool) -> AppResult<String> {
        clean_name(&self.name)?;
        if !matches!(self.shell.as_str(), "bash" | "sh") {
            return bad("Choose a shell.");
        }
        if compose && !is_docker_name(self.service.trim()) {
            return bad("Enter the service name from the Compose file.");
        }
        runs::check_cron(self.cron.trim(), self.zone.trim())?;
        let command = self.command.replace('\r', "");
        if command.trim().is_empty() {
            return bad("Enter the commands to run.");
        }
        Ok(command)
    }
}

pub async fn create(
    State(app): State<App>,
    actor: Actor,
    Form(i): Form<ScheduleInput>,
) -> AppResult<Redirect> {
    let (kind, target) = i.target.split_once(':').unwrap_or(("", ""));
    let command = i.check(kind == "compose")?;
    let (kind, column) = match kind {
        "application" => (kind, "applicationId"),
        "compose" => (kind, "composeId"),
        "server" if target == "local" => ("dokploy-server", "organizationId"),
        "server" => (kind, "serverId"),
        _ => return bad("Choose where to run the commands."),
    };
    let owner = match kind {
        "application" | "compose" => {
            let service = swarm::load(&app, &actor, runs::table(kind)?, target).await?;
            servers::open(&app, &actor, service.server_id()).await?;
            target
        }
        _ if !actor.is_admin() => return bad("Choose one of your services."),
        _ => {
            servers::open(&app, &actor, target).await?;
            if target == "local" {
                &actor.org_id
            } else {
                target
            }
        }
    };
    let on_server = !matches!(kind, "application" | "compose");
    let id = random(21);
    sqlx::query(AssertSqlSafe(format!(
        r#"insert into schedule ("scheduleId", name, "cronExpression", timezone, "appName", "serviceName", "shellType", "scheduleType",
             command, script, enabled, "createdAt", "{column}")
           values ($1, $2, $3, $4, $5, $6, $7::"shellType", $8::"scheduleType", $9, $10, $11, $12, $13)"#
    )))
    .bind(&id)
    .bind(i.name.trim())
    .bind(i.cron.trim())
    .bind(optional(&i.zone))
    .bind(app_name("schedule"))
    .bind(optional(&i.service))
    .bind(&i.shell)
    .bind(kind)
    .bind(if on_server { "" } else { &command })
    .bind(on_server.then_some(&command))
    .bind(i.enabled.is_some())
    .bind(now_iso())
    .bind(owner)
    .execute(&app.pool)
    .await?;
    Ok(Redirect::to(&format!("/schedules/{id}")))
}

pub struct Plan {
    row: Value,
    /// The database id of the server, or `local`.
    server: String,
    place: String,
    /// Finds the container. Empty for commands on the server itself.
    container: String,
}

pub async fn load(app: &App, actor: &Actor, id: &str) -> AppResult<Plan> {
    let row: Value =
        sqlx::query_scalar(r#"select to_jsonb(s) from schedule s where "scheduleId" = $1"#)
            .bind(id)
            .fetch_one(&app.pool)
            .await?;
    let text = |key: &str| row[key].as_str().unwrap_or("");
    let kind = text("scheduleType");
    if matches!(kind, "application" | "compose") {
        let (table, owner) = runs::owner(&row)?;
        let service = swarm::load(app, actor, table, &owner).await?;
        let part = text("serviceName");
        let container = if table == "compose" {
            if !is_docker_name(part) {
                return bad("This schedule has no valid service name.");
            }
            find_container(
                service.app_name()?,
                Some((part, service.text("composeType") == "stack")),
            )
        } else {
            find_container(service.app_name()?, None)
        };
        return Ok(Plan {
            server: service.server_id().into(),
            place: service.name().into(),
            container,
            row,
        });
    }
    if !actor.is_admin() {
        return Err(AppError::NotFound);
    }
    let server = match kind {
        "server" => text("serverId"),
        _ if text("organizationId") == actor.org_id => "local",
        _ => return Err(AppError::NotFound),
    };
    let (view, _) = servers::open(app, actor, server).await?;
    Ok(Plan {
        server: server.into(),
        place: view.name,
        container: String::new(),
        row,
    })
}

pub async fn show(State(app): State<App>, actor: Actor, Path(id): Path<String>) -> AppResult<Html> {
    let plan = load(&app, &actor, &id).await?;
    let base = format!("/schedules/{id}");
    let text = |key: &str| plan.row[key].as_str().unwrap_or("");
    Ok(ui::page(
        &actor,
        text("name"),
        html! {
            p { a href="/schedules" { "All schedules" } }
            p { "Runs in " (plan.place) ". Next run: " (next_run(text("cronExpression"), text("timezone"), plan.row["enabled"] == true)) "." }
            (ui::action(&format!("{base}/run"), "Run now", None, &[]))
            (ui::action(&format!("{base}/delete"), "Delete", Some("Delete this schedule and its history?"), &[]))
            (runs::history(&app, "scheduleId", &id).await?)
            h2 { "Settings" }
            form method="post" action=(base) { (fields(Some(&plan.row))) button { "Save schedule" } }
        },
    ))
}

pub async fn update(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(i): Form<ScheduleInput>,
) -> AppResult<Redirect> {
    let plan = load(&app, &actor, &id).await?;
    servers::open(&app, &actor, &plan.server).await?;
    let command = i.check(plan.row["scheduleType"] == "compose")?;
    let on_server = plan.container.is_empty();
    sqlx::query(
        r#"update schedule set name = $1, "cronExpression" = $2, timezone = $3, "serviceName" = $4, "shellType" = $5::"shellType",
             command = $6, script = $7, enabled = $8 where "scheduleId" = $9"#,
    )
    .bind(i.name.trim())
    .bind(i.cron.trim())
    .bind(optional(&i.zone))
    .bind(optional(&i.service))
    .bind(&i.shell)
    .bind(if on_server { "" } else { &command })
    .bind(on_server.then_some(&command))
    .bind(i.enabled.is_some())
    .bind(&id)
    .execute(&app.pool)
    .await?;
    Ok(Redirect::to(&format!("/schedules/{id}")))
}

pub async fn delete(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
) -> AppResult<Redirect> {
    load(&app, &actor, &id).await?;
    sqlx::query(r#"delete from schedule where "scheduleId" = $1"#)
        .bind(&id)
        .execute(&app.pool)
        .await?;
    Ok(Redirect::to("/schedules"))
}

fn script(row: &Value, container: &str) -> String {
    let text = |key: &str| row[key].as_str().unwrap_or("");
    let shell = if text("shellType") == "sh" {
        "sh"
    } else {
        "bash"
    };
    if !container.is_empty() {
        return format!(
            "set -e\n{container}docker exec \"$c\" {shell} -c {}",
            quote(text("command"))
        );
    }
    let body = Some(text("script"))
        .filter(|s| !s.is_empty())
        .unwrap_or(text("command"));
    format!(
        "set -e\nwork=$(mktemp -d); trap 'rm -rf \"$work\"' EXIT\nprintf %s {} >\"$work/script\"\ncd /\n{shell} \"$work/script\"",
        quote(body)
    )
}

pub async fn run(app: &App, actor: &Actor, id: &str) -> AppResult<String> {
    let plan = load(app, actor, id).await?;
    let (_, target) = servers::open(app, actor, &plan.server).await?;
    let lock = swarm::lock(app, &format!("schedule:{id}"))?;
    let script = script(&plan.row, &plan.container);
    let title = plan.row["name"].as_str().unwrap_or("Schedule").to_string();
    tracked(
        app,
        actor,
        title,
        "scheduleId",
        id,
        |job: Arc<Job>| async move {
            let _lock = lock;
            target.root_secret_job(&script, &job).await
        },
    )
    .await
}

pub async fn run_now(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
) -> AppResult<Redirect> {
    Ok(Redirect::to(&run(&app, &actor, &id).await?))
}
