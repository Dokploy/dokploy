//! All services, backups and domains of an organization, each on one page.

use axum::extract::{Query, State};
use maud::{Html, html};
use serde::Deserialize;
use serde_json::Value;
use sqlx::{AssertSqlSafe, Row};

use crate::access::Actor;
use crate::error::AppResult;
use crate::projects::service_url;
use crate::runs::{SERVICES, next_run};
use crate::{App, ui};

#[derive(Deserialize)]
pub struct Filter {
    #[serde(default)]
    view: String,
    #[serde(default)]
    q: String,
}

/// All statuses, because the list of services does not hold them.
pub const STATUSES: &str = r#"
    select "applicationId" as id, "applicationStatus"::text as status from application
    union all select "composeId", "composeStatus"::text from compose
    union all select "postgresId", "applicationStatus"::text from postgres
    union all select "mysqlId", "applicationStatus"::text from mysql
    union all select "mariadbId", "applicationStatus"::text from mariadb
    union all select "mongoId", "applicationStatus"::text from mongo
    union all select "redisId", "applicationStatus"::text from redis
    union all select "libsqlId", "applicationStatus"::text from libsql"#;

fn time(text: Option<String>) -> String {
    text.map(|t| t.replace('T', " ")).unwrap_or_default()
}

fn services_sql() -> String {
    format!(
        r#"with svc as ({SERVICES}), statuses as ({STATUSES})
           select svc.kind as type, svc.id, svc.name, p."projectId", p.name as "projectName", e.name as "environmentName",
             coalesce(s.name, 'This server') as "serverName", coalesce(t.status, '') as status,
             (select left(max(d."createdAt"), 16) from deployment d where d."applicationId" = svc.id or d."composeId" = svc.id) as "deployedAt"
           from svc join environment e on e."environmentId" = svc."environmentId" join project p on p."projectId" = e."projectId"
             join statuses t on t.id = svc.id left join server s on s."serverId" = svc."serverId"
           where svc."organizationId" = $1 and ($2::text[] is null or svc.id = any($2))
             and concat_ws(' ', svc.kind, svc.name, svc."appName", p.name, e.name, coalesce(s.name, 'This server'), t.status) ilike $3
           order by (t.status = 'error') desc, lower(svc.name)"#
    )
}

fn backups_sql() -> String {
    format!(
        r#"with svc as ({SERVICES}), plans as (
             select 'backups' as page, b."backupId" as id, b.schedule, 'UTC' as zone, b.enabled, b.database as what, b."destinationId",
               coalesce(b."composeId", b."postgresId", b."mysqlId", b."mariadbId", b."mongoId", b."libsqlId") as owner from backup b
             union all
             select 'volume-backups', v."volumeBackupId", v."cronExpression", 'UTC', coalesce(v.enabled, false), v."volumeName", v."destinationId",
               coalesce(v."applicationId", v."composeId", v."postgresId", v."mysqlId", v."mariadbId", v."mongoId", v."redisId", v."libsqlId") from volume_backup v)
           select x.page, x.id, x.schedule, x.zone, x.enabled, x.what, d.name as "destinationName", svc.kind as type, svc.id as "serviceId",
             svc.name as "serviceName", run.status as "lastStatus", run.at as "lastRun"
           from plans x join svc on svc.id = x.owner join destination d on d."destinationId" = x."destinationId"
             left join lateral (select status::text as status, left("createdAt", 16) as at from deployment r
               where r."backupId" = x.id or r."volumeBackupId" = x.id order by r."createdAt" desc limit 1) run on true
           where svc."organizationId" = $1 and ($2::text[] is null or svc.id = any($2))
             and concat_ws(' ', x.what, d.name, svc.kind, svc.name, run.status) ilike $3
           order by (run.status = 'error') desc nulls last, lower(svc.name), x.what"#
    )
}

fn domains_sql() -> String {
    format!(
        r#"with svc as ({SERVICES})
           select d.host, coalesce(d.path, '/') as path, d.https, d.enabled, svc.kind as type, svc.id as "serviceId", svc.name as "serviceName",
             coalesce(d."serviceName", '') as "composeService", coalesce(d.port, 80) as port, coalesce(s.name, 'This server') as "serverName"
           from domain d join svc on svc.id = coalesce(d."applicationId", d."composeId") left join server s on s."serverId" = svc."serverId"
           where svc."organizationId" = $1 and ($2::text[] is null or svc.id = any($2))
             and concat_ws(' ', d.host, d.path, svc.kind, svc.name, d."serviceName", coalesce(s.name, 'This server')) ilike $3
           order by d.host, d.path"#
    )
}

/// The pattern that finds this text anywhere.
pub fn like(search: &str) -> String {
    let escaped = search
        .trim()
        .replace('\\', "\\\\")
        .replace('%', "\\%")
        .replace('_', "\\_");
    format!("%{escaped}%")
}

