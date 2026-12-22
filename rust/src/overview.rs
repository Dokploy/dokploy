//! All services, backups and domains of an organization, each on one page.

use axum::extract::{Query, State};
use maud::{Html, html};
use serde::Deserialize;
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
const STATUSES: &str = r#"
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

async fn services(app: &App, actor: &Actor, like: &str) -> AppResult<Html> {
    let rows = sqlx::query(AssertSqlSafe(format!(
        r#"with svc as ({SERVICES}), statuses as ({STATUSES})
           select svc.kind, svc.id, svc.name, p."projectId", p.name, e.name, coalesce(s.name, 'This server'), coalesce(t.status, ''),
             (select left(max(d."createdAt"), 16) from deployment d where d."applicationId" = svc.id or d."composeId" = svc.id)
           from svc join environment e on e."environmentId" = svc."environmentId" join project p on p."projectId" = e."projectId"
             join statuses t on t.id = svc.id left join server s on s."serverId" = svc."serverId"
           where svc."organizationId" = $1 and ($2::text[] is null or svc.id = any($2))
             and concat_ws(' ', svc.kind, svc.name, svc."appName", p.name, e.name, coalesce(s.name, 'This server'), t.status) ilike $3
           order by (t.status = 'error') desc, lower(svc.name)"#
    )))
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
    let rows = sqlx::query(AssertSqlSafe(format!(
        r#"with svc as ({SERVICES}), plans as (
             select 'backups' as page, b."backupId" as id, b.schedule, 'UTC' as zone, b.enabled, b.database as what, b."destinationId",
               coalesce(b."composeId", b."postgresId", b."mysqlId", b."mariadbId", b."mongoId", b."libsqlId") as owner from backup b
             union all
             select 'volume-backups', v."volumeBackupId", v."cronExpression", 'UTC', coalesce(v.enabled, false), v."volumeName", v."destinationId",
               coalesce(v."applicationId", v."composeId", v."postgresId", v."mysqlId", v."mariadbId", v."mongoId", v."redisId", v."libsqlId") from volume_backup v)
           select x.page, x.id, x.schedule, x.zone, x.enabled, x.what, d.name, svc.kind, svc.id, svc.name, run.status, run.at
           from plans x join svc on svc.id = x.owner join destination d on d."destinationId" = x."destinationId"
             left join lateral (select status::text as status, left("createdAt", 16) as at from deployment r
               where r."backupId" = x.id or r."volumeBackupId" = x.id order by r."createdAt" desc limit 1) run on true
           where svc."organizationId" = $1 and ($2::text[] is null or svc.id = any($2))
             and concat_ws(' ', x.what, d.name, svc.kind, svc.name, run.status) ilike $3
           order by (run.status = 'error') desc nulls last, lower(svc.name), x.what"#
    )))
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
    let rows = sqlx::query(AssertSqlSafe(format!(
        r#"with svc as ({SERVICES})
           select d.host, coalesce(d.path, '/'), d.https, d.enabled, svc.kind, svc.id, svc.name, coalesce(d."serviceName", ''), coalesce(d.port, 80), coalesce(s.name, 'This server')
           from domain d join svc on svc.id = coalesce(d."applicationId", d."composeId") left join server s on s."serverId" = svc."serverId"
           where svc."organizationId" = $1 and ($2::text[] is null or svc.id = any($2))
             and concat_ws(' ', d.host, d.path, svc.kind, svc.name, d."serviceName", coalesce(s.name, 'This server')) ilike $3
           order by d.host, d.path"#
    )))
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
    let escaped = search
        .replace('\\', "\\\\")
        .replace('%', "\\%")
        .replace('_', "\\_");
    let like = format!("%{escaped}%");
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
