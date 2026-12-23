//! The settings of a service that go straight to Docker Swarm. Whatever stays empty follows the
//! defaults in `swarm::spec`.

pub mod api;

use std::collections::HashMap;

use axum::Form;
use axum::extract::{Path, State};
use axum::response::Redirect;
use maud::{Html, html};
use serde_json::{Map, Value, json};

use crate::App;
use crate::access::Actor;
use crate::compose_file::SHARED;
use crate::databases::Kind;
use crate::error::{AppResult, bad};
use crate::networks;
use crate::swarm::{self, Service};
use crate::ui;
use crate::util::is_docker_name;

const SECOND: f64 = 1e9;

type Input = HashMap<String, String>;

fn show_seconds(value: &Value) -> Option<String> {
    value.as_f64().map(|v| (v / SECOND).to_string())
}

fn lines(value: &Value, line: impl Fn(&Value) -> String) -> String {
    let list = value.as_array().map(Vec::as_slice).unwrap_or_default();
    list.iter().map(line).collect::<Vec<_>>().join("\n")
}

/// Docker's list form of a check, shortened to the command when a shell runs it.
fn show_test(test: &Value) -> String {
    match networks::strings(test).as_slice() {
        [] => String::new(),
        ["NONE"] => "none".into(),
        ["CMD-SHELL", command] => (*command).into(),
        _ => test.to_string(),
    }
}

fn show_port(p: &Value) -> String {
    format!(
        "{}:{}/{} {}",
        p["PublishedPort"].as_i64().unwrap_or(0),
        p["TargetPort"].as_i64().unwrap_or(0),
        p["Protocol"].as_str().unwrap_or("tcp"),
        p["PublishMode"].as_str().unwrap_or("host")
    )
}

fn show_network(n: &Value) -> String {
    let mut words = vec![n["Target"].as_str().unwrap_or("")];
    words.extend(networks::strings(&n["Aliases"]));
    words.join(" ")
}

fn show_labels(labels: &Value) -> String {
    let labels = labels.as_object().into_iter().flatten();
    labels
        .map(|(k, v)| format!("{k}={}", v.as_str().unwrap_or("")))
        .collect::<Vec<_>>()
        .join("\n")
}

/// Modes that this form cannot build, such as jobs, stay as they were saved.
fn mode_name(mode: &Value) -> &'static str {
    match mode {
        Value::Null => "copies",
        m if *m == json!({"Global": {}}) => "global",
        _ => "saved",
    }
}

