//! Load of the servers and of what runs on them, measured over the same connection as everything
//! else, so nothing has to be installed on a server.

use std::collections::{BTreeMap, HashMap};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use axum::Form;
use axum::extract::{Path, Query, State};
use axum::response::Redirect;
use maud::{Html, html};
use serde::Deserialize;
use serde_json::Value;
use sqlx::Row;

use crate::access::Actor;
use crate::error::{AppResult, bad};
use crate::notify::{self, Event, Message};
use crate::{App, compose, jobs, runs, servers, swarm, ui};

const EVERY: Duration = Duration::from_secs(60);
/// How many measurements in a row must agree before someone is told.
const PATIENCE: i32 = 3;

const SAMPLE: &str = r#"
dev=$(awk '$2=="00000000"&&$8=="00000000"{print $1;exit}' /proc/net/route 2>/dev/null)
counters() {
  awk -v k="$1" '/^cpu /{t=0;for(n=2;n<=9;n++)t+=$n;printf "cpu%s %d %d\n",k,t,$5+$6}' /proc/stat
  awk -v k="$1" '{printf "time%s %s\n",k,$1}' /proc/uptime
  [ -z "$dev" ] || awk -v k="$1" -v d="$dev" '{sub(":"," ")} $1==d{printf "net%s %.0f %.0f\n",k,$2,$10}' /proc/net/dev
}
counters 1
sleep 1
if command -v docker >/dev/null; then
  docker ps --format 'name|{{.Names}}|{{.Label "com.docker.stack.namespace"}}|{{.Label "com.docker.compose.project"}}|{{.Label "com.docker.swarm.service.name"}}' 2>/dev/null
  docker stats --no-stream --format 'use|{{.Name}}|{{.CPUPerc}}|{{.MemUsage}}' 2>/dev/null
fi
counters 2
awk '/^MemTotal/{t=$2}/^MemAvailable/{a=$2}END{printf "memory %.0f %.0f\n",(t-a)*1024,t*1024}' /proc/meminfo
df -kP / | awk 'NR==2{printf "disk %.0f %.0f\n",$3*1024,($3+$4)*1024}'
"#;

#[derive(Debug, Default, PartialEq)]
struct Sample {
    cpu: f32,
    memory: f32,
    disk: f32,
    received: Option<f32>,
    sent: Option<f32>,
    /// Use per service: percent of one core, and bytes of memory.
    services: BTreeMap<String, (f32, f32)>,
}

fn bytes(text: &str) -> Option<f32> {
    let text = text.trim();
    let split = text.find(|c: char| c.is_ascii_alphabetic())?;
    let factor = match &text[split..] {
        "B" => 1.0,
        "KiB" => 1024.0,
        "MiB" => 1024.0 * 1024.0,
        "GiB" => 1024.0 * 1024.0 * 1024.0,
        "TiB" => 1024.0 * 1024.0 * 1024.0 * 1024.0,
        _ => return None,
    };
    Some(text[..split].trim().parse::<f32>().ok()? * factor)
}

