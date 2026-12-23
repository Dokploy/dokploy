//! The vaults in the public API.

use super::*;
use crate::api::{Input as Fields, Operation, done, get, post};

pub const OPERATIONS: &[Operation] = &[
    get(
        "vaultProvider.all",
        "/vaults",
        "",
        "All vaults, without their keys",
    ),
    get(
        "vaultProvider.one",
        "/vaults",
        "vaultProviderId!",
        "One vault, without its keys",
    ),
    post(
        "vaultProvider.create",
        "/vaults",
        "name! config! assignments",
        "Add a vault. config holds providerType and its fields, assignments the projects that may use it: [{projectId, environmentIds}]",
    ),
    post(
        "vaultProvider.update",
        "/vaults",
        "vaultProviderId! name config assignments",
        "Change a vault. Keys that are left out stay",
    ),
    post(
        "vaultProvider.remove",
        "/vaults",
        "vaultProviderId!",
        "Forget a vault",
    ),
    post(
        "vaultProvider.testConnection",
        "/vaults",
        "vaultProviderId config",
        "Try a saved vault or new keys",
    ),
    get(
        "vaultProvider.listSecretNames",
        "/vaults",
        "vaultProviderId!",
        "Names of the secrets in a vault",
    ),
];

fn shown(v: &Vault) -> Value {
    let mut config = v.config.clone();
    for f in v.kind.fields.iter().filter(|f| f.secret) {
        config.as_object_mut().map(|c| c.remove(f.key));
    }
    json!({
        "vaultProviderId": v.id, "name": v.name, "providerType": v.kind.id,
        "config": config, "assignments": v.assignments,
    })
}

/// The form of the page. What the caller leaves out keeps its stored value.
fn pairs(i: &Fields, name: &str, old: Option<&Vault>) -> AppResult<Vec<(String, String)>> {
    let config = i.object("config");
    let kind = match (config["providerType"].as_str(), old) {
        (Some(id), _) => kind(id)?,
        (None, Some(old)) => old.kind,
        _ => return bad("config.providerType is required."),
    };
    let mut form = vec![
        ("name".into(), name.into()),
        ("kind".into(), kind.id.into()),
    ];
    for f in kind.fields {
        let value = match (&config[f.key], old) {
            (Value::Null, Some(old)) if !f.secret => old.get(f.key).to_string(),
            (value, _) => plain(value).unwrap_or_default(),
        };
        form.push((f.key.into(), value));
    }
    let assignments = match (i.has("assignments"), old) {
        (false, Some(old)) => old.assignments.clone(),
        _ => i.object("assignments"),
    };
    for a in assignments.as_array().into_iter().flatten() {
        let Some(project) = a["projectId"].as_str() else {
            return bad("Every entry of assignments needs a projectId.");
        };
        match a["environmentIds"].as_array() {
            Some(ids) if !ids.is_empty() => {
                for id in ids {
                    let id = id.as_str().unwrap_or("");
                    form.push(("open".into(), format!("{project}:{id}")));
                }
            }
            _ => form.push(("open".into(), project.into())),
        }
    }
    Ok(form)
}

pub async fn run(app: App, actor: Actor, action: &str, id: String, i: Fields) -> AppResult<Value> {
    let org = actor.org_id.clone();
    let state = State(app.clone());
    match action {
        "all" => Ok(all(&app, &org).await?.iter().map(shown).collect()),
        "create" => {
            let name = i.text("name").trim().to_string();
            let _ = create(state, actor, Form(pairs(&i, &name, None)?)).await?;
            let vaults = all(&app, &org).await?;
            let new = vaults.iter().find(|v| v.name == name);
            new.map(shown).ok_or(AppError::NotFound)
        }
        "testConnection" => {
            let old = match i.text("vaultProviderId") {
                id if id.is_empty() => None,
                id => Some(find(&app, &org, &id).await?),
            };
            if old.is_none() && !i.has("config") {
                return bad("vaultProviderId or config is required.");
            }
            let form = pairs(&i, "test", old.as_ref())?;
            let new = read_input(&form, old.as_ref(), &places(&app, &org).await?)?;
            let vault = Vault {
                id: String::new(),
                name: new.name,
                kind: new.kind,
                config: new.config,
                assignments: new.assignments,
            };
            vault.test().await?;
            Ok(done())
        }
        _ => {
            let vault = find(&app, &org, &id).await?;
            match action {
                "one" => Ok(shown(&vault)),
                "update" => {
                    let name = match i.text("name") {
                        name if name.is_empty() => vault.name.clone(),
                        name => name,
                    };
                    let form = Form(pairs(&i, &name, Some(&vault))?);
                    let _ = update(state, actor, Path(id.clone()), form).await?;
                    Ok(shown(&find(&app, &org, &id).await?))
                }
                "remove" => delete(state, actor, Path(id)).await.map(|_| done()),
                "listSecretNames" => Ok(vault.names().await?.into()),
                _ => Err(AppError::NotFound),
            }
        }
    }
}