/// The same lists for the public API.
pub async fn json(app: &App, actor: &Actor, view: &str, search: &str) -> AppResult<Value> {
    let sql = match view {
        "backups" => backups_sql(),
        "domains" => domains_sql(),
        _ => services_sql(),
    };
    Ok(sqlx::query_scalar(AssertSqlSafe(format!(
        "select coalesce(jsonb_agg(to_jsonb(r)), '[]') from ({sql}) r"
    )))
    .bind(&actor.org_id)
    .bind(actor.services())
    .bind(like(search))
    .fetch_one(&app.pool)
    .await?)
}

async fn services(app: &App, actor: &Actor, like: &str) -> AppResult<Html> {
    let rows = sqlx::query(AssertSqlSafe(services_sql()))
        .bind(&actor.org_id)
        .bind(actor.services())
        .bind(like)
        .fetch_all(&app.pool)
        .await?;
    let text = |i: usize, r: &sqlx::postgres::PgRow| r.get::<String, _>(i);
    Ok(ui::table(
        &[
            "Name",
            "Type",
            "Status",
            "Project",
            "Server",
            "Deployed (UTC)",
        ],
        html! {
            @for r in &rows { tr {
                td { a href=(service_url(&text(0, r), text(1, r))) { (text(2, r)) } }
                td { (text(0, r)) }
                td { (ui::badge(&text(7, r))) }
                td { a href=(format!("/projects/{}", text(3, r))) { (text(4, r)) } " / " (text(5, r)) }
                td { (text(6, r)) }
                td { (time(r.get(8))) }
            } }
        },
    ))
}

async fn backups(app: &App, actor: &Actor, like: &str) -> AppResult<Html> {
    let rows = sqlx::query(AssertSqlSafe(backups_sql()))
        .bind(&actor.org_id)
        .bind(actor.services())
        .bind(like)
        .fetch_all(&app.pool)
        .await?;
    let text = |i: usize, r: &sqlx::postgres::PgRow| r.get::<String, _>(i);
    Ok(ui::table(
        &["Data", "Service", "Storage", "Last run (UTC)", "Next run"],
        html! {
            @for r in &rows { tr {
                td { a href=(format!("/{}/{}", text(0, r), text(1, r))) { (text(5, r)) } }
                td { a href=(service_url(&text(7, r), text(8, r))) { (text(9, r)) } }
                td { (text(6, r)) }
                td { @match r.get::<Option<String>, _>(10) {
                    Some(status) => { (ui::badge(&status)) " " (time(r.get(11))) }
                    None => "Never",
                } }
                td { (next_run(&text(2, r), &text(3, r), r.get(4))) }
            } }
        },
    ))
}

async fn domains(app: &App, actor: &Actor, like: &str) -> AppResult<Html> {
    let rows = sqlx::query(AssertSqlSafe(domains_sql()))
        .bind(&actor.org_id)
        .bind(actor.services())
        .bind(like)
        .fetch_all(&app.pool)
        .await?;
    let text = |i: usize, r: &sqlx::postgres::PgRow| r.get::<String, _>(i);
    Ok(ui::table(
        &["Address", "Service", "Port", "Server", ""],
        html! {
            @for r in &rows {
                @let address = format!("{}://{}{}", if r.get(2) { "https" } else { "http" }, text(0, r), text(1, r));
                tr {
                    td { a href=(address) rel="noreferrer" target="_blank" { (address) } }
                    td { a href=(service_url(&text(4, r), text(5, r))) { (text(6, r)) } @if !text(7, r).is_empty() { " (" (text(7, r)) ")" } }
                    td { (r.get::<i32, _>(8)) }
                    td { (text(9, r)) }
                    td { @if !r.get::<bool, _>(3) { (ui::badge("off")) } }
                }
            }
        },
    ))
}

pub async fn show(
    State(app): State<App>,
    actor: Actor,
    Query(f): Query<Filter>,
) -> AppResult<Html> {
    let search = f.q.trim();
    let like = like(search);
    let view = match f.view.as_str() {
        v @ ("backups" | "domains") => v,
        _ => "services",
    };
    let table = match view {
        "backups" => backups(&app, &actor, &like).await?,
        "domains" => domains(&app, &actor, &like).await?,
        _ => services(&app, &actor, &like).await?,
    };
    Ok(ui::page(
        &actor,
        "Overview",
        html! {
            nav.tabs {
                @for (id, label) in [("services", "Services"), ("backups", "Backups"), ("domains", "Domains")] {
                    a href=(format!("/overview?view={id}")) aria-current=[(view == id).then_some("page")] { (label) }
                }
            }
            form method="get" action="/overview" {
                input type="hidden" name="view" value=(view);
                label { "Search" input name="q" type="search" value=(search); }
                button.quiet { "Search" }
            }
            (table)
        },
    ))
}