fn parse(text: &str) -> Option<Sample> {
    let mut numbers: HashMap<&str, Vec<f64>> = HashMap::new();
    let mut groups: HashMap<&str, &str> = HashMap::new();
    let mut sample = Sample::default();
    for line in text.lines() {
        let parts: Vec<&str> = line.split('|').collect();
        match parts[..] {
            ["name", name, stack, project, service] => {
                let group = [stack, project, service, name];
                groups.insert(name, group.into_iter().find(|g| !g.is_empty())?);
            }
            ["use", name, cpu, memory] => {
                let used = memory.split('/').next().and_then(bytes);
                let cpu = cpu.trim_end_matches('%').parse::<f32>().ok();
                if let (Some(cpu), Some(used), Some(group)) = (cpu, used, groups.get(name)) {
                    let total = sample.services.entry(group.to_string()).or_default();
                    total.0 += cpu;
                    total.1 += used;
                }
            }
            _ => {
                let mut words = line.split_whitespace();
                if let Some(key) = words.next() {
                    numbers.insert(key, words.filter_map(|w| w.parse().ok()).collect());
                }
            }
        }
    }
    let get = |key: &str, i: usize| numbers.get(key).and_then(|v| v.get(i)).copied();
    let grew = |a: &str, b: &str, i: usize| Some(get(b, i)? - get(a, i)?);
    let share = |used: f64, total: f64| {
        (total > 0.0).then(|| (100.0 * used / total).clamp(0.0, 100.0) as f32)
    };
    let total = grew("cpu1", "cpu2", 0)?;
    sample.cpu = share(total - grew("cpu1", "cpu2", 1)?, total)?;
    sample.memory = share(get("memory", 0)?, get("memory", 1)?)?;
    sample.disk = share(get("disk", 0)?, get("disk", 1)?)?;
    let seconds = grew("time1", "time2", 0)?.max(0.1);
    let rate = |i| grew("net1", "net2", i).map(|n| (n / seconds).max(0.0) as f32);
    sample.received = rate(0);
    sample.sent = rate(1);
    Some(sample)
}

struct Plan {
    server: String,
    org: String,
    /// The highest allowed CPU, memory and disk use in percent. Zero means no limit.
    limits: [i16; 3],
}

/// Counts up while something is wrong and down while it is not, and says when to tell someone.
fn judge(count: &mut i32, wrong: bool) -> Option<bool> {
    let told = *count >= 100;
    let streak = *count % 100;
    match (told, wrong) {
        (false, true) if streak + 1 >= PATIENCE => {
            *count = 100;
            Some(true)
        }
        (true, false) if streak + 1 >= PATIENCE => {
            *count = 0;
            Some(false)
        }
        (false, true) | (true, false) => {
            *count += 1;
            None
        }
        (true, true) => {
            *count = 100;
            None
        }
        (false, false) => {
            *count = 0;
            None
        }
    }
}

type Counts = Arc<Mutex<HashMap<(String, &'static str), i32>>>;

async fn save(app: &App, server: &str, s: &Sample) -> AppResult<()> {
    sqlx::query(
        "insert into opendeploy.load (server_id, cpu, memory, disk, received, sent) values ($1, $2, $3, $4, $5, $6)",
    )
    .bind(server)
    .bind(s.cpu)
    .bind(s.memory)
    .bind(s.disk)
    .bind(s.received)
    .bind(s.sent)
    .execute(&app.pool)
    .await?;
    let names: Vec<&String> = s.services.keys().collect();
    let cpu: Vec<f32> = s.services.values().map(|v| v.0).collect();
    let memory: Vec<f32> = s.services.values().map(|v| v.1).collect();
    sqlx::query(
        "insert into opendeploy.service_load (server_id, name, cpu, memory)
         select $1, * from unnest($2::text[], $3::real[], $4::real[])",
    )
    .bind(server)
    .bind(names)
    .bind(cpu)
    .bind(memory)
    .execute(&app.pool)
    .await?;
    Ok(())
}

async fn measure(app: App, plan: Plan, counts: Counts) {
    let actor = runs::timetable(plan.org.clone());
    let (view, result) = match servers::reach(&app, &actor, &plan.server).await {
        Ok((view, target)) => (view, target.root(SAMPLE).await.and_then(|o| o.ok())),
        Err(e) => return tracing::warn!("monitoring {}: {e:?}", plan.server),
    };
    let sample = result.map(|text| parse(&text));
    let tell = |what: &'static str, wrong: bool| {
        let mut counts = counts.lock().unwrap();
        judge(
            counts.entry((plan.server.clone(), what)).or_default(),
            wrong,
        )
    };
    let send = |title: String, good: bool, facts, detail: String| {
        let message = Message {
            title,
            good,
            facts,
            detail,
            kind: "server-threshold",
            path: format!("/servers/{}/monitoring", plan.server),
            link: None,
        };
        notify::send(&app, &plan.org, Event::Threshold, message);
    };
    let server = ("Server", "serverName", view.name.clone());
    let sample = match sample {
        Ok(Some(sample)) => sample,
        failed => {
            let reason = match failed {
                Err(e) => jobs::describe(e),
                _ => "The answer of the server could not be understood.".into(),
            };
            tracing::debug!("monitoring {}: {reason}", plan.server);
            if tell("reach", true) == Some(true) {
                let title = format!("{} cannot be reached", view.name);
                send(title, false, vec![server], reason);
            }
            return;
        }
    };
    if tell("reach", false) == Some(false) {
        let title = format!("{} can be reached again", view.name);
        send(title, true, vec![server.clone()], String::new());
    }
    for (what, value, limit) in [
        ("CPU", sample.cpu, plan.limits[0]),
        ("Memory", sample.memory, plan.limits[1]),
        ("Disk", sample.disk, plan.limits[2]),
    ] {
        let wrong = limit > 0 && value > f32::from(limit);
        let Some(bad) = tell(what, wrong) else {
            continue;
        };
        let state = if bad {
            "is too high"
        } else {
            "is back to normal"
        };
        let facts = vec![
            server.clone(),
            ("Measured", "value", format!("{value:.0}%")),
            ("Limit", "threshold", format!("{limit}%")),
        ];
        let title = format!("{what} use on {} {state}", view.name);
        send(title, !bad, facts, String::new());
    }
    if let Err(e) = save(&app, &plan.server, &sample).await {
        tracing::error!("monitoring {} could not be saved: {e:?}", plan.server);
    }
}

