//! The assistants in the public API.

use super::*;
use crate::api::{Input, Operation, done, get, post};

pub const OPERATIONS: &[Operation] = &[
    get("ai.getAll", "/ai", "", "All assistants, without their keys"),
    get("ai.one", "/ai", "aiId!", "One assistant, without its key"),
    get(
        "ai.getEnabledProviders",
        "/ai",
        "",
        "Assistants that are switched on and have a model",
    ),
    post(
        "ai.create",
        "/ai",
        "name! apiUrl! apiKey model! isEnabled",
        "Add an assistant",
    ),
    post(
        "ai.update",
        "/ai",
        "aiId! name apiUrl apiKey model isEnabled",
        "Change an assistant. The key stays if it is left out",
    ),
    post("ai.delete", "/ai", "aiId!", "Delete an assistant"),
    get(
        "ai.getModels",
        "/ai",
        "apiUrl! apiKey aiId",
        "Models of a service, with a new key or that of a saved assistant",
    ),
    post(
        "ai.testConnection",
        "/ai",
        "apiUrl! apiKey model! aiId",
        "Ask a model for a short answer",
    ),
    get(
        "ai.getCustomProviders",
        "/ai",
        "",
        "Services that this organization may use. An empty list allows all",
    ),
    post(
        "ai.saveCustomProviders",
        "/ai",
        "providers!",
        "Replace the list of allowed services: [{name, apiUrl}]",
    ),
    post(
        "ai.analyzeLogs",
        "/ai",
        "aiId! logs! context!",
        "Explain a log. The end of it goes to the assistant. context is build or runtime",
    ),
    post(
        "ai.suggest",
        "/ai",
        "aiId! input! serverId",
        "Compose files for what you describe. This can take minutes",
    ),
    post(
        "ai.deploy",
        "/ai",
        "environmentId! id dockerCompose! envVariables serverId name! description domains configFiles",
        "Create a Compose service from a suggestion. Nothing starts until you deploy it",
    ),
];

fn shown(a: &Assistant) -> Value {
    json!({
        "aiId": a.id, "name": a.name, "apiUrl": a.url, "model": a.model,
        "isEnabled": a.enabled, "hasKey": !a.key.is_empty(),
    })
}

fn input(i: &Input, name: &str, old: Option<&Assistant>) -> AssistantInput {
    let or = |field: &str, stored: Option<&String>| match (i.text(field), stored) {
        (text, Some(stored)) if text.is_empty() => stored.clone(),
        (text, _) => text,
    };
    let enabled = match i.has("isEnabled") {
        true => i.flag("isEnabled"),
        false => old.is_none_or(|a| a.enabled),
    };
    AssistantInput {
        name: name.into(),
        url: or("apiUrl", old.map(|a| &a.url)),
        key: i.text("apiKey"),
        model: or("model", old.map(|a| &a.model)),
        enabled: if enabled { "on" } else { "" }.into(),
    }
}