fn form(s: &Service, action: &str) -> Html {
    let row = &s.row;
    let number = |name: &str, label: &str, value: Option<String>| {
        html! { label { (label) input name=(name) type="number" min="0" step="any" value=[value]; } }
    };
    let whole = |v: &Value| v.as_f64().map(|v| v.to_string());
    let area = |name: &str, label: &str, value: String| {
        html! { label { (label) textarea name=(name) spellcheck="false" autocapitalize="off" { "\n" (value) } } }
    };
    let choice = |name: &str, label: &str, options: &[(&str, &str)], current: &str| {
        html! { label { (label) select name=(name) {
            @for (value, text) in options { option value=(value) selected[*value == current] { (text) } }
        } } }
    };
    let update = |key: &str, column: &str, title: &str, note: &str| {
        let u = &row[column];
        let text = |field: &str| u[field].as_str().unwrap_or("").to_string();
        let mut failure = vec![
            ("", "Default"),
            ("pause", "Stop there"),
            ("continue", "Go on"),
        ];
        if key == "update" {
            failure.push(("rollback", "Go back to the old version"));
        }
        let name = |field: &str| format!("{key}_{field}");
        html! {
            h2 { (title) }
            p.muted { (note) }
            (choice(&name("order"), "Order", &[("", "Default"), ("start-first", "Start the new container first"), ("stop-first", "Stop the old container first")], &text("Order")))
            (number(&name("parallelism"), "Containers replaced at the same time (0 for all)", whole(&u["Parallelism"])))
            (number(&name("delay"), "Seconds between them", show_seconds(&u["Delay"])))
            (choice(&name("failure"), "If a new container fails", &failure, &text("FailureAction")))
            (number(&name("monitor"), "Seconds to watch each new container for failures", show_seconds(&u["Monitor"])))
            (number(&name("ratio"), "Share of containers that may fail, from 0 to 1", whole(&u["MaxFailureRatio"])))
        }
    };
    let (health, restart, place) = (
        &row["healthCheckSwarm"],
        &row["restartPolicySwarm"],
        &row["placementSwarm"],
    );
    let mode = &row["modeSwarm"];
    let endpoint = &row["endpointSpecSwarm"];
    html! {
        form method="post" action=(action) {
            h2 { "Health check" }
            p.muted { "Docker runs this command inside the container and replaces the container when it keeps failing." }
            label { "Command (empty for the image's own, none to turn it off)" input name="health" value=(show_test(&health["Test"])) placeholder="curl -f http://localhost:3000/health" autocapitalize="off"; }
            (number("health_interval", "Seconds between checks", show_seconds(&health["Interval"])))
            (number("health_timeout", "Seconds until a check counts as failed", show_seconds(&health["Timeout"])))
            (number("health_start", "Seconds for the application to start", show_seconds(&health["StartPeriod"])))
            (number("health_retries", "Failures in a row until the container is replaced", whole(&health["Retries"])))

            h2 { "Restarts" }
            (choice("restart", "Restart the container", &[("", "Default"), ("any", "Always"), ("on-failure", "Only after an error"), ("none", "Never")], restart["Condition"].as_str().unwrap_or("")))
            (number("restart_delay", "Seconds before a restart", show_seconds(&restart["Delay"])))
            (number("restart_attempts", "Restarts at most", whole(&restart["MaxAttempts"])))
            (number("restart_window", "Seconds in which those restarts are counted", show_seconds(&restart["Window"])))
            (number("grace", "Seconds to shut down before the container is killed", show_seconds(&row["stopGracePeriodSwarm"])))

            (update("update", "updateConfigSwarm", "Updates", "How a new version replaces the old one."))
            (update("rollback", "rollbackConfigSwarm", "Going back", "How the old version returns when an update fails."))

            h2 { "Servers of the Swarm" }
            label { "Containers" select name="mode" {
                option value="copies" selected[mode_name(mode) == "copies"] { "As many as set under Copies to run" }
                option value="global" selected[mode_name(mode) == "global"] { "One on every server" }
                @if mode_name(mode) == "saved" { option value="saved" selected { "As saved: " (mode) } }
            } }
            (area("constraints", "Conditions for a server, one per line, such as node.role==worker", lines(&place["Constraints"], |v| v.as_str().unwrap_or("").into())))
            (area("spread", "Spread evenly over, one per line, such as node.labels.zone", lines(&place["Preferences"], |v| v["Spread"]["SpreadDescriptor"].as_str().unwrap_or("").into())))
            (area("platforms", "Platforms, one per line, such as linux/amd64", lines(&place["Platforms"], |v| format!("{}/{}", v["OS"].as_str().unwrap_or(""), v["Architecture"].as_str().unwrap_or("")))))
            (number("max_per_node", "Containers per server at most", whole(&place["MaxReplicas"])))
            p.muted { "Services with storage normally run only on this server. Conditions entered here replace that rule, so the storage could then be missing on another server." }

            h2 { "Network" }
            (choice("endpoint", "Other services reach this one through", &[("", "Default"), ("vip", "One shared address (vip)"), ("dnsrr", "The addresses of its containers (dnsrr)")], endpoint["Mode"].as_str().unwrap_or("")))
            (area("ports", "Public ports in place of those on the page of the service, one per line, such as 8080:80/tcp host", lines(&endpoint["Ports"], show_port)))
            (area("networks", "Networks in place of those on the page of the service, one per line, with extra names for this service behind each", lines(&row["networkSwarm"], show_network)))
            p.muted { "A public port is open to the whole internet, and ufw does not filter it." }

            h2 { "Labels and limits" }
            (area("labels", "Labels of the containers, one name=value per line", show_labels(&row["labelsSwarm"])))
            @if row.get("ulimitsSwarm").is_some() {
                (area("ulimits", "Limits of the processes, one per line, such as nofile=1024:65535 (-1 for none)", lines(&row["ulimitsSwarm"],
                    |u| format!("{}={}:{}", u["Name"].as_str().unwrap_or(""), u["Soft"], u["Hard"]))))
            }
            button { "Save Swarm settings" }
        }
        p.muted { "They take effect with the next deployment." }
    }
}