async fn plans(app: &App) -> AppResult<Vec<Plan>> {
    let rows = sqlx::query(
        r#"select m.server_id, coalesce(s."organizationId", (select id from organization order by created_at, id limit 1)), m.cpu, m.memory, m.disk
           from opendeploy.monitor m left join server s on s."serverId" = m.server_id
           where s."serverId" is not null or m.server_id = 'local'"#,
    )
    .fetch_all(&app.pool)
    .await?;
    Ok(rows
        .iter()
        .map(|r| Plan {
            server: r.get(0),
            org: r.get(1),
            limits: [r.get(2), r.get(3), r.get(4)],
        })
        .collect())
}

pub async fn watch(app: App) {
    let counts = Counts::default();
    let mut timer = tokio::time::interval(EVERY);
    timer.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    for round in 0u64.. {
        timer.tick().await;
        // A measurement ends within the interval because short commands are cut off before that.
        match plans(&app).await {
            Ok(plans) => {
                for plan in plans {
                    tokio::spawn(measure(app.clone(), plan, counts.clone()));
                }
            }
            Err(e) => tracing::error!("monitoring: {e:?}"),
        }
        if round % 60 == 0 {
            let old = sqlx::raw_sql(
                r#"delete from opendeploy.load where at < now() - interval '30 days'
                     or (server_id <> 'local' and not exists (select 1 from server where "serverId" = server_id));
                   delete from opendeploy.service_load where at < now() - interval '7 days';
                   delete from opendeploy.monitor where server_id <> 'local' and not exists (select 1 from server where "serverId" = server_id)"#,
            )
            .execute(&app.pool)
            .await;
            if let Err(e) = old {
                tracing::error!("old measurements could not be deleted: {e}");
            }
        }
    }
}

#[derive(Clone, Copy)]
pub enum Unit {
    Count,
    Percent,
    Bytes,
    Rate,
}

