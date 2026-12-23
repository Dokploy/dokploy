//! Requests that Traefik answered on a server, read from its access log.

use std::collections::BTreeMap;

use axum::Form;
use axum::extract::{Path, Query, State};
use axum::response::Redirect;
use chrono::{DateTime, Duration, Timelike, Utc};
use maud::{Html, html};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::access::Actor;
use crate::error::{AppError, AppResult, bad};
use crate::exec::Target;
use crate::monitor::{Chart, Unit, chart};
use crate::web_files::{self, MAIN};
use crate::{App, jobs, runs, servers, ui};

/// The place that the TypeScript build uses too.
const LOG: &str = "/etc/dokploy/traefik/dynamic/access.log";
/// How many of the newest requests are looked at, and kept by the clean-up.
const NEWEST: usize = 10_000;
const PER_PAGE: usize = 100;
/// The service of OpenDeploy's own pages.
const PANEL: &str = "dokploy-service-app@file";

#[derive(Debug)]
struct Request {
    at: DateTime<Utc>,
    host: String,
    method: String,
    path: String,
    status: u16,
    millis: f64,
    client: String,
    service: String,
    agent: String,
}

fn parse(line: &str) -> Option<Request> {
    let v: Value = serde_json::from_str(line).ok()?;
    let text = |key: &str| v[key].as_str().unwrap_or_default().to_string();
    let service = text("ServiceName");
    if service == PANEL {
        return None;
    }
    Some(Request {
        at: v["StartUTC"].as_str()?.parse().ok()?,
        host: text("RequestHost"),
        method: text("RequestMethod"),
        path: text("RequestPath"),
        status: v["DownstreamStatus"].as_u64()? as u16,
        // Traefik writes nanoseconds.
        millis: v["Duration"].as_f64().unwrap_or(0.0) / 1e6,
        client: text("ClientHost"),
        service,
        agent: text("request_User-Agent"),
    })
}

/// Requests per hour, with the hours without any in between.
fn per_hour(requests: &[Request]) -> (Vec<String>, Vec<Option<f32>>) {
    let hour = |t: DateTime<Utc>| t.timestamp() / 3600;
    let mut counts: BTreeMap<i64, u32> = BTreeMap::new();
    for r in requests {
        *counts.entry(hour(r.at)).or_default() += 1;
    }
    let (Some(first), Some(last)) = (counts.keys().next(), counts.keys().last()) else {
        return Default::default();
    };
    // A wrong clock could otherwise ask for millions of hours.
    let first = (*first).max(last - 24 * 31);
    (first..=*last)
        .map(|h| {
            let time = DateTime::from_timestamp(h * 3600, 0).unwrap_or_default();
            let count = counts.get(&h).copied().unwrap_or(0);
            (time.format("%m-%d %H:%M").to_string(), Some(count as f32))
        })
        .unzip()
}

/// Whether the settings of Traefik write the log that is read here.
fn is_on(main: &str) -> bool {
    let config: serde_yaml_ng::Value = serde_yaml_ng::from_str(main).unwrap_or_default();
    config["accessLog"]["filePath"].as_str() == Some(LOG)
}

fn with_log(main: &str, on: bool) -> Result<String, String> {
    let mut config: Value = serde_yaml_ng::from_str(main)
        .map_err(|e| format!("{MAIN} is not valid: {e}. Correct it first."))?;
    let Some(config) = config.as_object_mut() else {
        return Err(format!("{MAIN} is empty. Install Traefik again first."));
    };
    if on {
        let log = json!({
            "filePath": LOG,
            "format": "json",
            "fields": {"headers": {"names": {"User-Agent": "keep"}}},
        });
        config.insert("accessLog".into(), log);
    } else {
        config.remove("accessLog");
    }
    Ok(format!("{:#}\n", json!(config)))
}

#[derive(Deserialize, Default)]
#[serde(default)]
pub struct Filter {
    host: String,
    status: String,
    hours: i64,
    page: usize,
}

