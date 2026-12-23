//! The DNS providers and their records in the public API.

use super::*;
use crate::api::{Input, Operation, done, get, post};

pub const OPERATIONS: &[Operation] = &[
    get(
        "dnsProvider.all",
        "/dns",
        "",
        "All DNS providers, without their keys",
    ),
    get(
        "dnsProvider.one",
        "/dns",
        "dnsProviderId!",
        "One DNS provider, without its keys",
    ),
    post(
        "dnsProvider.create",
        "/dns",
        "name! config!",
        "Add a DNS provider. config holds providerType and the keys",
    ),
    post(
        "dnsProvider.update",
        "/dns",
        "dnsProviderId! name config",
        "Change a DNS provider. Keys that are left out stay",
    ),
    post(
        "dnsProvider.remove",
        "/dns",
        "dnsProviderId!",
        "Forget a DNS provider",
    ),
    post(
        "dnsProvider.testConnection",
        "/dns",
        "dnsProviderId config",
        "Try a saved provider or new keys",
    ),
    get(
        "dnsProvider.listZones",
        "/dns",
        "dnsProviderId!",
        "Domains at a provider",
    ),
    get(
        "dnsProvider.listRecords",
        "/dns",
        "dnsProviderId! zoneId!",
        "DNS records of a domain",
    ),
    post(
        "dnsProvider.createRecord",
        "/dns",
        "dnsProviderId! zoneId! type! name! content! ttl proxied",
        "Add a DNS record",
    ),
    post(
        "dnsProvider.updateRecord",
        "/dns",
        "dnsProviderId! zoneId! recordId! type! name! content! ttl proxied",
        "Replace a DNS record",
    ),
    post(
        "dnsProvider.deleteRecord",
        "/dns",
        "dnsProviderId! zoneId! recordId!",
        "Delete a DNS record",
    ),
];

fn shown(p: &Provider) -> Value {
    let mut config = p.config.clone();
    for f in p.kind.fields.iter().filter(|f| f.secret) {
        config.as_object_mut().map(|c| c.remove(f.key));
    }
    json!({"dnsProviderId": p.id, "name": p.name, "providerType": p.kind.id, "config": config})
}

/// The form of the page. What the caller leaves out keeps its stored value.
fn pairs(name: String, config: &Value, old: Option<&Provider>) -> AppResult<Vec<(String, String)>> {
    let kind = match (config["providerType"].as_str(), old) {
        (Some(id), _) => kind(id)?,
        (None, Some(old)) => old.kind,
        _ => return bad("config.providerType is required."),
    };
    let mut form = vec![("name".into(), name), ("kind".into(), kind.id.into())];
    for f in kind.fields {
        let value = match (&config[f.key], old) {
            (Value::Null, Some(old)) if !f.secret => old.get(f.key).to_string(),
            (value, _) => text(value),
        };
        form.push((f.key.into(), value));
    }
    Ok(form)
}

pub async fn run(app: App, actor: Actor, action: &str, id: String, i: Input) -> AppResult<Value> {
    let org = actor.org_id.clone();
    let state = State(app.clone());
    let config = i.object("config");
    match action {
        "all" => Ok(all(&app, &org).await?.iter().map(shown).collect()),
        "create" => {
            let name = i.text("name").trim().to_string();
            let form = Form(pairs(name, &config, None)?);
            let id = crate::api::last_part(&create(state, actor, form).await?);
            Ok(shown(&find(&app, &org, &id).await?))
        }
        "testConnection" => {
            let old = match i.text("dnsProviderId") {
                id if id.is_empty() => None,
                id => Some(find(&app, &org, &id).await?),
            };
            if old.is_none() && config.is_null() {
                return bad("dnsProviderId or config is required.");
            }
            let form = pairs("test".into(), &config, old.as_ref())?;
            let (name, kind, config) = read_provider(&form, old.as_ref())?;
            let id = String::new();
            Provider {
                id,
                name,
                kind,
                config,
            }
            .zones()
            .await?;
            Ok(done())
        }
        _ => {
            let provider = find(&app, &org, &id).await?;
            let zone = i.text("zoneId");
            match action {
                "one" => Ok(shown(&provider)),
                "update" => {
                    let name = match i.text("name") {
                        name if name.is_empty() => provider.name.clone(),
                        name => name,
                    };
                    let form = Form(pairs(name, &config, Some(&provider))?);
                    let _ = update(state, actor, Path(id.clone()), form).await?;
                    Ok(shown(&find(&app, &org, &id).await?))
                }
                "remove" => delete(state, actor, Path(id)).await.map(|_| done()),
                "listZones" => {
                    let zones = provider.zones().await?;
                    Ok(zones
                        .iter()
                        .map(|z| json!({"id": z.id, "name": z.name}))
                        .collect())
                }
                "listRecords" => {
                    let zone = provider.zone(&zone).await?;
                    let (records, _) = provider.records(&zone).await?;
                    Ok(records
                        .iter()
                        .map(|r| {
                            json!({
                                "id": r.id, "type": r.kind, "name": r.name, "content": r.content,
                                "ttl": r.ttl, "proxied": r.proxied,
                            })
                        })
                        .collect())
                }
                "deleteRecord" => {
                    let form = Form(RecordId {
                        zone,
                        record: i.text("recordId"),
                    });
                    delete_record(state, actor, Path(id), form)
                        .await
                        .map(|_| done())
                }
                "createRecord" | "updateRecord" => {
                    let form = Form(RecordInput {
                        zone,
                        record: i.text("recordId"),
                        kind: i.text("type"),
                        name: i.text("name"),
                        content: i.lines("content"),
                        ttl: i.text("ttl"),
                        proxied: if i.flag("proxied") { "on" } else { "" }.into(),
                    });
                    save_record(state, actor, Path(id), form)
                        .await
                        .map(|_| done())
                }
                _ => Err(AppError::NotFound),
            }
        }
    }
}