pub async fn run(app: App, actor: Actor, action: &str, id: String, i: Input) -> AppResult<Value> {
    let org = actor.org_id.clone();
    match action {
        "getAll" => Ok(all(&app, &org).await?.iter().map(shown).collect()),
        "getEnabledProviders" => Ok(enabled(&app, &org).await?.iter().map(shown).collect()),
        "one" => Ok(shown(&find(&app, &org, &id).await?)),
        "create" | "update" => {
            let old = match action {
                "update" => Some(find(&app, &org, &id).await?),
                _ => None,
            };
            let name = match (i.text("name"), &old) {
                (name, Some(old)) if name.is_empty() => old.name.clone(),
                (name, _) => name,
            };
            let input = input(&i, &name, old.as_ref());
            let new = read_input(&app, &actor, input, old.as_ref()).await?;
            let _ = save(&app, &actor, &new).await?;
            Ok(shown(&new))
        }
        "delete" => {
            find(&app, &org, &id).await?;
            delete(State(app), actor, Path(id)).await.map(|_| done())
        }
        "getModels" | "testConnection" => {
            let old = match i.text("aiId") {
                id if id.is_empty() => None,
                id => Some(find(&app, &org, &id).await?),
            };
            let input = input(&i, "test", old.as_ref());
            let assistant = read_input(&app, &actor, input, old.as_ref()).await?;
            if action == "testConnection" {
                assistant.ask("Reply with the word ok.").await?;
                return Ok(done());
            }
            let models = assistant.models().await?;
            Ok(models
                .iter()
                .map(|id| json!({"id": id, "object": "model"}))
                .collect())
        }
        "getCustomProviders" => Ok(allowed(&app, &org)
            .await?
            .iter()
            .map(|(name, url)| json!({"name": name, "apiUrl": url}))
            .collect()),
        "saveCustomProviders" => {
            let providers = i.object("providers");
            let mut list = String::new();
            for p in providers.as_array().into_iter().flatten() {
                let (Some(url), Some(name)) = (p["apiUrl"].as_str(), p["name"].as_str()) else {
                    return bad("Every entry of providers needs a name and an apiUrl.");
                };
                if [url, name].iter().any(|t| t.contains(['\n', '\r'])) {
                    return bad("Names and addresses must stand on one line.");
                }
                list += &format!("{} {}\n", url.trim(), name.trim());
            }
            save_allowed(State(app), actor, Form(AllowedInput { list }))
                .await
                .map(|_| done())
        }
        "analyzeLogs" => {
            let kind = match i.text("context").as_str() {
                "build" => "a build or another task",
                "runtime" => "a running service",
                _ => return bad("context must be build or runtime."),
            };
            let assistant = usable(&app, &org, &id).await?;
            let answer = assistant.ask(&about_log(kind, &i.text("logs"))).await?;
            Ok(json!({"analysis": answer}))
        }
        "suggest" => {
            let assistant = usable(&app, &org, &id).await?;
            let text = i.text("input");
            let request = check_request(&text)?;
            let server = i.server();
            let known = servers::for_services(&app, &actor).await?;
            if !known.iter().any(|(id, _)| *id == server) {
                return bad("Choose one of this organization's servers.");
            }
            let place = Some(server.as_str()).filter(|s| *s != "local");
            let ip = servers::address(&app, place).await?;
            let ip = ip.unwrap_or_else(|| "127.0.0.1".into());
            let (good, left_out) = ideas(&assistant, request, &ip).await?;
            if good.is_empty() {
                return bad(format!(
                    "There was no usable suggestion. {}",
                    left_out.join(" ")
                ));
            }
            Ok(json!(good))
        }
        "deploy" => {
            let (server, environment) = (i.server(), i.text("environmentId"));
            let place = check_place(&app, &actor, &server, &environment).await?;
            let text = i.text("name");
            let name = clean_name(&text)?;
            let list = |field: &str| match i.object(field) {
                Value::Array(list) => list,
                _ => Vec::new(),
            };
            let mut filled = Filled {
                env: i.text("envVariables").trim().into(),
                files: Vec::new(),
                domains: Vec::new(),
            };
            for d in list("domains") {
                let Ok(d) = serde_json::from_value::<Domain>(d) else {
                    return bad("Every domain needs a host, a port and a serviceName.");
                };
                let host = d.host.to_ascii_lowercase();
                if !crate::util::is_host(&host) || !is_docker_name(&d.service_name) {
                    return bad(format!("This domain is not valid: {host}"));
                }
                filled
                    .domains
                    .push((host, "/".into(), d.service_name, d.port.into()));
            }
            for f in list("configFiles") {
                let Ok(f) = serde_json::from_value::<ConfigFile>(f) else {
                    return bad("Every file needs a filePath and content.");
                };
                if !is_file_name(&f.file_path) {
                    return bad(format!("This file name is not valid: {}", f.file_path));
                }
                filled.files.push((f.file_path, f.content));
            }
            let new = NewService {
                name,
                app_name: &app_name(name),
                environment: &environment,
                server: place,
                file: &i.text("dockerCompose").replace("\r\n", "\n"),
            };
            let to = add_service(&app, &actor, new, &filled).await?;
            Ok(json!({"composeId": crate::api::last_part(&to)}))
        }
        _ => Err(AppError::NotFound),
    }
}