const CLASSES: [(&str, &str); 6] = [
    ("", "All"),
    ("2", "Success (2xx)"),
    ("3", "Redirect (3xx)"),
    ("4", "Client error (4xx)"),
    ("5", "Server error (5xx)"),
    ("1", "Information (1xx)"),
];

const TIMES: [(i64, &str); 4] = [
    (0, "All that is kept"),
    (1, "Last hour"),
    (24, "Last day"),
    (168, "Last week"),
];

impl Filter {
    /// The matching requests, oldest first.
    async fn read(&self, target: &Target) -> AppResult<Vec<Request>> {
        let out = target
            .root(&format!(
                "[ ! -f {LOG} ] || tail -n {NEWEST} {LOG} | tail -c 30000000"
            ))
            .await?
            .ok()?;
        let mut requests: Vec<Request> = out.lines().filter_map(parse).collect();
        let now = Utc::now();
        requests.retain(|r| self.keeps(r, now));
        requests.sort_by_key(|r| r.at);
        Ok(requests)
    }

    fn keeps(&self, r: &Request, now: DateTime<Utc>) -> bool {
        let host = self.host.trim().to_lowercase();
        r.host.to_lowercase().contains(&host)
            && (self.status.is_empty() || (r.status / 100).to_string() == self.status)
            && (self.hours <= 0 || r.at >= now - Duration::hours(self.hours.min(24 * 366)))
    }

    fn link(&self, base: &str, page: usize) -> String {
        let query = serde_urlencoded::to_string([
            ("host", self.host.as_str()),
            ("status", &self.status),
            ("hours", &self.hours.to_string()),
            ("page", &page.to_string()),
        ]);
        format!("{base}?{}", query.unwrap_or_default())
    }
}

