//! Work that runs on a timetable, and the history it leaves.

use std::str::FromStr;
use std::sync::Arc;
use std::time::Duration;

use chrono::{DateTime, Utc};
use chrono_tz::Tz;
use croner::parser::{CronParser, Seconds};
use maud::{Html, html};
use serde_json::Value;
use sqlx::{AssertSqlSafe, Row};

use crate::access::Actor;
use crate::auth::User;
use crate::error::{AppResult, bad};
use crate::jobs::{self, Job};
use crate::notify::{self, Event};
use crate::util::{now_iso, random};
use crate::{App, backups, docker, requests, schedules, self_backup, ui, volumes};

const KEEP_RUNS: i64 = 20;

/// Every service of every organization, to be used as `with svc as (...)`.
pub const SERVICES: &str = r#"
    select x.kind, x.id, x.name, x."appName", x."serverId", x."environmentId", p."organizationId" from (
        select 'application' as kind, "applicationId" as id, name, "appName", "serverId", "environmentId" from application
        union all select 'compose', "composeId", name, "appName", "serverId", "environmentId" from compose
        union all select 'postgres', "postgresId", name, "appName", "serverId", "environmentId" from postgres
        union all select 'mysql', "mysqlId", name, "appName", "serverId", "environmentId" from mysql
        union all select 'mariadb', "mariadbId", name, "appName", "serverId", "environmentId" from mariadb
        union all select 'mongo', "mongoId", name, "appName", "serverId", "environmentId" from mongo
        union all select 'redis', "redisId", name, "appName", "serverId", "environmentId" from redis
        union all select 'libsql', "libsqlId", name, "appName", "serverId", "environmentId" from libsql
    ) x join environment e on e."environmentId" = x."environmentId" join project p on p."projectId" = e."projectId""#;

const TABLES: [&str; 8] = [
    "application",
    "compose",
    "postgres",
    "mysql",
    "mariadb",
    "mongo",
    "redis",
    "libsql",
];

pub fn table(kind: &str) -> AppResult<&'static str> {
    match TABLES.into_iter().find(|t| *t == kind) {
        Some(table) => Ok(table),
        None => bad("This kind of service is not supported by this version yet."),
    }
}

/// The service a backup or schedule row belongs to.
pub fn owner(row: &Value) -> AppResult<(&'static str, String)> {
    for table in TABLES {
        if let Some(id) = row[format!("{table}Id")].as_str() {
            return Ok((table, id.into()));
        }
    }
    bad("This kind of service is not supported by this version yet.")
}

/// Services of the active organization as `kind:id` and name.
pub async fn services(
    app: &App,
    actor: &Actor,
    kinds: &[&str],
) -> AppResult<Vec<(String, String)>> {
    let rows = sqlx::query(AssertSqlSafe(format!(
        r#"with svc as ({SERVICES}) select kind || ':' || id, name || ' (' || kind || ')' from svc
           where "organizationId" = $1 and kind = any($2) and ("serverId" is not null or $3) and ($4::text[] is null or id = any($4)) order by name"#
    )))
    .bind(&actor.org_id)
    .bind(kinds.iter().map(|k| k.to_string()).collect::<Vec<_>>())
    .bind(actor.local)
    .bind(actor.services())
    .fetch_all(&app.pool)
    .await?;
    Ok(rows.iter().map(|r| (r.get(0), r.get(1))).collect())
}

/// Finds the running container `$c` of a Swarm service, or of one service in a Compose project.
pub fn find_container(app_name: &str, compose: Option<(&str, bool)>) -> String {
    let labels = match compose {
        None => vec![format!("com.docker.swarm.service.name={app_name}")],
        Some((service, true)) => vec![format!(
            "com.docker.swarm.service.name={app_name}_{service}"
        )],
        Some((service, false)) => vec![
            format!("com.docker.compose.project={app_name}"),
            format!("com.docker.compose.service={service}"),
        ],
    };
    let filters: String = labels
        .iter()
        .map(|l| format!(" --filter {}", crate::util::quote(&format!("label={l}"))))
        .collect();
    format!(
        "c=$(docker ps -q --filter status=running{filters} | head -n 1)
[ -n \"$c\" ] || {{ echo 'The service has no running container on this server.' >&2; exit 1; }}
"
    )
}

pub fn cron_field(name: &'static str, value: &str) -> Html {
    html! {
        label { "When (cron expression)"
            input name=(name) required value=(value) list="cron-examples" placeholder="0 3 * * *" autocomplete="off"; }
        datalist #cron-examples {
            option value="0 * * * *" { "Every hour" }
            option value="0 3 * * *" { "Every day at 03:00" }
            option value="0 3 * * 0" { "Every Sunday at 03:00" }
            option value="0 3 1 * *" { "On the first of every month at 03:00" }
        }
    }
}