fn show_value(v: f32, unit: Unit) -> String {
    if let Unit::Count = unit {
        return format!("{v}");
    }
    if let Unit::Percent = unit {
        return if v < 10.0 {
            format!("{v:.1}%")
        } else {
            format!("{v:.0}%")
        };
    }
    let (mut v, mut size) = (v, "B");
    for next in ["KB", "MB", "GB", "TB"] {
        if v < 1000.0 {
            break;
        }
        (v, size) = (v / 1024.0, next);
    }
    let per = if let Unit::Rate = unit { "/s" } else { "" };
    let digits = usize::from(v < 10.0 && size != "B");
    format!("{v:.digits$} {size}{per}")
}

/// The next round number, so the axis ends on a value that is easy to read.
fn ceiling(max: f32, unit: Unit) -> f32 {
    let base = match unit {
        Unit::Percent | Unit::Count => 1.0,
        _ => 1024f32.powi((max.max(1.0).log2() / 10.0).floor() as i32),
    };
    let scaled = (max / base).max(1.0);
    let power = 10f32.powi(scaled.log10().floor() as i32);
    let step = [1.0, 2.0, 4.0, 5.0, 10.0]
        .into_iter()
        .find(|s| s * power >= scaled * 0.999)
        .unwrap_or(10.0);
    step * power * base
}

pub struct Chart<'a> {
    pub title: &'a str,
    pub unit: Unit,
    /// The top of the axis, or none to fit it to the data.
    pub top: Option<f32>,
    pub limit: Option<f32>,
    pub series: Vec<(&'a str, Vec<Option<f32>>)>,
}

const WIDTH: f32 = 600.0;
const HEIGHT: f32 = 120.0;

fn line(values: &[Option<f32>], top: f32) -> String {
    let step = WIDTH / (values.len().max(2) - 1) as f32;
    let mut path = String::new();
    let mut pen_down = false;
    for (i, value) in values.iter().enumerate() {
        let Some(v) = value else {
            pen_down = false;
            continue;
        };
        let (x, y) = (i as f32 * step, HEIGHT - HEIGHT * (v / top).clamp(0.0, 1.0));
        let command = if pen_down { 'L' } else { 'M' };
        path += &format!("{command}{x:.1} {y:.1}");
        // Without a neighbour a point has no line, so it gets a very short one to be visible.
        if !pen_down && values.get(i + 1).is_none_or(Option::is_none) {
            path += "h0.1";
        }
        pen_down = true;
    }
    path
}

pub fn chart(times: &[String], c: &Chart) -> Html {
    let max = c
        .series
        .iter()
        .flat_map(|s| &s.1)
        .flatten()
        .fold(0f32, |a, b| a.max(*b));
    let top = c.top.unwrap_or_else(|| ceiling(max, c.unit));
    let shown = |v: &Option<f32>| v.map_or("–".into(), |v| show_value(v, c.unit));
    let data = serde_json::json!({
        "times": times,
        "series": c.series.iter().map(|(name, values)| serde_json::json!({
            "name": name, "values": values.iter().map(shown).collect::<Vec<_>>()
        })).collect::<Vec<_>>(),
    });
    let last = |values: &[Option<f32>]| {
        values
            .iter()
            .rev()
            .flatten()
            .next()
            .map(|v| show_value(*v, c.unit))
    };
    html! {
        figure.chart data-chart=(data) {
            figcaption {
                strong { (c.title) }
                @for (i, (name, values)) in c.series.iter().enumerate() {
                    span {
                        @if c.series.len() > 1 { i class=(format!("key s{}", i + 1)) {} (name) " " }
                        "now " (last(values).unwrap_or("–".into()))
                    }
                }
                @if let Some(limit) = c.limit { span.muted { "limit " (show_value(limit, c.unit)) } }
            }
            div.plot tabindex="0" role="img" aria-label=(format!("{}, line chart. The values are in the table below.", c.title)) {
                span.high { (show_value(top, c.unit)) } span.middle { (show_value(top / 2.0, c.unit)) } span.bottom { "0" }
                svg viewBox=(format!("0 0 {WIDTH} {HEIGHT}")) preserveAspectRatio="none" aria-hidden="true" {
                    path.grid d=(format!("M0 0H{WIDTH}M0 {}H{WIDTH}M0 {HEIGHT}H{WIDTH}", HEIGHT / 2.0)) {}
                    @if let Some(limit) = c.limit { path.limit d=(format!("M0 {:.1}H{WIDTH}", HEIGHT - HEIGHT * limit / top)) {} }
                    @for (i, (_, values)) in c.series.iter().enumerate() { path class=(format!("s{}", i + 1)) d=(line(values, top)) {} }
                }
                div.cursor hidden {}
                div.tip hidden {}
            }
            div.times { span { (times.first().map_or("", String::as_str)) } span { (times.last().map_or("", String::as_str)) } }
        }
    }
}