fn get<'a>(i: &'a Input, name: &str) -> &'a str {
    i.get(name).map_or("", |v| v.trim())
}

fn rows<'a>(i: &'a Input, name: &str) -> impl Iterator<Item = &'a str> {
    get(i, name)
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
}

fn number(i: &Input, name: &str) -> AppResult<Option<f64>> {
    match get(i, name) {
        "" => Ok(None),
        t => match t.parse::<f64>() {
            Ok(n) if (0.0..=1e9).contains(&n) => Ok(Some(n)),
            _ => bad(format!("{t} is not a valid number.")),
        },
    }
}

fn whole(i: &Input, name: &str) -> AppResult<Option<i64>> {
    match number(i, name)? {
        Some(n) if n.fract() != 0.0 => bad(format!("{n} must be a whole number.")),
        n => Ok(n.map(|n| n as i64)),
    }
}

fn seconds(i: &Input, name: &str) -> AppResult<Option<i64>> {
    let time = number(i, name)?.map(|n| (n * SECOND).round() as i64);
    // Docker refuses shorter times, and 0 means its default.
    if time.is_some_and(|t| t > 0 && t < 1_000_000) {
        return bad("The shortest time is 0.001 seconds.");
    }
    Ok(time)
}

fn one_of(i: &Input, name: &str, options: &[&str]) -> AppResult<Option<String>> {
    match get(i, name) {
        "" => Ok(None),
        t if options.contains(&t) => Ok(Some(t.into())),
        t => bad(format!("{t} is not one of the choices.")),
    }
}

/// An object with the fields that were filled in, or null if none was.
fn object<const N: usize>(fields: [(&str, Value); N]) -> Value {
    let map: Map<String, Value> = fields
        .into_iter()
        .filter(|(_, v)| !v.is_null())
        .map(|(k, v)| (k.into(), v))
        .collect();
    if map.is_empty() {
        Value::Null
    } else {
        map.into()
    }
}

fn list(values: Vec<Value>) -> Value {
    if values.is_empty() {
        Value::Null
    } else {
        values.into()
    }
}

fn read_test(text: &str) -> AppResult<Value> {
    Ok(match text {
        "" => Value::Null,
        "none" => json!(["NONE"]),
        t if t.starts_with('[') => match serde_json::from_str::<Vec<String>>(t) {
            Ok(parts)
                if parts.len() > 1
                    && matches!(parts[0].as_str(), "CMD" | "CMD-SHELL")
                    && (parts[0] == "CMD" || parts.len() == 2) =>
            {
                json!(parts)
            }
            _ => return bad("Enter the health check as a command, or as [\"CMD\", \"program\"]."),
        },
        t => json!(["CMD-SHELL", t]),
    })
}

fn read_update(i: &Input, key: &str, default_order: &str) -> AppResult<Value> {
    let name = |field: &str| format!("{key}_{field}");
    let actions: &[&str] = match key {
        "update" => &["pause", "continue", "rollback"],
        _ => &["pause", "continue"],
    };
    let ratio = number(i, &name("ratio"))?;
    if ratio.is_some_and(|r| r > 1.0) {
        return bad("The share of containers that may fail is a number from 0 to 1.");
    }
    let mut update = object([
        ("Parallelism", json!(whole(i, &name("parallelism"))?)),
        ("Delay", json!(seconds(i, &name("delay"))?)),
        (
            "FailureAction",
            json!(one_of(i, &name("failure"), actions)?),
        ),
        ("Monitor", json!(seconds(i, &name("monitor"))?)),
        ("MaxFailureRatio", json!(ratio)),
        (
            "Order",
            json!(one_of(i, &name("order"), &["start-first", "stop-first"])?),
        ),
    ]);
    // The TypeScript build refuses rows without these two.
    if let Some(update) = update.as_object_mut() {
        update.entry("Parallelism").or_insert(json!(1));
        update.entry("Order").or_insert(json!(default_order));
    }
    Ok(update)
}