pub async fn show(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Query(filter): Query<Filter>,
) -> AppResult<Html> {
    let (view, target) = servers::open(&app, &actor, &id).await?;
    let base = format!("/servers/{id}/web/requests");
    let main = web_files::read(&target, MAIN).await?;
    let on = main.as_deref().is_some_and(is_on);
    let requests = if on {
        filter.read(&target).await?
    } else {
        Vec::new()
    };
    let (times, counts) = per_hour(&requests);
    let failed = requests.iter().filter(|r| r.status >= 500).count();
    let hourly = Chart {
        title: "Requests per hour",
        unit: Unit::Count,
        top: None,
        limit: None,
        series: vec![("Requests", counts)],
    };
    let last_page = requests.len().saturating_sub(1) / PER_PAGE;
    let page = filter.page.min(last_page);
    let cron: Option<String> =
        sqlx::query_scalar(r#"select "logCleanupCron" from "webServerSettings" limit 1"#)
            .fetch_optional(&app.pool)
            .await?
            .flatten();
    Ok(ui::server_page(
        &actor,
        &view,
        "Web server",
        html! {
            p { a href=(format!("/servers/{id}/web")) { "Back" } }
            h2 { "Requests" }
            @if main.is_none() { p { "Traefik is not installed on this server yet." } }
            @else if !on {
                p { "Traefik can write down every request to the websites on this server: address, answer, duration and the visitor's IP address and browser. Addresses can hold private data." }
                (ui::action(&base, "Turn on", Some("Turn on the request log and restart Traefik? Websites on this server are briefly offline."), &[("on", "yes")]))
            } @else {
                form method="get" action=(base) {
                    label { "Domain contains" input name="host" value=(filter.host) type="search" autocapitalize="off"; }
                    label { "Answer" select name="status" { @for (value, label) in CLASSES { option value=(value) selected[value == filter.status] { (label) } } } }
                    label { "Time" select name="hours" { @for (value, label) in TIMES { option value=(value) selected[value == filter.hours] { (label) } } } }
                    button { "Show" }
                }
                @if requests.is_empty() { p.muted { "No requests found." } } @else {
                    p { (requests.len()) " requests, " (failed) " of them with a server error. Only the newest " (NEWEST) " in the log are looked at." }
                    @if times.len() > 1 { div.charts { (chart(&times, &hourly)) } }
                    (ui::table(&["Time (UTC)", "Request", "Answer", "Duration", "Visitor", "Service"], html! {
                        @for r in requests.iter().rev().skip(page * PER_PAGE).take(PER_PAGE) {
                            tr {
                                td { (r.at.with_nanosecond(0).unwrap_or(r.at).format("%m-%d %H:%M:%S")) }
                                td { (r.method) " " (r.host) (r.path) }
                                td { (r.status) }
                                td { @if r.millis < 1.0 { "under 1 ms" } @else { (format!("{:.0} ms", r.millis)) } }
                                td title=(r.agent) { (r.client) }
                                td { (r.service) }
                            }
                        }
                    }))
                    @if last_page > 0 {
                        p {
                            @if page > 0 { a href=(filter.link(&base, page - 1)) { "Newer" } " " }
                            "Page " (page + 1) " of " (last_page + 1)
                            @if page < last_page { " " a href=(filter.link(&base, page + 1)) { "Older" } }
                        }
                    }
                }
                h2 { "Turn off" }
                (ui::action(&base, "Turn off", Some("Turn off the request log, delete it and restart Traefik? Websites on this server are briefly offline."), &[("on", "")]))
            }
            @if actor.local {
                h2 { "Clean-up" }
                p { "Shortens the log to the newest " (NEWEST) " requests, on all servers." }
                form method="post" action="/request-cleanup" {
                    input type="hidden" name="back" value=(id);
                    label { "When, in UTC (cron expression, empty for never)" input name="cron" value=[cron.as_deref()] placeholder="0 0 * * *" autocomplete="off"; }
                    button { "Save" }
                }
            }
        },
    ))
}

/// The requests for the public API, with the number in each hour.
pub async fn json(app: &App, actor: &Actor, server: &str, filter: Filter) -> AppResult<Value> {
    let (_, target) = servers::open(app, actor, server).await?;
    let on = is_logged(&target).await?;
    let requests = if on {
        filter.read(&target).await?
    } else {
        Vec::new()
    };
    let (times, counts) = per_hour(&requests);
    let page = requests
        .iter()
        .rev()
        .skip(filter.page * PER_PAGE)
        .take(PER_PAGE);
    Ok(json!({
        "enabled": on, "total": requests.len(),
        "hours": times.iter().zip(&counts).map(|(t, c)| json!({"hour": t, "count": c})).collect::<Vec<_>>(),
        "requests": page.map(|r| json!({
            "at": r.at.to_rfc3339(), "host": r.host, "method": r.method, "path": r.path, "status": r.status, "milliseconds": r.millis,
            "client": r.client, "service": r.service, "userAgent": r.agent,
        })).collect::<Vec<_>>(),
    }))
}

pub async fn is_logged(target: &Target) -> AppResult<bool> {
    Ok(web_files::read(target, MAIN)
        .await?
        .as_deref()
        .is_some_and(is_on))
}

#[derive(Deserialize)]
pub struct SwitchInput {
    on: String,
}

pub async fn switch(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(input): Form<SwitchInput>,
) -> AppResult<Redirect> {
    let (view, target) = servers::open(&app, &actor, &id).await?;
    let on = !input.on.is_empty();
    let Some(main) = web_files::read(&target, MAIN).await? else {
        return bad("Install Traefik first.");
    };
    let main = with_log(&main, on).map_err(AppError::BadRequest)?;
    let mut script = web_files::MAIN_SCRIPT.to_string();
    if !on {
        // The script ends with its own exit. After && its `set -e` would have no effect.
        script = format!("(\n{script}\n)\n[ $? = 0 ] || exit 1\nrm -f {LOG}");
    }
    let verb = if on { "Turn on" } else { "Turn off" };
    let title = format!("{verb} the request log on {}", view.name);
    let url =
        jobs::root_script(&app, &actor, target, title, script, Some(main.into_bytes())).await?;
    Ok(Redirect::to(&url))
}

#[derive(Deserialize)]
pub struct CleanupInput {
    cron: String,
    back: String,
}

pub async fn set_cleanup(
    State(app): State<App>,
    actor: Actor,
    Form(input): Form<CleanupInput>,
) -> AppResult<Redirect> {
    if !actor.local {
        return Err(AppError::NotFound);
    }
    let (view, _) = servers::open(&app, &actor, &input.back).await?;
    let cron = Some(input.cron.trim()).filter(|c| !c.is_empty());
    if let Some(cron) = cron {
        runs::check_cron(cron, "UTC")?;
    }
    sqlx::query(r#"update "webServerSettings" set "logCleanupCron" = $1"#)
        .bind(cron)
        .execute(&app.pool)
        .await?;
    Ok(Redirect::to(&format!("/servers/{}/web/requests", view.id)))
}

/// Shortens the logs of all servers. Traefik keeps the old file open until it gets the signal.
pub async fn clean_up(app: &App) -> AppResult<()> {
    let servers: Vec<(String, String)> =
        sqlx::query_as(r#"select "serverId", "organizationId" from server"#)
            .fetch_all(&app.pool)
            .await?;
    let local: Option<String> =
        sqlx::query_scalar("select id from organization order by created_at, id limit 1")
            .fetch_optional(&app.pool)
            .await?;
    let all = local
        .map(|org| ("local".to_string(), org))
        .into_iter()
        .chain(servers);
    let script = format!(
        "set -e
[ -f {LOG} ] && [ \"$(wc -l <{LOG})\" -gt {NEWEST} ] || exit 0
tail -n {NEWEST} {LOG} >{LOG}.new; chmod 600 {LOG}.new; mv {LOG}.new {LOG}
docker kill -s USR1 dokploy-traefik >/dev/null"
    );
    for (id, org) in all {
        let (app, script) = (app.clone(), script.clone());
        tokio::spawn(async move {
            let actor = runs::timetable(org);
            let done = async {
                let (_, target) = servers::open(&app, &actor, &id).await?;
                target.root(&script).await?.ok()
            };
            if let Err(e) = done.await {
                tracing::warn!("The request log of {id} could not be shortened: {e:?}");
            }
        });
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn line(at: &str, service: &str, status: u16) -> String {
        json!({
            "StartUTC": at, "ServiceName": service, "DownstreamStatus": status, "Duration": 2_500_000,
            "RequestHost": "Shop.example.com", "RequestMethod": "GET", "RequestPath": "/a?b=c",
        })
        .to_string()
    }

    #[test]
    fn reads_and_filters_requests() {
        let r = parse(&line("2026-01-01T10:59:59.123456789Z", "x@file", 404)).unwrap();
        assert_eq!((r.status, r.millis, r.path.as_str()), (404, 2.5, "/a?b=c"));
        assert!(parse(&line("2026-01-01T10:00:00Z", PANEL, 200)).is_none());
        assert!(parse("not json").is_none());
        let now = "2026-01-01T12:30:00Z".parse().unwrap();
        let keeps = |host: &str, status: &str, hours| {
            let (host, status) = (host.into(), status.into());
            Filter {
                host,
                status,
                hours,
                page: 0,
            }
            .keeps(&r, now)
        };
        assert!(keeps("", "", 0) && keeps("shop", "4", 24));
        assert!(!keeps("other", "", 0) && !keeps("", "5", 0) && !keeps("", "", 1));
    }

    #[test]
    fn empty_hours_count_as_none() {
        let requests: Vec<_> = ["10:01", "10:59", "13:00"]
            .iter()
            .filter_map(|t| parse(&line(&format!("2026-01-01T{t}:00Z"), "x", 200)))
            .collect();
        let (times, counts) = per_hour(&requests);
        assert_eq!(times[0], "01-01 10:00");
        assert_eq!(counts, [2.0, 0.0, 0.0, 1.0].map(Some));
    }

    #[test]
    fn switches_the_log() {
        let on = with_log("api:\n  dashboard: true\n", true).unwrap();
        assert!(is_on(&on) && on.contains("dashboard"));
        let off = with_log(&on, false).unwrap();
        assert!(!is_on(&off) && off.contains("dashboard"));
        assert!(with_log("", true).is_err());
    }
}