const RANGES: [(i32, i32, &str); 4] = [
    (1, 60, "Last hour"),
    (24, 600, "Last day"),
    (168, 3600, "Last week"),
    (720, 14400, "Last month"),
];

#[derive(Deserialize)]
pub struct RangeQuery {
    #[serde(default)]
    hours: i32,
}

fn range(q: &RangeQuery) -> (i32, i32) {
    let found = RANGES.iter().find(|r| r.0 == q.hours).unwrap_or(&RANGES[0]);
    (found.0, found.1)
}

fn tabs(base: &str, hours: i32, longest: i32) -> Html {
    html! {
        nav.tabs aria-label="Time range" {
            @for (h, _, label) in RANGES.iter().filter(|r| r.0 <= longest) {
                a href=(format!("{base}?hours={h}")) aria-current=[(*h == hours).then_some("page")] { (label) }
            }
        }
    }
}

fn data_table(times: &[String], charts: &[Chart]) -> Html {
    let head: Vec<&str> = std::iter::once("Time (UTC)")
        .chain(charts.iter().flat_map(|c| c.series.iter().map(|s| s.0)))
        .collect();
    html! {
        details {
            summary { "All values as a table" }
            (ui::table(&head, html! {
                @for (i, time) in times.iter().enumerate().rev() {
                    tr { td { (time) } @for c in charts { @for (_, values) in &c.series {
                        td { (values[i].map_or("–".into(), |v| show_value(v, c.unit))) }
                    } } }
                }
            }))
        }
    }
}

/// Averages per time step, with empty steps kept so that gaps stay visible.
const STEPS: &str = "with step as (
  select generate_series(floor(extract(epoch from now()) / $2)::bigint - $3::bigint * 3600 / $2 + 1,
    floor(extract(epoch from now()) / $2)::bigint) as n)";