fn read_port(line: &str) -> Option<Value> {
    let (ports, mode) = line.split_once(' ').unwrap_or((line, "host"));
    let (ports, protocol) = ports.split_once('/').unwrap_or((ports, "tcp"));
    let (public, inside) = ports.split_once(':')?;
    let port = |p: &str| p.parse::<u16>().ok().filter(|p| *p > 0);
    if !["host", "ingress"].contains(&mode.trim()) || !["tcp", "udp", "sctp"].contains(&protocol) {
        return None;
    }
    Some(json!({
        "Protocol": protocol, "TargetPort": port(inside)?, "PublishedPort": port(public)?, "PublishMode": mode.trim(),
    }))
}

fn read_ulimit(line: &str) -> Option<Value> {
    let (name, limits) = line.split_once('=')?;
    let (soft, hard) = limits.split_once(':').unwrap_or((limits, limits));
    let limit = |l: &str| l.trim().parse::<i64>().ok().filter(|l| *l >= -1);
    let (soft, hard) = (limit(soft)?, limit(hard)?);
    let name = name.trim();
    if name.is_empty()
        || !name.chars().all(|c| c.is_ascii_lowercase())
        || hard != -1 && (soft > hard || soft == -1)
    {
        return None;
    }
    Some(json!({"Name": name, "Soft": soft, "Hard": hard}))
}