fn next_after(cron: &str, zone: &str, from: DateTime<Utc>) -> AppResult<Option<DateTime<Tz>>> {
    let Ok(zone) = Tz::from_str(if zone.is_empty() { "UTC" } else { zone }) else {
        return bad("Enter a time zone such as Asia/Dhaka or UTC.");
    };
    let parser = CronParser::builder().seconds(Seconds::Optional).build();
    match parser.parse(cron) {
        Ok(cron) => Ok(cron
            .find_next_occurrence(&from.with_timezone(&zone), false)
            .ok()),
        Err(_) => {
            bad("The cron expression is not valid. An example is 0 3 * * * for every day at 03:00.")
        }
    }
}

pub fn check_cron(cron: &str, zone: &str) -> AppResult<()> {
    match next_after(cron, zone, Utc::now())? {
        Some(_) => Ok(()),
        None => bad("This cron expression never comes due."),
    }
}

pub fn next_run(cron: &str, zone: &str, enabled: bool) -> String {
    if !enabled {
        return "off".into();
    }
    match next_after(cron, zone, Utc::now()) {
        Ok(Some(t)) => t.format("%Y-%m-%d %H:%M %Z").to_string(),
        _ => "never, the time is not valid".into(),
    }
}

/// Runs work as a job and records it in the history of the row `id`. `column` must be a constant.
pub async fn tracked<F, Fut>(
    app: &App,
    actor: &Actor,
    title: String,
    column: &'static str,
    id: &str,
    work: F,
) -> AppResult<String>
where
    F: FnOnce(Arc<Job>) -> Fut + Send + 'static,
    Fut: Future<Output = AppResult<()>> + Send + 'static,
{
    let (pool, id) = (app.pool.clone(), id.to_string());
    jobs::spawn(app, actor, title.clone(), move |job| async move {
        let run = random(21);
        sqlx::query(AssertSqlSafe(format!(
            r#"insert into deployment ("deploymentId", title, "logPath", "{column}", "createdAt", "startedAt")
               values ($1, $2, $3, $4, $5, $5)"#
        )))
        .bind(&run)
        .bind(&title)
        .bind(format!("job:{}", job.id))
        .bind(&id)
        .bind(now_iso())
        .execute(&pool)
        .await?;
        let result = work(job).await;
        sqlx::query(r#"update deployment set status = $1::"deploymentStatus", "finishedAt" = $2 where "deploymentId" = $3"#)
            .bind(if result.is_ok() { "done" } else { "error" })
            .bind(now_iso())
            .bind(&run)
            .execute(&pool)
            .await?;
        sqlx::query(AssertSqlSafe(format!(
            r#"with old as (delete from deployment where "deploymentId" in (
                   select "deploymentId" from deployment where "{column}" = $1 and "logPath" like 'job:%'
                   order by "createdAt" desc offset $2) returning "logPath")
               delete from opendeploy.job where id in (select substr("logPath", 5) from old)"#
        )))
        .bind(&id)
        .bind(KEEP_RUNS)
        .execute(&pool)
        .await?;
        result
    })
    .await
}

pub async fn history(app: &App, column: &'static str, id: &str) -> AppResult<Html> {
    let rows = sqlx::query(AssertSqlSafe(format!(
        r#"select title, coalesce(status::text, ''), "logPath", left("createdAt", 16) from deployment
           where "{column}" = $1 order by "createdAt" desc limit $2"#
    )))
    .bind(id)
    .bind(KEEP_RUNS)
    .fetch_all(&app.pool)
    .await?;
    Ok(html! {
        h2 { "History" }
        @if rows.is_empty() { p.muted { "It has not run yet." } } @else {
            (ui::table(&["Run", "Status", "Started (UTC)", ""], html! {
                @for r in &rows {
                    @let log: String = r.get(2);
                    tr {
                        td { (r.get::<String, _>(0)) }
                        td { (ui::badge(r.get(1))) }
                        td { (r.get::<String, _>(3).replace('T', " ")) }
                        td { @if let Some(job) = log.strip_prefix("job:") { a href=(format!("/jobs/{job}")) { "Log" } } }
                    }
                }
            }))
        }
    })
}

/// Acts for an organization when nobody is signed in. Rows on the machine OpenDeploy runs on can
/// only have been saved by someone who may use it, so they may run here.
pub fn timetable(org: String) -> Actor {
    Actor {
        user: User {
            email: "Schedule".into(),
            org_id: org,
            role: "owner".into(),
            local: true,
            ..Default::default()
        },
        limits: None,
    }
}

