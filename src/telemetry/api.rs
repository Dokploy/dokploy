//! The monitoring services in the public API.

use super::*;
use crate::api::{Input, Operation, done, get, post, started};

pub const OPERATIONS: &[Operation] = &[
    get(
        "telemetryProvider.all",
        "/telemetry",
        "",
        "Services that logs and load go to, without their keys",
    ),
    get(
        "telemetryProvider.one",
        "/telemetry",
        "telemetryProviderId!",
        "One service, without its keys",
    ),
    get(
        "telemetryProvider.availableTypes",
        "/telemetry",
        "",
        "Kinds of services and their fields",
    ),
    post(
        "telemetryProvider.create",
        "/telemetry",
        "name! providerType! signals! endpoint apiKey apiSecret extraConfig enabled",
        "Add a service. signals is a list with logs, metrics or both",
    ),
    post(
        "telemetryProvider.update",
        "/telemetry",
        "telemetryProviderId! name providerType signals endpoint apiKey apiSecret extraConfig enabled",
        "Change a service. Keys that are left out stay",
    ),
    post(
        "telemetryProvider.remove",
        "/telemetry",
        "telemetryProviderId!",
        "Forget a service, and stop sending to it",
    ),
    post(
        "telemetryProvider.testConnection",
        "/telemetry",
        "name providerType! signals! endpoint apiKey apiSecret extraConfig",
        "Try new keys",
    ),
    post(
        "telemetryProvider.testConnectionById",
        "/telemetry",
        "telemetryProviderId!",
        "Try a saved service",
    ),
    get(
        "telemetryProvider.serverStatus",
        "/telemetry",
        "",
        "What every server sends to",
    ),
    post(
        "telemetryProvider.deployOnServer",
        "/telemetry",
        "providerIds! serverId",
        "Choose the services that a server sends to",
    ),
    post(
        "telemetryProvider.removeOnServer",
        "/telemetry",
        "serverId",
        "Stop sending from a server",
    ),
];

const COLUMNS: [&str; 3] = ["endpoint", "apiKey", "apiSecret"];

fn every_field(kind: &Kind) -> impl Iterator<Item = &'static Field> {
    kind.fields.iter().chain(kind.logs).chain(kind.metrics)
}

fn shown(p: &Provider) -> Value {
    let mut extra = p.config.clone();
    let hidden = |key: &String| {
        COLUMNS.contains(&key.as_str()) || every_field(p.kind).any(|f| f.secret && f.key == *key)
    };
    extra.retain(|key, value| !hidden(key) && *value != "");
    let open = |key: &str| {
        let public = every_field(p.kind).any(|f| f.key == key && !f.secret);
        Some(p.get(key)).filter(|v| public && !v.is_empty())
    };
    json!({
        "telemetryProviderId": p.id, "name": p.name, "providerType": p.kind.id,
        "signals": p.signals, "enabled": p.enabled, "endpoint": open("endpoint"),
        "extraConfig": extra,
    })
}

/// The form of the page. What the caller leaves out keeps its stored value.
fn pairs(i: &Input, old: Option<&Provider>) -> AppResult<Pairs> {
    let id = match (i.text("providerType"), old) {
        (id, Some(old)) if id.is_empty() => old.kind.id.to_string(),
        (id, _) => id,
    };
    let signals = match old {
        Some(old) if !i.has("signals") => old.signals.clone(),
        _ => i.list("signals")?,
    };
    let enabled = match i.has("enabled") {
        true => i.flag("enabled"),
        false => old.is_none_or(|o| o.enabled),
    };
    let name = match (i.text("name"), old) {
        (name, Some(old)) if name.is_empty() => old.name.clone(),
        (name, _) => name,
    };
    let mut form = vec![("name".into(), name), ("kind".into(), id.clone())];
    form.extend(signals.into_iter().map(|s| (s, "on".into())));
    if enabled {
        form.push(("enabled".into(), "on".into()));
    }
    let extra = i.object("extraConfig");
    for f in KINDS.iter().filter(|k| k.id == id).flat_map(every_field) {
        let given = match COLUMNS.contains(&f.key) {
            true => i.object(f.key),
            false => extra[f.key].clone(),
        };
        let value = match (given, old) {
            (Value::Null, Some(old)) if !f.secret => old.get(f.key).into(),
            (Value::Null, _) => String::new(),
            (Value::String(s), _) => s,
            (other, _) => other.to_string(),
        };
        form.push((f.key.into(), value));
    }
    Ok(form)
}

/// The answer after a change, with the job that brings it to the servers, if any uses it.
fn applied(to: Redirect) -> Value {
    match to.location().starts_with("/jobs/") {
        true => started(to),
        false => done(),
    }
}

pub async fn run(app: App, actor: Actor, action: &str, id: String, i: Input) -> AppResult<Value> {
    let org = actor.org_id.clone();
    let state = State(app.clone());
    match action {
        "all" => Ok(all(&app, &org).await?.iter().map(shown).collect()),
        "availableTypes" => Ok(KINDS
            .iter()
            .map(|k| {
                let fields: Vec<_> = every_field(k)
                    .map(|f| json!({"key": f.key, "label": f.label, "secret": f.secret, "required": f.required}))
                    .collect();
                let signals: Vec<_> = k.signals.iter().map(|s| s.id()).collect();
                json!({"type": k.id, "label": k.name, "signals": signals, "credentialFields": fields})
            })
            .collect()),
        "create" => {
            let new = read_input(&pairs(&i, None)?, None)?;
            save(&app, &actor, &new).await?;
            Ok(shown(&new))
        }
        "testConnection" => {
            let mut form = pairs(&i, None)?;
            form[0].1 = "test".into();
            read_input(&form, None)?.test().await?;
            Ok(done())
        }
        "serverStatus" => {
            let mut out = Vec::new();
            for (id, name) in servers::all(&app, &actor).await? {
                let ids = chosen(&app, &actor, &id).await?;
                let server = Some(id).filter(|id| id != "local");
                out.push(json!({"serverId": server, "name": name, "providerIds": ids}));
            }
            Ok(out.into())
        }
        "deployOnServer" | "removeOnServer" => {
            let form: Pairs = i
                .list("providerIds")?
                .into_iter()
                .map(|id| ("provider".into(), id))
                .collect();
            if action == "deployOnServer" && form.is_empty() {
                return bad("providerIds is required.");
            }
            let to = save_server(state, actor, Path(i.server()), Form(form)).await?;
            Ok(applied(to))
        }
        _ => {
            let provider = find(&app, &org, &id).await?;
            match action {
                "one" => Ok(shown(&provider)),
                "update" => {
                    let form = Form(pairs(&i, Some(&provider))?);
                    Ok(applied(update(state, actor, Path(id), form).await?))
                }
                "remove" => Ok(applied(delete(state, actor, Path(id)).await?)),
                "testConnectionById" => provider.test().await.map(|_| done()),
                _ => Err(AppError::NotFound),
            }
        }
    }
}