/// `known` are the networks this service may join.
fn read(i: &Input, row: &Value, known: &[String], stateful: bool) -> AppResult<Value> {
    let every = |name: &str, parse: fn(&str) -> Option<Value>, example: &str| {
        rows(i, name)
            .map(|line| match parse(line) {
                Some(value) => Ok(value),
                None => bad(format!("{line} is not valid. Write it like {example}.")),
            })
            .collect::<AppResult<Vec<_>>>()
            .map(list)
    };
    let constraints = every(
        "constraints",
        |l| (l.contains("==") || l.contains("!=")).then(|| l.into()),
        "node.role==worker",
    )?;
    let spread = every(
        "spread",
        |l| {
            (l.starts_with("node.labels.") || l.starts_with("engine.labels."))
                .then(|| json!({"Spread": {"SpreadDescriptor": l}}))
        },
        "node.labels.zone",
    )?;
    let platforms = every(
        "platforms",
        |l| {
            let (os, arch) = l.split_once('/')?;
            (is_docker_name(os) && is_docker_name(arch))
                .then(|| json!({"OS": os, "Architecture": arch}))
        },
        "linux/amd64",
    )?;
    let ports = every("ports", read_port, "8080:80/tcp host")?;
    let endpoint = one_of(i, "endpoint", &["vip", "dnsrr"])?;
    let shared_port = ports
        .as_array()
        .is_some_and(|p| p.iter().any(|p| p["PublishMode"] == "ingress"));
    if shared_port && (endpoint.as_deref() == Some("dnsrr") || endpoint.is_none() && stateful) {
        return bad("Docker allows ingress ports only with one shared address (vip).");
    }

    let mut labels = Map::new();
    for line in rows(i, "labels") {
        match line.split_once('=') {
            Some((name, value)) if !name.trim().is_empty() => {
                labels.insert(name.trim().into(), value.into());
            }
            _ => return bad(format!("{line} is not valid. Write it like name=value.")),
        }
    }

    let saved = row["networkSwarm"].as_array().cloned().unwrap_or_default();
    let mut joined = vec![];
    for line in rows(i, "networks") {
        let mut words = line.split_whitespace();
        let target = words.next().unwrap_or("");
        let old = saved.iter().find(|n| n["Target"] == target);
        if old.is_none() && !known.iter().any(|n| n == target) {
            return bad(format!(
                "There is no overlay network {target} in the list of this server."
            ));
        }
        let aliases: Vec<&str> = words.collect();
        if !aliases.iter().all(|a| is_docker_name(a)) {
            return bad(format!("One of the names behind {target} is not valid."));
        }
        let mut network = object([
            ("Target", target.into()),
            (
                "Aliases",
                list(aliases.into_iter().map(Value::from).collect()),
            ),
        ]);
        if let Some(options) = old.map(|n| &n["DriverOpts"]).filter(|o| !o.is_null()) {
            network["DriverOpts"] = options.clone();
        }
        joined.push(network);
    }

    let mode = match get(i, "mode") {
        "copies" => Value::Null,
        "global" if stateful => {
            return bad("A database must run only once, because its copies would not share data.");
        }
        "global" => json!({"Global": {}}),
        "saved" => row["modeSwarm"].clone(),
        _ => return bad("Choose how many containers run."),
    };
    let mut columns = json!({
        "healthCheckSwarm": object([
            ("Test", read_test(get(i, "health"))?),
            ("Interval", json!(seconds(i, "health_interval")?)),
            ("Timeout", json!(seconds(i, "health_timeout")?)),
            ("StartPeriod", json!(seconds(i, "health_start")?)),
            ("Retries", json!(whole(i, "health_retries")?)),
        ]),
        "restartPolicySwarm": object([
            ("Condition", json!(one_of(i, "restart", &["any", "on-failure", "none"])?)),
            ("Delay", json!(seconds(i, "restart_delay")?)),
            ("MaxAttempts", json!(whole(i, "restart_attempts")?)),
            ("Window", json!(seconds(i, "restart_window")?)),
        ]),
        "stopGracePeriodSwarm": seconds(i, "grace")?,
        "updateConfigSwarm": read_update(i, "update", if stateful { "stop-first" } else { "start-first" })?,
        "rollbackConfigSwarm": read_update(i, "rollback", if stateful { "stop-first" } else { "start-first" })?,
        "modeSwarm": mode,
        "placementSwarm": object([
            ("Constraints", constraints),
            ("Preferences", spread),
            ("Platforms", platforms),
            ("MaxReplicas", json!(whole(i, "max_per_node")?)),
        ]),
        "endpointSpecSwarm": object([("Mode", json!(endpoint)), ("Ports", ports)]),
        "networkSwarm": list(joined),
        "labelsSwarm": if labels.is_empty() { Value::Null } else { labels.into() },
    });
    if stateful && columns["updateConfigSwarm"]["Order"] == "start-first" {
        return bad(
            "A database must stop before its new version starts, or both write to the same files.",
        );
    }
    if row.get("ulimitsSwarm").is_some() {
        columns["ulimitsSwarm"] = every("ulimits", read_ulimit, "nofile=1024:65535")?;
    }
    Ok(columns)
}

async fn page(
    app: &App,
    actor: &Actor,
    table: &'static str,
    id: &str,
    base: &str,
) -> AppResult<Html> {
    let s = swarm::load(app, actor, table, id).await?;
    Ok(ui::page(
        actor,
        &format!("Swarm settings of {}", s.name()),
        html! {
            p { a href=(base) { "Back to " (s.name()) } }
            p { "Empty fields keep the defaults, which suit most services." }
            (form(&s, &format!("{base}/swarm")))
        },
    ))
}

async fn known_networks(app: &App, s: &Service) -> AppResult<Vec<String>> {
    let networks = networks::of_server(app, &s.organization_id, s.server_id()).await?;
    let known = networks::for_swarm(&networks);
    let mut names: Vec<String> = known.iter().map(|n| n.name.clone()).collect();
    names.push(SHARED.into());
    Ok(names)
}

async fn save(app: &App, actor: &Actor, table: &'static str, id: &str, i: &Input) -> AppResult<()> {
    let s = swarm::load(app, actor, table, id).await?;
    let known = known_networks(app, &s).await?;
    let columns = read(i, &s.row, &known, table != "application")?;
    swarm::update(app, table, id, &columns).await
}

pub async fn application(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
) -> AppResult<Html> {
    page(
        &app,
        &actor,
        "application",
        &id,
        &format!("/applications/{id}"),
    )
    .await
}