pub async fn server(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Query(q): Query<RangeQuery>,
) -> AppResult<Html> {
    let (view, _) = servers::open(&app, &actor, &id).await?;
    let limits: Option<(i16, i16, i16)> =
        sqlx::query_as("select cpu, memory, disk from opendeploy.monitor where server_id = $1")
            .bind(&id)
            .fetch_optional(&app.pool)
            .await?;
    let base = format!("/servers/{id}/monitoring");
    let form = |label: &str, l: (i16, i16, i16)| {
        html! {
            form method="post" action=(base) {
                p.muted { "A notification is sent after three minutes above a limit. 0 means no limit. "
                    a href="/notifications" { "Choose who is told" } }
                @for (name, text, value) in [("cpu", "CPU limit (percent)", l.0), ("memory", "Memory limit (percent)", l.1), ("disk", "Disk limit (percent)", l.2)] {
                    label { (text) input name=(name) type="number" min="0" max="100" required value=(value); }
                }
                button { (label) }
            }
        }
    };
    let Some(limits) = limits else {
        return Ok(ui::server_page(
            &actor,
            &view,
            "Monitoring",
            html! {
                p { "Measures CPU, memory, disk and network once a minute, for the server and for each service on it. Nothing is installed on the server." }
                (form("Turn on monitoring", (90, 90, 85)))
            },
        ));
    };
    let (hours, seconds) = range(&q);
    let rows = sqlx::query(sqlx::AssertSqlSafe(format!(
        "{STEPS} select to_char(to_timestamp(n * $2) at time zone 'utc', 'MM-DD HH24:MI'),
             avg(cpu)::real, avg(memory)::real, avg(disk)::real, avg(received)::real, avg(sent)::real
           from step left join opendeploy.load l on l.server_id = $1 and l.at > now() - make_interval(hours => $3 + 1)
             and floor(extract(epoch from l.at) / $2)::bigint = n
           group by n order by n"
    )))
    .bind(&id)
    .bind(seconds)
    .bind(hours)
    .fetch_all(&app.pool)
    .await?;
    let times: Vec<String> = rows.iter().map(|r| r.get(0)).collect();
    let column = |i: usize| -> Vec<Option<f32>> { rows.iter().map(|r| r.get(i)).collect() };
    let limit = |l: i16| (l > 0).then_some(f32::from(l));
    let percent = |title, i, l| Chart {
        title,
        unit: Unit::Percent,
        top: Some(100.0),
        limit: limit(l),
        series: vec![(title, column(i))],
    };
    let charts = [
        percent("CPU", 1, limits.0),
        percent("Memory", 2, limits.1),
        percent("Disk", 3, limits.2),
        Chart {
            title: "Network",
            unit: Unit::Rate,
            top: None,
            limit: None,
            series: vec![("Received", column(4)), ("Sent", column(5))],
        },
    ];
    let services = sqlx::query(
        "select name, cpu, memory from opendeploy.service_load where server_id = $1
           and at = (select max(at) from opendeploy.service_load where server_id = $1 and at > now() - interval '5 minutes')
         order by memory desc",
    )
    .bind(&id)
    .fetch_all(&app.pool)
    .await?;
    let empty = charts[0].series[0].1.iter().all(Option::is_none);
    Ok(ui::server_page(
        &actor,
        &view,
        "Monitoring",
        html! {
            (tabs(&base, hours, 720))
            @if empty { p.muted { "No measurements in this time yet. The first one takes about a minute." } }
            div.charts { @for c in &charts { (chart(&times, c)) } }
            p.muted { "Times are in UTC." }
            (data_table(&times, &charts))
            @if !services.is_empty() {
                h2 { "Services now" }
                (ui::table(&["Service", "CPU (100% is one core)", "Memory"], html! {
                    @for s in &services {
                        tr { td { (s.get::<String, _>(0)) } td { (show_value(s.get(1), Unit::Percent)) } td { (show_value(s.get(2), Unit::Bytes)) } }
                    }
                }))
            }
            h2 { "Limits" }
            (form("Save limits", limits))
            h2 { "Turn off" }
            (ui::action(&format!("{base}/delete"), "Turn off monitoring", Some("Turn off monitoring and delete its measurements?"), &[]))
        },
    ))
}

/// Measurements for the public API: of a server, or of one of its services when `name` is given.
pub async fn json(app: &App, server: &str, name: Option<&str>, hours: i32) -> AppResult<Value> {
    let (hours, seconds) = range(&RangeQuery { hours });
    let (table, columns) = match name {
        Some(_) => (
            "service_load",
            "'cpu', avg(cpu)::real, 'memoryBytes', avg(memory)::real",
        ),
        None => (
            "load",
            "'cpu', avg(cpu)::real, 'memory', avg(memory)::real, 'disk', avg(disk)::real,
             'receivedPerSecond', avg(received)::real, 'sentPerSecond', avg(sent)::real",
        ),
    };
    let of_name = name.map_or("$4::text is null", |_| "l.name = $4");
    Ok(sqlx::query_scalar(sqlx::AssertSqlSafe(format!(
        "select coalesce(jsonb_agg(x order by x->>'at'), '[]') from (
           select jsonb_build_object('at', to_timestamp(floor(extract(epoch from l.at) / $2) * $2), {columns}) as x
           from opendeploy.{table} l where l.server_id = $1 and {of_name} and l.at > now() - make_interval(hours => $3)
           group by floor(extract(epoch from l.at) / $2)) y"
    )))
    .bind(server)
    .bind(seconds)
    .bind(hours)
    .bind(name)
    .fetch_one(&app.pool)
    .await?)
}

