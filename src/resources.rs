//! How much of a server a service may use and what its container starts.

use axum::Form;
use axum::extract::{Path, State};
use axum::response::Redirect;
use maud::{Html, html};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::App;
use crate::access::Actor;
use crate::api::Input;
use crate::databases::{self, Kind};
use crate::error::{AppResult, bad};
use crate::swarm::{self, Service};
use crate::util::is_image_ref;

const MB: i64 = 1024 * 1024;
const LARGEST: i64 = 16_777_216;

#[derive(Deserialize)]
pub struct ResourceInput {
    replicas: Option<i64>,
    image: Option<String>,
    memory: String,
    memory_kept: String,
    cpu: String,
    cpu_kept: String,
    command: String,
    args: String,
}

fn memory(text: &str) -> AppResult<Option<i64>> {
    match text.trim() {
        "" => Ok(None),
        t => match t.parse::<i64>() {
            Ok(mb) if (6..=LARGEST).contains(&mb) => Ok(Some(mb * MB)),
            _ => bad("Enter a number of megabytes that is at least 6."),
        },
    }
}

fn cores(text: &str) -> AppResult<Option<i64>> {
    match text.trim() {
        "" => Ok(None),
        t => match t.parse::<f64>() {
            Ok(n) if (0.01..=1024.0).contains(&n) => Ok(Some((n * 1e9).round() as i64)),
            _ => bad("Enter a number of cores such as 0.5 or 2."),
        },
    }
}

/// Docker would refuse the deployment much later.
fn check_amounts(columns: &Value) -> AppResult<()> {
    let amount = |c: &str| columns[c].as_str().and_then(|t| t.parse::<i64>().ok());
    for (limit, kept) in [
        ("memoryLimit", "memoryReservation"),
        ("cpuLimit", "cpuReservation"),
    ] {
        if let (Some(limit), Some(kept)) = (amount(limit), amount(kept))
            && kept > limit
        {
            return bad("A service cannot reserve more than its limit.");
        }
    }
    Ok(())
}

/// The first number of the tag of an official PostgreSQL image.
fn postgres_major(image: &str) -> Option<u32> {
    let (name, tag) = image.rsplit_once(':')?;
    let number: String = tag.chars().take_while(char::is_ascii_digit).collect();
    (name.rsplit('/').next() == Some("postgres")).then(|| number.parse().ok())?
}

fn check_image(kind: Kind, old: &str, new: &str) -> AppResult<()> {
    if !is_image_ref(new) {
        return bad("Enter a valid image name.");
    }
    if kind == Kind::Postgres
        && let (Some(old), Some(new)) = (postgres_major(old), postgres_major(new))
        && old != new
    {
        return bad(format!(
            "PostgreSQL {new} cannot read the data of PostgreSQL {old}. Create a new database with version {new} and restore a backup of this one there."
        ));
    }
    Ok(())
}

/// The fields for both kinds of services. `image` is given for databases.
pub fn form(s: &Service, action: &str, image: Option<&str>) -> Html {
    let megabytes = |column: &str| s.text(column).parse::<i64>().ok().map(|b| b / MB);
    let cpus = |column: &str| s.text(column).parse::<f64>().ok().map(|n| n / 1e9);
    let args = s.row["args"].as_array().map(Vec::as_slice);
    let args: Vec<_> = args
        .unwrap_or_default()
        .iter()
        .filter_map(Value::as_str)
        .collect();
    let confirm = image.map(|_| "Save and restart this database? A newer version may change its files so that the old version cannot read them anymore. Make a backup first when you change the image.");
    html! {
        h2 { "Resources" }
        form method="post" action=(action) data-confirm=[confirm] {
            @if let Some(image) = image {
                label { "Image" input name="image" value=(image) required autocapitalize="off"; }
            } @else {
                label { "Copies to run" input name="replicas" type="number" min="1" max="100" value=(s.number("replicas").unwrap_or(1)) required; }
            }
            label { "Memory limit in MB (empty for none)" input name="memory" type="number" min="6" value=[megabytes("memoryLimit")]; }
            label { "CPU limit in cores (empty for none)" input name="cpu" type="number" min="0.01" step="0.01" value=[cpus("cpuLimit")]; }
            details {
                summary { "Reserve resources, change the start command" }
                label { "Memory kept free for this service in MB" input name="memory_kept" type="number" min="6" value=[megabytes("memoryReservation")]; }
                label { "Cores kept free for this service" input name="cpu_kept" type="number" min="0.01" step="0.01" value=[cpus("cpuReservation")]; }
                p.muted { "It only starts on a server that has this much left." }
                label { "Start command (empty for the image's own)" input name="command" value=(s.text("command")) autocapitalize="off"; }
                label { "Arguments, one per line" textarea name="args" spellcheck="false" autocapitalize="off" { "\n" (args.join("\n")) } }
            }
            button { @if image.is_some() { "Save and redeploy" } @else { "Save resources" } }
        }
    }
}