pub async fn save_application(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(i): Form<Input>,
) -> AppResult<Redirect> {
    save(&app, &actor, "application", &id, &i).await?;
    Ok(Redirect::to(&format!("/applications/{id}")))
}

pub async fn database(
    State(app): State<App>,
    actor: Actor,
    Path((kind, id)): Path<(String, String)>,
) -> AppResult<Html> {
    let table = Kind::parse(&kind)?.slug();
    page(&app, &actor, table, &id, &format!("/databases/{kind}/{id}")).await
}

pub async fn save_database(
    State(app): State<App>,
    actor: Actor,
    Path((kind, id)): Path<(String, String)>,
    Form(i): Form<Input>,
) -> AppResult<Redirect> {
    save(&app, &actor, Kind::parse(&kind)?.slug(), &id, &i).await?;
    Ok(Redirect::to(&format!("/databases/{kind}/{id}")))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn input(fields: &[(&str, &str)]) -> Input {
        let mut i: Input = fields
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect();
        i.entry("mode".into()).or_insert("copies".into());
        i
    }

    fn result(fields: &[(&str, &str)], stateful: bool) -> AppResult<Value> {
        let row = json!({"ulimitsSwarm": null});
        read(&input(fields), &row, &[SHARED.into()], stateful)
    }

    #[test]
    fn an_empty_form_clears_everything() {
        let columns = result(&[], false).unwrap();
        assert!(columns.as_object().unwrap().values().all(Value::is_null));
    }

    #[test]
    fn values_reach_docker_in_its_own_units() {
        let c = result(
            &[
                ("health", "curl -f http://localhost"),
                ("health_interval", "1.5"),
                ("grace", "10"),
                ("update_delay", "2"),
                ("constraints", "node.role==worker\n"),
                ("ports", "8080:80\n53:53/udp ingress"),
                ("networks", "dokploy-network api web"),
                ("labels", "a=b=c"),
                ("ulimits", "nofile=1024:65535"),
            ],
            false,
        )
        .unwrap();
        assert_eq!(
            c["healthCheckSwarm"],
            json!({"Test": ["CMD-SHELL", "curl -f http://localhost"], "Interval": 1_500_000_000_i64})
        );
        assert_eq!(c["stopGracePeriodSwarm"], 10_000_000_000_i64);
        assert_eq!(
            c["updateConfigSwarm"],
            json!({"Delay": 2_000_000_000_i64, "Parallelism": 1, "Order": "start-first"})
        );
        assert_eq!(c["endpointSpecSwarm"]["Ports"][1]["PublishMode"], "ingress");
        assert_eq!(
            c["networkSwarm"],
            json!([{"Target": SHARED, "Aliases": ["api", "web"]}])
        );
        assert_eq!(c["labelsSwarm"], json!({"a": "b=c"}));
        assert_eq!(c["ulimitsSwarm"][0]["Hard"], 65535);
    }

    #[test]
    fn what_was_saved_is_shown_as_it_was_typed() {
        for text in ["", "none", "curl x", r#"["CMD","a","b c"]"#] {
            assert_eq!(show_test(&read_test(text).unwrap()), text);
        }
        for text in ["8080:80/tcp host", "53:53/udp ingress"] {
            assert_eq!(show_port(&read_port(text).unwrap()), text);
        }
    }

    #[test]
    fn mistakes_are_refused() {
        for wrong in [
            ("health", "[\"X\"]"),
            ("health_interval", "-1"),
            ("health_retries", "1.5"),
            ("update_ratio", "2"),
            ("rollback_failure", "rollback"),
            ("constraints", "worker"),
            ("ports", "80"),
            ("ports", "1:2/x"),
            ("networks", "other"),
            ("networks", "dokploy-network -x"),
            ("labels", "a"),
            ("ulimits", "nofile=5:1"),
            ("mode", "x"),
        ] {
            assert!(result(&[wrong], false).is_err(), "{wrong:?}");
        }
        for risky in [
            ("mode", "global"),
            ("update_order", "start-first"),
            ("ports", "1:2 ingress"),
        ] {
            assert!(result(&[risky], true).is_err(), "{risky:?}");
            assert!(result(&[risky], false).is_ok(), "{risky:?}");
        }
    }
}