#[derive(Deserialize)]
pub struct LimitInput {
    cpu: i16,
    memory: i16,
    disk: i16,
}

pub async fn save_limits(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(i): Form<LimitInput>,
) -> AppResult<Redirect> {
    servers::open(&app, &actor, &id).await?;
    if [i.cpu, i.memory, i.disk]
        .iter()
        .any(|l| !(0..=100).contains(l))
    {
        return bad("Enter limits from 0 to 100 percent.");
    }
    sqlx::query(
        "insert into opendeploy.monitor (server_id, cpu, memory, disk) values ($1, $2, $3, $4)
         on conflict (server_id) do update set cpu = $2, memory = $3, disk = $4",
    )
    .bind(&id)
    .bind(i.cpu)
    .bind(i.memory)
    .bind(i.disk)
    .execute(&app.pool)
    .await?;
    Ok(Redirect::to(&format!("/servers/{id}/monitoring")))
}

pub async fn clear(app: &App, server: &str) -> AppResult<()> {
    for sql in [
        "delete from opendeploy.load where server_id = $1",
        "delete from opendeploy.service_load where server_id = $1",
    ] {
        sqlx::query(sql).bind(server).execute(&app.pool).await?;
    }
    Ok(())
}

pub async fn turn_off(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
) -> AppResult<Redirect> {
    servers::open(&app, &actor, &id).await?;
    sqlx::query("delete from opendeploy.monitor where server_id = $1")
        .bind(&id)
        .execute(&app.pool)
        .await?;
    clear(&app, &id).await?;
    Ok(Redirect::to(&format!("/servers/{id}/monitoring")))
}

async fn service(
    app: &App,
    actor: &Actor,
    s: &swarm::Service,
    base: &str,
    q: &RangeQuery,
) -> AppResult<Html> {
    let on: bool =
        sqlx::query_scalar("select exists (select 1 from opendeploy.monitor where server_id = $1)")
            .bind(s.server_id())
            .fetch_one(&app.pool)
            .await?;
    let (hours, seconds) = range(q);
    let rows = sqlx::query(sqlx::AssertSqlSafe(format!(
        "{STEPS} select to_char(to_timestamp(n * $2) at time zone 'utc', 'MM-DD HH24:MI'), avg(cpu)::real, avg(memory)::real
           from step left join opendeploy.service_load l on l.server_id = $1 and l.name = $4 and l.at > now() - make_interval(hours => $3 + 1)
             and floor(extract(epoch from l.at) / $2)::bigint = n
           group by n order by n"
    )))
    .bind(s.server_id())
    .bind(seconds)
    .bind(hours)
    .bind(s.app_name()?)
    .fetch_all(&app.pool)
    .await?;
    let times: Vec<String> = rows.iter().map(|r| r.get(0)).collect();
    let column = |i: usize| -> Vec<Option<f32>> { rows.iter().map(|r| r.get(i)).collect() };
    let charts = [
        Chart {
            title: "CPU (100% is one core)",
            unit: Unit::Percent,
            top: None,
            limit: None,
            series: vec![("CPU", column(1))],
        },
        Chart {
            title: "Memory",
            unit: Unit::Bytes,
            top: None,
            limit: None,
            series: vec![("Memory", column(2))],
        },
    ];
    let empty = charts[0].series[0].1.iter().all(Option::is_none);
    Ok(ui::page(
        actor,
        &format!("{}: monitoring", s.name()),
        html! {
            p { a href=(base) { "Back" } }
            @if !on {
                p.muted { "Monitoring is off on this server. "
                    @if actor.is_admin() { a href=(format!("/servers/{}/monitoring", s.server_id())) { "Turn it on" } }
                    @else { "An owner or admin can turn it on." }
                }
            } @else {
                (tabs(&format!("{base}/monitoring"), hours, 168))
                @if empty { p.muted { "No measurements in this time. They exist while the service runs." } }
                div.charts { @for c in &charts { (chart(&times, c)) } }
                p.muted { "Times are in UTC." }
                (data_table(&times, &charts))
            }
        },
    ))
}