async fn tick(app: &App, from: DateTime<Utc>, to: DateTime<Utc>) -> anyhow::Result<()> {
    let rows = sqlx::query(AssertSqlSafe(format!(
        r#"with svc as ({SERVICES})
           select 'backup', b."backupId", b.schedule, 'UTC', svc."organizationId", svc.id from backup b
             join svc on svc.id = coalesce(b."composeId", b."postgresId", b."mysqlId", b."mariadbId", b."mongoId", b."libsqlId")
             where b.enabled
           union all
           select 'volume', v."volumeBackupId", v."cronExpression", 'UTC', svc."organizationId", svc.id from volume_backup v
             join svc on svc.id = coalesce(v."applicationId", v."composeId", v."postgresId", v."mysqlId", v."mariadbId", v."mongoId", v."redisId", v."libsqlId")
             where v.enabled
           union all
           select 'schedule', s."scheduleId", s."cronExpression", coalesce(s.timezone, ''),
             coalesce(svc."organizationId", r."organizationId", s."organizationId"), '' from schedule s
             left join svc on svc.id = coalesce(s."applicationId", s."composeId")
             left join server r on r."serverId" = s."serverId"
             where s.enabled and coalesce(svc."organizationId", r."organizationId", s."organizationId") is not null
           union all {}
           union all
           select 'requests', 'local', "logCleanupCron", 'UTC', '', '' from "webServerSettings" where "logCleanupCron" is not null and $1
           union all
           select 'cleanup', "serverId", '50 23 * * *', 'UTC', "organizationId", '' from server where "enableDockerCleanup" and "serverType" = 'deploy'
           union all
           select 'cleanup', 'local', '50 23 * * *', 'UTC', (select id from organization order by created_at, id limit 1), ''
             from (select 1 from "webServerSettings" where "enableDockerCleanup" limit 1) x where $1 and exists (select 1 from organization)"#,
        self_backup::PLANS
    )))
    .bind(crate::exec::has_machine())
    .fetch_all(&app.pool)
    .await?;
    for r in rows {
        let (kind, id, cron, zone): (String, String, String, String) =
            (r.get(0), r.get(1), r.get(2), r.get(3));
        let due = next_after(&cron, &zone, from).ok().flatten();
        if due.is_none_or(|t| t > to) {
            continue;
        }
        let actor = timetable(r.get(4));
        if kind == "requests" {
            if let Err(e) = requests::clean_up(app).await {
                tracing::warn!("The request logs could not be shortened: {e:?}");
            }
            continue;
        }
        if kind == "cleanup" {
            if let Err(e) = docker::nightly(app, &actor, &id).await {
                tracing::warn!("Docker clean-up on {id} could not start: {e:?}");
            }
            continue;
        }
        let (column, started) = match kind.as_str() {
            "backup" => ("backupId", backups::run(app, &actor, &id).await),
            "dokploy" => ("backupId", self_backup::run(app, &actor, &id).await),
            "volume" => ("volumeBackupId", volumes::run(app, &actor, &id).await),
            _ => ("scheduleId", schedules::run(app, &actor, &id).await),
        };
        if let Err(e) = started {
            tracing::warn!("{kind} {id} could not start: {e:?}");
            let event = match kind.as_str() {
                "backup" => Some(Event::DatabaseBackup),
                "dokploy" => Some(Event::SelfBackup),
                "volume" => Some(Event::VolumeBackup),
                _ => None,
            };
            if let Some(event) = event {
                let title = format!(
                    "The {} could not start",
                    if kind == "volume" {
                        "volume backup"
                    } else {
                        "backup"
                    }
                );
                let path = match kind.as_str() {
                    "volume" => format!("/volume-backups/{id}"),
                    "dokploy" => "/opendeploy-backup".into(),
                    _ => format!("/backups/{id}"),
                };
                let reason = jobs::reason(&e);
                notify::finished(
                    app,
                    &actor.org_id,
                    event,
                    &r.get::<String, _>(5),
                    title,
                    path,
                    Some(reason),
                )
                .await;
            }
            let title = "Could not start".into();
            if let Err(e) = tracked(app, &actor, title, column, &id, |_| async { Err(e) }).await {
                tracing::error!("{kind} {id}: the failure could not be recorded: {e:?}");
            }
        }
    }
    Ok(())
}

pub async fn scheduler(app: App) {
    let mut from = Utc::now();
    loop {
        tokio::time::sleep(Duration::from_secs(5)).await;
        let to = Utc::now();
        match tick(&app, from, to).await {
            Ok(()) => from = to,
            // The database may be restarting. Nothing was started, so the same span is tried again.
            Err(e) => {
                tracing::error!("scheduler: {e:#}");
                from = from.max(to - chrono::Duration::minutes(10));
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(s: &str) -> DateTime<Utc> {
        s.parse().unwrap()
    }

    #[test]
    fn cron_follows_the_time_zone() {
        let next = |cron, zone| {
            next_after(cron, zone, at("2026-01-01T00:00:00Z"))
                .unwrap()
                .unwrap()
                .with_timezone(&Utc)
        };
        assert_eq!(next("0 9 * * *", ""), at("2026-01-01T09:00:00Z"));
        assert_eq!(next("0 9 * * *", "Asia/Dhaka"), at("2026-01-01T03:00:00Z"));
        assert_eq!(next("*/10 * * * * *", ""), at("2026-01-01T00:00:10Z"));
        assert_eq!(next("0 0 * * *", ""), at("2026-01-02T00:00:00Z"));
    }

    #[test]
    fn bad_timetables_are_refused() {
        for cron in ["", "x", "61 * * * *", "* * *", "0 0 31 2 *"] {
            assert!(check_cron(cron, "").is_err(), "{cron}");
        }
        assert!(check_cron("0 3 * * *", "Mars/Base").is_err());
    }
}