fn columns(i: &ResourceInput) -> AppResult<Value> {
    let text = |n: Option<i64>| n.map(|n| n.to_string());
    let command = i.command.trim();
    let args: Vec<&str> = i
        .args
        .lines()
        .map(|l| l.trim_end_matches('\r'))
        .filter(|l| !l.is_empty())
        .collect();
    let columns = json!({
        "memoryLimit": text(memory(&i.memory)?), "memoryReservation": text(memory(&i.memory_kept)?),
        "cpuLimit": text(cores(&i.cpu)?), "cpuReservation": text(cores(&i.cpu_kept)?),
        "command": (!command.is_empty()).then_some(command), "args": (!args.is_empty()).then_some(args),
    });
    check_amounts(&columns)?;
    Ok(columns)
}

pub async fn save_application(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(i): Form<ResourceInput>,
) -> AppResult<Redirect> {
    swarm::load(&app, &actor, "application", &id).await?;
    let mut columns = columns(&i)?;
    columns["replicas"] = copies(i.replicas.unwrap_or(0))?;
    swarm::update(&app, "application", &id, &columns).await?;
    Ok(Redirect::to(&format!("/applications/{id}")))
}

fn copies(n: i64) -> AppResult<Value> {
    match n {
        1..=100 => Ok(n.into()),
        _ => bad("Choose between 1 and 100 copies."),
    }
}

pub async fn save_database(
    State(app): State<App>,
    actor: Actor,
    Path((kind, id)): Path<(String, String)>,
    Form(i): Form<ResourceInput>,
) -> AppResult<Redirect> {
    let table = Kind::parse(&kind)?;
    let s = swarm::load(&app, &actor, table.slug(), &id).await?;
    let mut columns = columns(&i)?;
    if let Some(image) = i.image.as_deref().map(str::trim) {
        check_image(table, databases::image(table, &s)?, image)?;
        columns["dockerImage"] = image.into();
    }
    swarm::update(&app, table.slug(), &id, &columns).await?;
    Ok(Redirect::to(
        &databases::redeploy(&app, &actor, &kind, &id).await?,
    ))
}

/// The columns that the public API may set directly, checked like the form.
pub fn given(table: &str, s: &Service, i: &Input) -> AppResult<Value> {
    let mut columns = json!({});
    for column in [
        "memoryLimit",
        "memoryReservation",
        "cpuLimit",
        "cpuReservation",
    ] {
        if !i.has(column) {
            columns[column] = s.row[column].clone();
            continue;
        }
        let text = i.text(column);
        let smallest = if column.starts_with("cpu") {
            10_000_000
        } else {
            6 * MB
        };
        columns[column] = match text.trim() {
            "" => Value::Null,
            t => match t.parse::<i64>() {
                Ok(n) if n >= smallest && n <= LARGEST * MB => n.to_string().into(),
                _ => {
                    return bad(format!(
                        "{column} must be at least {smallest}. Memory is counted in bytes and one core as 1000000000."
                    ));
                }
            },
        };
    }
    check_amounts(&columns)?;
    if let Some(columns) = columns.as_object_mut() {
        columns.retain(|c, _| i.has(c));
    }
    if i.has("command") {
        let command = i.text("command");
        columns["command"] = match command.trim() {
            "" => Value::Null,
            c => c.into(),
        };
    }
    if i.has("args") {
        let args = i.list("args")?;
        columns["args"] = (!args.is_empty()).then_some(args).into();
    }
    if i.has("replicas") && table == "application" {
        columns["replicas"] = copies(i.number("replicas", 1)?)?;
    }
    if i.has("dockerImage") {
        let image = i.text("dockerImage");
        let image = image.trim();
        match Kind::parse(table) {
            Ok(kind) => check_image(kind, databases::image(kind, s)?, image)?,
            Err(_) if !is_image_ref(image) => return bad("Enter a valid image name."),
            Err(_) => {}
        }
        columns["dockerImage"] = image.into();
    }
    Ok(columns)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn postgres_versions_do_not_mix() {
        for (old, new, fine) in [
            ("postgres:17", "postgres:17.2-alpine", true),
            ("postgres:17", "postgres:18", false),
            ("docker.io/library/postgres:16-alpine", "postgres:17", false),
            ("postgres:16", "postgis/postgis:17-3.5", true),
            ("postgres:17", "bad image", false),
        ] {
            assert_eq!(
                check_image(Kind::Postgres, old, new).is_ok(),
                fine,
                "{old} {new}"
            );
        }
        assert!(check_image(Kind::Redis, "redis:7", "redis:8").is_ok());
    }

    #[test]
    fn reservations_stay_below_limits() {
        let input = |memory: &str, kept: &str| ResourceInput {
            replicas: None,
            image: None,
            memory: memory.into(),
            memory_kept: kept.into(),
            cpu: "0.5".into(),
            cpu_kept: String::new(),
            command: String::new(),
            args: "--a\r\nb c\n\n".into(),
        };
        let c = columns(&input("100", "50")).unwrap();
        assert_eq!(c["memoryLimit"], (100 * MB).to_string());
        assert_eq!(c["cpuLimit"], "500000000");
        assert_eq!(c["args"], json!(["--a", "b c"]));
        assert_eq!(c["command"], Value::Null);
        assert!(columns(&input("50", "100")).is_err());
        assert!(columns(&input("5", "")).is_err());
        assert!(columns(&input("", "100")).is_ok());
    }
}