pub async fn application(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Query(q): Query<RangeQuery>,
) -> AppResult<Html> {
    let s = swarm::load(&app, &actor, "application", &id).await?;
    service(&app, &actor, &s, &format!("/applications/{id}"), &q).await
}

pub async fn compose_service(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Query(q): Query<RangeQuery>,
) -> AppResult<Html> {
    let s = compose::load(&app, &actor, &id).await?;
    service(&app, &actor, &s, &format!("/compose/{id}"), &q).await
}

pub async fn database(
    State(app): State<App>,
    actor: Actor,
    Path((kind, id)): Path<(String, String)>,
    Query(q): Query<RangeQuery>,
) -> AppResult<Html> {
    let table = runs::table(&kind)?;
    let s = swarm::load(&app, &actor, table, &id).await?;
    service(&app, &actor, &s, &format!("/databases/{kind}/{id}"), &q).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn samples_are_read() {
        let text = "cpu1 1000 800\ntime1 10.0\nnet1 100 1000\nname|shop.1.abc|||shop\nname|blog-web-1||blog|\nname|blog-db-1||blog|\n\
                    use|shop.1.abc|12.5%|1.5GiB / 4GiB\nuse|blog-web-1|1.0%|10MiB / 4GiB\nuse|blog-db-1|2.0%|5.5MiB / 4GiB\nuse|gone|--|-- / --\n\
                    cpu2 1200 950\ntime2 12.0\nnet2 300 5000\nmemory 250 1000\ndisk 90 100\n";
        let s = parse(text).unwrap();
        assert_eq!((s.cpu, s.memory, s.disk), (25.0, 25.0, 90.0));
        assert_eq!((s.received, s.sent), (Some(100.0), Some(2000.0)));
        assert_eq!(s.services["shop"], (12.5, 1.5 * 1024f32.powi(3)));
        assert_eq!(s.services["blog"], (3.0, 15.5 * 1024.0 * 1024.0));
        assert_eq!(s.services.len(), 2);
        assert_eq!(parse("cpu1 1 1\n"), None);
    }

    #[test]
    fn someone_is_told_once_per_problem() {
        let mut count = 0;
        let mut run = |states: &[bool]| {
            states
                .iter()
                .map(|w| judge(&mut count, *w))
                .collect::<Vec<_>>()
        };
        assert_eq!(
            run(&[true, true, false, true, true, true]),
            [None, None, None, None, None, Some(true)]
        );
        assert_eq!(
            run(&[true, false, false, true, false, false, false]),
            [None, None, None, None, None, None, Some(false)]
        );
        assert_eq!(run(&[false, true]), [None, None]);
    }

    #[test]
    fn charts_have_round_axes_and_gaps() {
        assert_eq!(ceiling(37.0, Unit::Percent), 40.0);
        assert_eq!(ceiling(0.0, Unit::Percent), 1.0);
        assert_eq!(
            show_value(ceiling(3.0e6, Unit::Bytes), Unit::Bytes),
            "4.0 MB"
        );
        assert_eq!(show_value(512.0, Unit::Rate), "512 B/s");
        assert_eq!(
            line(&[Some(0.0), Some(50.0), None, Some(100.0)], 100.0),
            "M0.0 120.0L200.0 60.0M600.0 0.0h0.1"
        );
    }
}
