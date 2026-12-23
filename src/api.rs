//! The public API. Names, fields and the `x-api-key` header are those of the TypeScript build.
//! A field this version does not know is refused, so nothing a caller asks for is dropped silently.

use axum::Form;
use axum::Json;
use axum::extract::{Path, Query, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Redirect, Response};
use maud::{Html, html};
use serde::Deserialize;
use serde::de::DeserializeOwned;
use serde_json::{Map, Value, json};
use sqlx::{AssertSqlSafe, Row};

use crate::access::Actor;
use crate::api_keys::{Refused, authenticate};
use crate::error::{AppError, AppResult, bad};
use crate::orgs::clean_name;
use crate::runs::{SERVICES, table as service_table};
use crate::swarm::{self, Service};
use crate::util::quote;
use crate::{
    App, ai, api_files, api_more, api_people, api_servers, api_services, api_update, apps, backups,
    build, compose, crypto, databases, dns, domains, files, git, jobs, notify, patches, projects,
    schedules, servers, telemetry, ui, update, vaults, volumes, web_files, webhook,
};

/// Room for an icon of the largest size.
pub const BODY_LIMIT: usize = 3 << 20;

pub struct Operation {
    pub name: &'static str,
    /// GET instead of POST.
    reads: bool,
    /// The page that needs the same rights.
    route: &'static str,
    /// Accepted fields. The first one names what the operation is about, and `!` marks required ones.
    fields: &'static str,
    text: &'static str,
}

pub const fn get(
    name: &'static str,
    route: &'static str,
    fields: &'static str,
    text: &'static str,
) -> Operation {
    Operation {
        name,
        reads: true,
        route,
        fields,
        text,
    }
}

pub const fn post(
    name: &'static str,
    route: &'static str,
    fields: &'static str,
    text: &'static str,
) -> Operation {
    Operation {
        name,
        reads: false,
        route,
        fields,
        text,
    }
}

/// `DB` stands for postgres, mysql, mariadb, mongo, redis and libsql.
const OPERATIONS: &[Operation] = &[
    get(
        "project.all",
        "/projects",
        "",
        "Projects with their environments and services",
    ),
    get("project.one", "/projects/{id}", "projectId!", "One project"),
    post(
        "project.create",
        "/projects",
        "name! description env",
        "Create a project",
    ),
    post(
        "project.update",
        "/projects/{id}/env",
        "projectId! name description env",
        "Change a project",
    ),
    post(
        "project.remove",
        "/projects/{id}/delete",
        "projectId!",
        "Delete an empty project",
    ),
    get(
        "environment.byProjectId",
        "/projects/{id}",
        "projectId!",
        "Environments of a project",
    ),
    get("environment.one", "", "environmentId!", "One environment"),
    post(
        "environment.create",
        "/projects/{id}/environments",
        "projectId! name! description",
        "Create an environment",
    ),
    post(
        "environment.update",
        "",
        "environmentId! name description env",
        "Change an environment",
    ),
    post(
        "environment.remove",
        "",
        "environmentId!",
        "Delete an empty environment",
    ),
    post(
        "application.create",
        "/applications",
        "name! environmentId! serverId description sourceType",
        "Create an application. sourceType is docker or git",
    ),
    get(
        "application.one",
        "/applications/{id}",
        "applicationId!",
        "One application with its settings",
    ),
    get(
        "application.search",
        "/applications",
        "q name projectId environmentId limit offset",
        "Find applications",
    ),
    post(
        "application.update",
        "/applications/{id}/env",
        "applicationId! name description icon dockerImage env autoDeploy watchPaths replicas memoryLimit memoryReservation cpuLimit cpuReservation command args networkIds detachDokployNetwork sourceType cleanCache createEnvFile enableSubmodules registryId buildServerId rollbackRegistryId isPreviewDeploymentsActive previewRequireCollaboratorPermissions previewWildcard previewPort previewPath previewHttps previewCertificateType previewLimit previewLabels previewEnv previewBuildArgs previewBuildSecrets healthCheckSwarm restartPolicySwarm stopGracePeriodSwarm updateConfigSwarm rollbackConfigSwarm modeSwarm placementSwarm endpointSpecSwarm networkSwarm labelsSwarm ulimitsSwarm",
        "Change an application",
    ),
    post(
        "application.saveDockerProvider",
        "/applications/{id}/docker",
        "applicationId! dockerImage! registryUrl username password",
        "Use a Docker image",
    ),
    post(
        "application.saveGitProvider",
        "/applications/{id}/git",
        "applicationId! customGitUrl! customGitBranch! customGitBuildPath customGitSSHKeyId enableSubmodules watchPaths",
        "Use a Git repository",
    ),
    post(
        "application.saveBuildType",
        "/applications/{id}/build",
        "applicationId! buildType! dockerfile dockerContextPath dockerBuildStage publishDirectory isStaticSpa railpackVersion herokuVersion",
        "Choose how to build",
    ),
    post(
        "application.saveEnvironment",
        "/applications/{id}/env",
        "applicationId! env buildArgs buildSecrets createEnvFile",
        "Replace the variables",
    ),
    post(
        "application.deploy",
        "/applications/{id}/deploy",
        "applicationId! title",
        "Deploy",
    ),
    post(
        "application.redeploy",
        "/applications/{id}/deploy",
        "applicationId! title",
        "The same as deploy",
    ),
    post(
        "application.start",
        "/applications/{id}/start",
        "applicationId!",
        "Start",
    ),
    post(
        "application.stop",
        "/applications/{id}/stop",
        "applicationId!",
        "Stop",
    ),
    post(
        "application.delete",
        "/applications/{id}/delete",
        "applicationId! deleteVolumes",
        "Delete",
    ),
    post(
        "application.refreshToken",
        "/applications/{id}/auto",
        "applicationId!",
        "Create a new webhook address",
    ),
    get(
        "application.readLogs",
        "/applications/{id}/logs",
        "applicationId! tail",
        "The newest log lines",
    ),
    post(
        "compose.create",
        "/compose",
        "name! environmentId! serverId description composeType composeFile sourceType",
        "Create a Compose service. sourceType is raw or git",
    ),
    get(
        "compose.one",
        "/compose/{id}",
        "composeId!",
        "One Compose service with its settings",
    ),
    get(
        "compose.search",
        "/compose",
        "q name projectId environmentId limit offset",
        "Find Compose services",
    ),
    post(
        "compose.update",
        "/compose/{id}/env",
        "composeId! name description icon env autoDeploy watchPaths sourceType composeFile composePath customGitUrl customGitBranch customGitSSHKeyId enableSubmodules command suffix randomize isolatedDeployment isolatedDeploymentsVolume createEnvFile pullImages triggerType githubId owner repository branch gitlabId gitlabOwner gitlabRepository gitlabBranch gitlabProjectId gitlabPathNamespace giteaId giteaOwner giteaRepository giteaBranch bitbucketId bitbucketOwner bitbucketRepository bitbucketRepositorySlug bitbucketBranch",
        "Change a Compose service",
    ),
    post(
        "compose.saveEnvironment",
        "/compose/{id}/env",
        "composeId! env",
        "Replace the variables",
    ),
    post(
        "compose.deploy",
        "/compose/{id}/deploy",
        "composeId! title",
        "Deploy",
    ),
    post(
        "compose.redeploy",
        "/compose/{id}/deploy",
        "composeId! title",
        "The same as deploy",
    ),
    post(
        "compose.start",
        "/compose/{id}/start",
        "composeId!",
        "Start",
    ),
    post("compose.stop", "/compose/{id}/stop", "composeId!", "Stop"),
    post(
        "compose.delete",
        "/compose/{id}/delete",
        "composeId! deleteVolumes",
        "Delete",
    ),
    post(
        "compose.refreshToken",
        "/compose/{id}/auto",
        "composeId!",
        "Create a new webhook address",
    ),
    post(
        "DB.create",
        "/databases",
        "name! environmentId! serverId description dockerImage databaseName databaseUser databasePassword databaseRootPassword replicaSets sqldPrimaryUrl enableNamespaces",
        "Create and deploy a database. Passwords are generated when missing",
    ),
    get(
        "DB.one",
        "/databases/{kind}/{id}",
        "DBId!",
        "One database with its settings",
    ),
    get(
        "DB.search",
        "/databases",
        "q name projectId environmentId limit offset",
        "Find databases",
    ),
    post(
        "DB.saveExternalPort",
        "/databases/{kind}/{id}/port",
        "DBId! externalPort",
        "Open or close a public port and redeploy",
    ),
    post(
        "DB.saveExternalPorts",
        "/databases/{kind}/{id}/port",
        "DBId! externalPort externalGRPCPort externalAdminPort",
        "libSQL only: open or close its public ports and redeploy",
    ),
    post(
        "DB.saveEnvironment",
        "/databases/{kind}/{id}/env",
        "DBId! env",
        "Replace the variables and redeploy",
    ),
    post(
        "DB.deploy",
        "/databases/{kind}/{id}/deploy",
        "DBId!",
        "Deploy",
    ),
    post(
        "DB.start",
        "/databases/{kind}/{id}/deploy",
        "DBId!",
        "Start",
    ),
    post("DB.stop", "/databases/{kind}/{id}/stop", "DBId!", "Stop"),
    post(
        "DB.remove",
        "/databases/{kind}/{id}/delete",
        "DBId! deleteVolumes",
        "Delete",
    ),
    get(
        "DB.readLogs",
        "/databases/{kind}/{id}/logs",
        "DBId! tail",
        "The newest log lines",
    ),
    get(
        "domain.byApplicationId",
        "/applications/{id}/domains",
        "applicationId!",
        "Domains of an application",
    ),
    get(
        "domain.byComposeId",
        "/compose/{id}/domains",
        "composeId!",
        "Domains of a Compose service",
    ),
    post(
        "domain.create",
        "",
        "host! applicationId composeId serviceName port https certificateType path internalPath stripPath",
        "Add a domain. certificateType is letsencrypt or none",
    ),
    post("domain.delete", "", "domainId!", "Delete a domain"),
    get(
        "deployment.all",
        "/applications/{id}",
        "applicationId!",
        "Deployments of an application",
    ),
    get(
        "deployment.allByCompose",
        "/compose/{id}",
        "composeId!",
        "Deployments of a Compose service",
    ),
    get(
        "job.one",
        "/jobs/{id}",
        "jobId!",
        "Status and log of a job. Only in this version",
    ),
    post(
        "backup.run",
        "/backups/{id}/run",
        "backupId!",
        "Run a backup now. The manualBackup names of the TypeScript build work too",
    ),
    post(
        "volumeBackups.runManually",
        "/volume-backups/{id}/run",
        "volumeBackupId!",
        "Run a volume backup now",
    ),
    post(
        "schedule.runManually",
        "/schedules/{id}/run",
        "scheduleId!",
        "Run a schedule now",
    ),
    get("server.all", "/servers", "", "Servers"),
    get("server.one", "/servers/{id}", "serverId!", "One server"),
];

fn operations() -> impl Iterator<Item = &'static Operation> {
    [
        OPERATIONS,
        api_more::OPERATIONS,
        patches::api::OPERATIONS,
        dns::api::OPERATIONS,
        vaults::api::OPERATIONS,
        telemetry::api::OPERATIONS,
        ai::api::OPERATIONS,
        git::api::OPERATIONS,
        files::api::OPERATIONS,
        web_files::api::OPERATIONS,
        api_people::OPERATIONS,
        api_servers::OPERATIONS,
        api_services::OPERATIONS,
        api_files::OPERATIONS,
    ]
    .into_iter()
    .flatten()
}

/// OpenAPI cannot say more about most fields than their names, so any value is allowed.
pub fn document() -> Value {
    let kinds = ["postgres", "mysql", "mariadb", "mongo", "redis", "libsql"];
    let mut paths = Map::new();
    for o in operations() {
        let kinds: &[&str] = match o.name.starts_with("DB.") {
            true => &kinds,
            false => &["DB"],
        };
        for kind in kinds {
            let name = o.name.replacen("DB.", &format!("{kind}."), 1);
            let fields = o.fields.split_whitespace().map(|f| {
                let plain = f
                    .trim_end_matches('!')
                    .replacen("DBId", &format!("{kind}Id"), 1);
                (plain, f.ends_with('!'))
            });
            let mut call = json!({
                "operationId": name.replace('.', "-"), "summary": o.text, "tags": [name.split('.').next()],
                "responses": {"200": {"description": "Done"}, "400": {"description": "The input was refused"}},
            });
            if o.reads {
                call["parameters"] = fields
                    .map(|(name, required)| json!({"name": name, "in": "query", "required": required, "schema": {"type": "string"}}))
                    .collect();
            } else {
                let (all, needed): (Vec<_>, Vec<_>) = fields.unzip();
                let required: Vec<_> = all.iter().zip(needed).filter(|(_, n)| *n).collect();
                let required: Vec<_> = required.into_iter().map(|(name, _)| name).collect();
                let file = api_files::file_field(o.name);
                let kind = |f: &String| match file == Some(f.as_str()) {
                    true => json!({"type": "string", "format": "binary"}),
                    false => json!({}),
                };
                let properties: Map<_, _> = all.iter().map(|f| (f.clone(), kind(f))).collect();
                let mut schema = json!({"type": "object", "properties": properties});
                if !required.is_empty() {
                    schema["required"] = json!(required);
                }
                let media = match file {
                    Some(_) => "multipart/form-data",
                    None => "application/json",
                };
                call["requestBody"] = json!({"content": {media: {"schema": schema}}});
            }
            let method = if o.reads { "get" } else { "post" };
            paths.insert(format!("/{name}"), json!({method: call}));
        }
    }
    json!({
        "openapi": "3.1.0",
        "info": {"title": "OpenDeploy API", "version": update::VERSION},
        "servers": [{"url": "/api"}],
        "security": [{"key": []}],
        "components": {"securitySchemes": {"key": {"type": "apiKey", "in": "header", "name": "x-api-key"}}},
        "paths": paths,
    })
}

pub fn reference() -> Html {
    html! {
        h2 { "Using the API" }
        p { "Send the key in the header " code { "x-api-key" } ". Reading uses GET with the fields in the address, everything else uses POST with a JSON body. For example:" }
        pre.pre { "curl -X POST -H 'x-api-key: YOUR_KEY' -H 'Content-Type: application/json' \\\n  -d '{\"applicationId\": \"ID\"}' https://YOUR-ADDRESS/api/application.deploy" }
        p { "The ID is the last part of the address of a service's page. Operations that take time answer with a " code { "jobId" } "." }
        details {
            summary { "All operations" }
            p { "DB stands for postgres, mysql, mariadb, mongo, redis or libsql. Fields in bold are required. Leave out " code { "serverId" } " for the machine OpenDeploy runs on." }
            (ui::table(&["Operation", "Fields", ""], html! {
                @for o in operations() {
                    tr {
                        td { (if o.reads { "GET" } else { "POST" }) " /api/" (o.name) }
                        td { @for f in o.fields.split_whitespace() {
                            @match f.strip_suffix('!') { Some(f) => { strong { (f) } }, None => { (f) } } " "
                        } }
                        td { (o.text) }
                    }
                }
            }))
        }
    }
}

#[derive(Deserialize)]
pub struct Input(Map<String, Value>);

impl Input {
    pub fn has(&self, name: &str) -> bool {
        self.0.contains_key(name)
    }

    /// Numbers and flags may also come as text, because addresses know nothing else.
    pub fn text(&self, name: &str) -> String {
        match self.0.get(name) {
            None | Some(Value::Null) => String::new(),
            Some(Value::String(s)) => s.clone(),
            Some(other) => other.to_string(),
        }
    }

    pub fn flag(&self, name: &str) -> bool {
        self.text(name) == "true"
    }

    /// The value a form sends for a checked box.
    pub fn checked(&self, name: &str) -> Option<&'static str> {
        self.flag(name).then_some("yes")
    }

    pub fn number(&self, name: &str, default: i64) -> AppResult<i64> {
        match self.text(name).as_str() {
            "" => Ok(default),
            text => text
                .parse()
                .map_err(|_| AppError::BadRequest(format!("{name} must be a whole number."))),
        }
    }

    pub fn list(&self, name: &str) -> AppResult<Vec<String>> {
        match self.0.get(name) {
            None | Some(Value::Null) => Ok(Vec::new()),
            Some(v) => serde_json::from_value(v.clone())
                .map_err(|_| AppError::BadRequest(format!("{name} must be a list of texts."))),
        }
    }

    /// Text for a form; a list becomes one entry per line.
    pub fn lines(&self, name: &str) -> String {
        match self.0.get(name).and_then(Value::as_array) {
            Some(list) => list
                .iter()
                .map(|v| v.as_str().map_or_else(|| v.to_string(), str::to_string))
                .collect::<Vec<_>>()
                .join("\n"),
            None => self.text(name),
        }
    }

    pub fn object(&self, name: &str) -> Value {
        self.0.get(name).cloned().unwrap_or_default()
    }

    pub fn names(&self) -> impl Iterator<Item = &String> {
        self.0.keys()
    }

    pub fn server(&self) -> String {
        match self.text("serverId") {
            s if s.is_empty() => "local".into(),
            s => s,
        }
    }
}

/// Builds the input of a form handler, so the API obeys the same checks as the pages.
pub fn form<T: DeserializeOwned>(value: Value) -> AppResult<Form<T>> {
    serde_json::from_value(value)
        .map(Form)
        .map_err(|e| AppError::BadRequest(format!("The input is not valid: {e}.")))
}

pub fn last_part(to: &Redirect) -> String {
    let path = to.location();
    path.rsplit('/').next().unwrap_or(path).into()
}

pub fn job(url: Option<String>) -> Value {
    let id = url.as_deref().and_then(|u| u.strip_prefix("/jobs/"));
    let message = match id {
        Some(_) => "Started.",
        None => "Starts when the running action has finished.",
    };
    json!({"success": true, "message": message, "jobId": id})
}

pub fn started(to: Redirect) -> Value {
    job(Some(to.location().into()))
}

/// Finds the operation and, for databases, the kind of database.
fn find(name: &str) -> Option<(&'static Operation, &'static str)> {
    let (area, action) = name.split_once('.')?;
    let name = if area == "backup" && action.starts_with("manualBackup") {
        match &action["manualBackup".len()..] {
            "Postgres" | "MySql" | "Mariadb" | "Mongo" | "Compose" | "Libsql" => "backup.run",
            _ => name,
        }
    } else {
        name
    };
    if matches!(
        name,
        "notification.create" | "notification.update" | "notification.test"
    ) {
        return None;
    }
    if area == "notification"
        && let Some((action, channel)) = action
            .split_once(char::is_uppercase)
            .map(|(action, rest)| (action, &name[name.len() - rest.len() - 1..]))
            .filter(|(action, _)| matches!(*action, "create" | "update" | "test"))
    {
        let channel = match action {
            "test" => channel.strip_suffix("Connection")?,
            _ => channel,
        };
        let channel = notify::channel_name(&channel.to_lowercase())?;
        let o = operations().find(|o| o.name.strip_prefix("notification.") == Some(action))?;
        return Some((o, channel));
    }
    if area != "DB"
        && let Some(o) = operations().find(|o| o.name == name)
    {
        return Some((o, area_table(area)));
    }
    let table = service_table(area).ok()?;
    if matches!(table, "application" | "compose") {
        return None;
    }
    if action == "saveExternalPort" && table == "libsql"
        || action == "saveExternalPorts" && table != "libsql"
    {
        return None;
    }
    let own = operations().find(|o| o.name.strip_prefix("DB.") == Some(action))?;
    Some((own, table))
}

fn area_table(area: &str) -> &'static str {
    match area {
        "application" => "application",
        "compose" => "compose",
        _ => "",
    }
}

fn check_fields(o: &Operation, table: &str, input: &Input) -> AppResult<String> {
    let fields: Vec<(String, bool)> = o
        .fields
        .split_whitespace()
        .map(|f| {
            (
                f.trim_end_matches('!').replace("DB", table),
                f.ends_with('!'),
            )
        })
        .collect();
    for (name, required) in &fields {
        if *required && input.text(name).trim().is_empty() {
            return bad(format!("{name} is required."));
        }
    }
    let empty = |v: &Value| {
        matches!(v, Value::Null | Value::Bool(false))
            || v.as_str() == Some("")
            || v.as_array().is_some_and(Vec::is_empty)
    };
    let unknown = input
        .0
        .iter()
        .find(|(name, value)| !empty(value) && !fields.iter().any(|(f, _)| f == *name));
    if let Some((name, _)) = unknown {
        return bad(format!(
            "This version does not support the field {name} here."
        ));
    }
    Ok(fields
        .first()
        .map(|(f, _)| input.text(f))
        .unwrap_or_default())
}

fn failure(status: StatusCode, message: &str) -> Response {
    let code = status
        .canonical_reason()
        .unwrap_or("Error")
        .to_uppercase()
        .replace(' ', "_");
    (status, Json(json!({"message": message, "code": code}))).into_response()
}

pub fn refusal(e: AppError) -> Response {
    failure(e.status(), &jobs::describe(e))
}

/// Whom the key of a request belongs to, or the answer to a request without a usable key.
#[allow(clippy::result_large_err)]
pub async fn actor(app: &App, headers: &HeaderMap) -> Result<Actor, Response> {
    authenticate(app, headers).await.map_err(|e| match e {
        Refused::Invalid => failure(
            StatusCode::UNAUTHORIZED,
            "The API key is missing, wrong or expired.",
        ),
        Refused::TooMany => failure(
            StatusCode::TOO_MANY_REQUESTS,
            "This API key has reached its limit.",
        ),
        Refused::Failed(e) => refusal(e),
    })
}

async fn handle(
    app: App,
    headers: HeaderMap,
    reads: bool,
    name: String,
    input: Map<String, Value>,
) -> Response {
    let actor = match actor(&app, &headers).await {
        Ok(actor) => actor,
        Err(answer) => return answer,
    };
    let Some((operation, table)) = find(&name) else {
        return failure(StatusCode::NOT_FOUND, "This version has no such operation.");
    };
    if operation.reads != reads {
        return failure(
            StatusCode::METHOD_NOT_ALLOWED,
            if reads { "Use POST." } else { "Use GET." },
        );
    }
    let input = Input(input);
    let result = async {
        let id = check_fields(operation, table, &input)?;
        if !operation.route.is_empty() {
            // The first field names a service or a server, except where the server has its own field.
            let own = match input.server() {
                server if operation.fields.contains("serverId") => server,
                _ => id.clone(),
            };
            actor.check(reads, operation.route, &own)?;
        }
        run(app, actor, operation.name, table, id, input).await
    }
    .await;
    match result {
        Ok(value) => Json(value).into_response(),
        Err(e) => refusal(e),
    }
}

pub async fn read(
    State(app): State<App>,
    Path(name): Path<String>,
    headers: HeaderMap,
    Query(input): Query<Map<String, Value>>,
) -> Response {
    handle(app, headers, true, name, input).await
}

pub async fn write(
    State(app): State<App>,
    Path(name): Path<String>,
    headers: HeaderMap,
    body: axum::body::Bytes,
) -> Response {
    let input = if body.is_empty() {
        Map::new()
    } else {
        match serde_json::from_slice(&body) {
            Ok(input) => input,
            Err(_) => {
                return failure(StatusCode::BAD_REQUEST, "The body must be a JSON object.");
            }
        }
    };
    handle(app, headers, false, name, input).await
}

async fn run(
    app: App,
    actor: Actor,
    name: &str,
    table: &'static str,
    id: String,
    i: Input,
) -> AppResult<Value> {
    if !OPERATIONS.iter().any(|o| o.name == name) {
        return Box::pin(api_more::run(app, actor, name, table, id, i)).await;
    }
    let (area, action) = name.split_once('.').expect("names have two parts");
    match (area, action) {
        ("project", "all") => projects_json(&app, &actor, None).await,
        ("project", "one") => one(projects_json(&app, &actor, Some(&id)).await?),
        ("environment", "byProjectId") => {
            Ok(one(projects_json(&app, &actor, Some(&id)).await?)?["environments"].take())
        }
        ("project", "create") => {
            let input =
                form(json!({"name": i.text("name"), "description": i.text("description")}))?;
            let to = projects::create(State(app.clone()), actor.clone(), input).await?;
            let id = last_part(&to);
            if i.has("env") {
                let env = form(json!({"environment": "", "env": i.text("env")}))?;
                let _ =
                    projects::save_env(State(app.clone()), actor.clone(), Path(id.clone()), env)
                        .await?;
            }
            one(projects_json(&app, &fresh(&app, actor).await?, Some(&id)).await?)
        }
        ("project", "update") => {
            rename(&app, &actor, "project", &id, &i).await?;
            if i.has("env") {
                let env = form(json!({"environment": "", "env": i.text("env")}))?;
                let _ =
                    projects::save_env(State(app.clone()), actor.clone(), Path(id.clone()), env)
                        .await?;
            }
            one(projects_json(&app, &actor, Some(&id)).await?)
        }
        ("project", "remove") => {
            let _ = projects::delete(State(app), actor, Path(id)).await?;
            Ok(done())
        }
        ("environment", "create") => {
            let input = form(json!({"name": i.text("name")}))?;
            let _ = projects::create_environment(
                State(app.clone()),
                actor.clone(),
                Path(id.clone()),
                input,
            )
            .await?;
            let created: String = sqlx::query_scalar(
                r#"select "environmentId" from environment where "projectId" = $1 order by "createdAt" desc limit 1"#,
            )
            .bind(&id)
            .fetch_one(&app.pool)
            .await?;
            rename(&app, &actor, "environment", &created, &i).await?;
            let project = projects_json(&app, &fresh(&app, actor).await?, Some(&id)).await?;
            environment(one(project)?, &created)
        }
        ("environment", _) => {
            let project: String = sqlx::query_scalar(
                r#"select p."projectId" from environment e join project p on p."projectId" = e."projectId"
                   where e."environmentId" = $1 and p."organizationId" = $2 and ($3::text[] is null or e."environmentId" = any($3))"#,
            )
            .bind(&id)
            .bind(&actor.org_id)
            .bind(actor.environments())
            .fetch_one(&app.pool)
            .await?;
            match action {
                "one" => actor.check(true, "/projects/{id}", &project)?,
                "update" => {
                    actor.check(false, "/projects/{id}/env", &project)?;
                    rename(&app, &actor, "environment", &id, &i).await?;
                    if i.has("env") {
                        let env = form(json!({"environment": id, "env": i.text("env")}))?;
                        let _ = projects::save_env(
                            State(app.clone()),
                            actor.clone(),
                            Path(project.clone()),
                            env,
                        )
                        .await?;
                    }
                }
                _ => {
                    actor.check(false, "/projects/{id}/environments/delete", &project)?;
                    let input = form(json!({"id": id}))?;
                    let _ = projects::delete_environment(State(app), actor, Path(project), input)
                        .await?;
                    return Ok(done());
                }
            }
            environment(
                one(projects_json(&app, &actor, Some(&project)).await?)?,
                &id,
            )
        }

        (_, "one") if !table.is_empty() => {
            service_json(&app, &swarm::load(&app, &actor, table, &id).await?).await
        }
        (_, "search") => search(&app, &actor, table, &i).await,
        (_, "readLogs") => {
            let s = swarm::load(&app, &actor, table, &id).await?;
            let tail = i.number("tail", 100)?.clamp(1, 10_000);
            let (_, target) = servers::open(&app, &actor, s.server_id()).await?;
            let script = format!(
                "docker service logs --raw --tail {tail} {} 2>&1 || true",
                quote(s.app_name()?)
            );
            Ok(target.root(&script).await?.ok()?.into())
        }
        (_, "create") if !table.is_empty() => create(app, actor, table, i).await,
        ("application" | "compose", "deploy" | "redeploy") => {
            let title = i.text("title");
            let title = Some(title.trim())
                .filter(|t| !t.is_empty())
                .map(|t| t.chars().take(200).collect::<String>());
            Ok(job(webhook::deploy(
                &app,
                actor,
                table,
                &id,
                title.as_deref(),
            )
            .await?))
        }
        ("application" | "compose", "refreshToken") => {
            webhook::renew(&app, &actor, table, &id).await?;
            Ok(done())
        }
        ("application", _) => application(app, actor, action, id, i).await,
        ("compose", _) => compose_service(app, actor, action, id, i).await,
        ("DB", _) => {
            let (state, path) = (State(app), Path((table.to_string(), id)));
            Ok(started(match action {
                "saveExternalPort" | "saveExternalPorts" => {
                    let input = form(json!({
                        "port": i.text("externalPort"), "grpc": i.text("externalGRPCPort"), "admin": i.text("externalAdminPort"),
                    }))?;
                    databases::set_port(state, actor, path, input).await?
                }
                "saveEnvironment" => {
                    let input = form(json!({"env": i.text("env")}))?;
                    databases::set_env(state, actor, path, input).await?
                }
                "deploy" | "start" => databases::deploy(state, actor, path).await?,
                "stop" => databases::stop(state, actor, path).await?,
                "remove" => {
                    let input = form(json!({"volumes": i.checked("deleteVolumes")}))?;
                    databases::delete(state, actor, path, input).await?
                }
                _ => return Err(AppError::NotFound),
            }))
        }

        ("domain", "byApplicationId") => domains_json(&app, &actor, "application", &id).await,
        ("domain", "byComposeId") => domains_json(&app, &actor, "compose", &id).await,
        ("domain", "create") => add_domain(app, actor, i).await,
        ("domain", _) => {
            let row = sqlx::query(
                r#"select "applicationId", "composeId" from domain where "domainId" = $1"#,
            )
            .bind(&id)
            .fetch_one(&app.pool)
            .await?;
            if let Some(service) = row.get::<Option<String>, _>(0) {
                actor.check(false, "/applications/{id}/domains", &service)?;
                let _ = domains::delete(State(app), actor, Path((service, id))).await?;
            } else {
                let service: String = row.get::<Option<String>, _>(1).ok_or(AppError::NotFound)?;
                actor.check(false, "/compose/{id}/domains", &service)?;
                let _ = compose::delete_domain(State(app), actor, Path((service, id))).await?;
            }
            Ok(done())
        }

        ("deployment", _) => {
            let table = if action == "all" {
                "application"
            } else {
                "compose"
            };
            swarm::load(&app, &actor, table, &id).await?;
            Ok(sqlx::query_scalar(AssertSqlSafe(format!(
                r#"select coalesce(jsonb_agg(jsonb_build_object('deploymentId', "deploymentId", 'title', title, 'description', description,
                     'status', status, 'createdAt', "createdAt", 'startedAt', "startedAt", 'finishedAt', "finishedAt",
                     'errorMessage', "errorMessage", 'jobId', substring("logPath" from '^job:(.*)$')) order by "createdAt" desc), '[]')
                   from deployment where "{table}Id" = $1"#
            )))
            .bind(&id)
            .fetch_one(&app.pool)
            .await?)
        }
        ("job", _) => {
            let j = jobs::load(&app, &actor, &id).await?;
            Ok(json!({"jobId": id, "title": j.title, "status": j.status, "log": j.output}))
        }
        ("backup", _) => Ok(started(
            backups::run_now(State(app), actor, Path(id)).await?,
        )),
        ("volumeBackups", _) => Ok(started(
            volumes::run_now(State(app), actor, Path(id)).await?,
        )),
        ("schedule", _) => Ok(started(
            schedules::run_now(State(app), actor, Path(id)).await?,
        )),
        ("server", _) => {
            let list: Value = sqlx::query_scalar(
                r#"select coalesce(jsonb_agg(jsonb_build_object('serverId', "serverId", 'name', name, 'description', description,
                     'ipAddress', "ipAddress", 'port', port, 'username', username, 'serverType', "serverType",
                     'createdAt', "createdAt") order by "createdAt"), '[]')
                   from server where "organizationId" = $1 and ($2 = '' or "serverId" = $2)"#,
            )
            .bind(&actor.org_id)
            .bind(&id)
            .fetch_one(&app.pool)
            .await?;
            if action == "all" { Ok(list) } else { one(list) }
        }
        _ => Err(AppError::NotFound),
    }
}

pub fn done() -> Value {
    json!({"success": true})
}

pub fn one(mut list: Value) -> AppResult<Value> {
    list.get_mut(0).map(Value::take).ok_or(AppError::NotFound)
}

fn environment(project: Value, id: &str) -> AppResult<Value> {
    project["environments"]
        .as_array()
        .and_then(|e| e.iter().find(|e| e["environmentId"] == id))
        .cloned()
        .ok_or(AppError::NotFound)
}

/// Loads the rights again, because creating something gives a member access to it.
pub async fn fresh(app: &App, actor: Actor) -> AppResult<Actor> {
    let user = actor.user;
    let limits = crate::access::limits(app, &user.id, &user.org_id, &user.role).await?;
    Ok(Actor { user, limits })
}

/// Changes the name and description of a row whose access was checked before. `table` is a constant.
pub async fn rename(
    app: &App,
    actor: &Actor,
    table: &'static str,
    id: &str,
    i: &Input,
) -> AppResult<()> {
    let name = i.text("name");
    let name = (i.has("name") && !name.is_empty())
        .then(|| clean_name(&name))
        .transpose()?;
    let description = i.has("description").then(|| i.text("description"));
    let of_org = match table {
        "project" => r#"t."organizationId" = $4"#,
        _ => {
            r#"exists (select 1 from project p where p."projectId" = t."projectId" and p."organizationId" = $4)"#
        }
    };
    let changed = sqlx::query(AssertSqlSafe(format!(
        r#"update {table} t set name = coalesce($1, t.name), description = coalesce($2, t.description)
           where "{table}Id" = $3 and {of_org}"#
    )))
    .bind(name)
    .bind(description)
    .bind(id)
    .bind(&actor.org_id)
    .execute(&app.pool)
    .await?;
    if changed.rows_affected() == 0 {
        return Err(AppError::NotFound);
    }
    Ok(())
}

async fn projects_json(app: &App, actor: &Actor, only: Option<&str>) -> AppResult<Value> {
    let mut list: Value = sqlx::query_scalar(AssertSqlSafe(format!(
        r#"with svc as ({SERVICES} where p."organizationId" = $1)
           select coalesce(jsonb_agg(jsonb_build_object('projectId', p."projectId", 'name', p.name, 'description', p.description,
             'createdAt', p."createdAt", 'env', p.env, 'environments', (
               select coalesce(jsonb_agg(jsonb_build_object('environmentId', e."environmentId", 'name', e.name, 'description', e.description,
                 'projectId', e."projectId", 'isDefault', e."isDefault", 'env', e.env, 'services', (
                   select coalesce(jsonb_agg(jsonb_build_object('id', svc.id, 'type', svc.kind, 'name', svc.name, 'appName', svc."appName",
                     'serverId', svc."serverId") order by svc.name), '[]')
                   from svc where svc."environmentId" = e."environmentId" and ($4::text[] is null or svc.id = any($4))
                 )) order by e."createdAt"), '[]')
               from environment e where e."projectId" = p."projectId" and ($5::text[] is null or e."environmentId" = any($5))
             )) order by p."createdAt" desc), '[]')
           from project p where p."organizationId" = $1 and ($2::text is null or p."projectId" = $2) and ($3::text[] is null or p."projectId" = any($3))"#
    )))
    .bind(&actor.org_id)
    .bind(only)
    .bind(actor.projects())
    .bind(actor.services())
    .bind(actor.environments())
    .fetch_one(&app.pool)
    .await?;
    for p in list.as_array_mut().into_iter().flatten() {
        p["env"] = swarm::decrypt(p["env"].as_str())?.into();
        for e in p["environments"].as_array_mut().into_iter().flatten() {
            e["env"] = swarm::decrypt(e["env"].as_str())?.into();
        }
    }
    Ok(list)
}

async fn service_json(app: &App, s: &Service) -> AppResult<Value> {
    let mut row = s.row.clone();
    for column in [
        "env",
        "buildArgs",
        "buildSecrets",
        "previewEnv",
        "previewBuildArgs",
        "previewBuildSecrets",
    ] {
        if row[column].is_string() {
            row[column] = swarm::decrypt(row[column].as_str())?.into();
        }
    }
    row["environment"] = json!({
        "environmentId": s.environment.id, "name": s.environment.name,
        "project": {"projectId": s.project.id, "name": s.project.name},
    });
    row["mounts"] = json!(s.mounts);
    row["ports"] = json!(s.ports);
    row["domains"] = sqlx::query_scalar(
        r#"select coalesce(jsonb_agg(to_jsonb(d) order by "createdAt"), '[]') from domain d where $1 in ("applicationId", "composeId")"#,
    )
    .bind(&s.id)
    .fetch_one(&app.pool)
    .await?;
    Ok(row)
}

async fn domains_json(app: &App, actor: &Actor, table: &'static str, id: &str) -> AppResult<Value> {
    let s = swarm::load(app, actor, table, id).await?;
    Ok(service_json(app, &s).await?["domains"].take())
}

async fn search(app: &App, actor: &Actor, table: &str, i: &Input) -> AppResult<Value> {
    let status = if table == "compose" {
        "composeStatus"
    } else {
        "applicationStatus"
    };
    let limit = i.number("limit", 20)?.clamp(1, 100);
    let offset = i.number("offset", 0)?.max(0);
    let pattern = |text: String| {
        let escaped = text
            .replace('\\', "\\\\")
            .replace('%', "\\%")
            .replace('_', "\\_");
        format!("%{escaped}%")
    };
    Ok(sqlx::query_scalar(AssertSqlSafe(format!(
        r#"with found as (
             select d."{table}Id", d.name, d."appName", d.description, d."{status}", d."serverId", d."environmentId", d."createdAt", e."projectId"
             from "{table}" d join environment e on e."environmentId" = d."environmentId" join project p on p."projectId" = e."projectId"
             where p."organizationId" = $1 and ($2::text[] is null or d."{table}Id" = any($2))
               and (d.name ilike $3 or d."appName" ilike $3 or d.description ilike $3) and d.name ilike $4
               and ($5 = '' or e."projectId" = $5) and ($6 = '' or e."environmentId" = $6))
           select jsonb_build_object('total', (select count(*) from found), 'items', coalesce((
             select jsonb_agg(to_jsonb(f)) from (select * from found order by "createdAt" desc limit $7 offset $8) f), '[]'))"#
    )))
    .bind(&actor.org_id)
    .bind(actor.services())
    .bind(pattern(i.text("q")))
    .bind(pattern(i.text("name")))
    .bind(i.text("projectId"))
    .bind(i.text("environmentId"))
    .bind(limit)
    .bind(offset)
    .fetch_one(&app.pool)
    .await?)
}

async fn create(app: App, actor: Actor, table: &'static str, i: Input) -> AppResult<Value> {
    let (state, name, server) = (State(app.clone()), i.text("name"), i.server());
    let environment = i.text("environmentId");
    let or = |field: &str, default: &str| match i.text(field) {
        t if t.is_empty() => default.to_string(),
        t => t,
    };
    let mut started_job = None;
    let id = match table {
        "application" => {
            let input = form(json!({
                "name": name, "server": server, "environment": environment, "source": or("sourceType", "docker"),
            }))?;
            last_part(&apps::create(state, actor.clone(), input).await?)
        }
        "compose" => {
            let source = or("sourceType", "raw");
            let input = form(json!({
                "name": name, "server": server, "environment": environment, "source": source,
                "kind": or("composeType", "docker-compose"),
            }))?;
            last_part(&compose::create(state, actor.clone(), input).await?)
        }
        _ => {
            let input = form(json!({
                "kind": table, "name": name, "server": server, "environment": environment, "image": i.text("dockerImage"),
                "db_name": or("databaseName", "app"), "user": or("databaseUser", "app"),
                "password": i.text("databasePassword"), "root_password": i.text("databaseRootPassword"),
                "replica_set": i.checked("replicaSets"), "primary": i.text("sqldPrimaryUrl"), "namespaces": i.checked("enableNamespaces"),
            }))?;
            let (id, to) = databases::insert(&app, &actor, input.0).await?;
            started_job = to.strip_prefix("/jobs/").map(str::to_string);
            id
        }
    };
    let mut columns = json!({});
    if i.has("description") {
        columns["description"] = i.text("description").into();
    }
    if i.has("composeFile") {
        columns["composeFile"] = i.text("composeFile").replace('\r', "").into();
    }
    swarm::update(&app, table, &id, &columns).await?;
    let s = swarm::load(&app, &fresh(&app, actor).await?, table, &id).await?;
    let mut row = service_json(&app, &s).await?;
    if let Some(job) = started_job {
        row["jobId"] = job.into();
    }
    Ok(row)
}

/// Columns that applications and Compose services share.
fn common_columns(s: &Service, i: &Input) -> AppResult<Value> {
    let mut columns = json!({});
    if i.has("name") {
        columns["name"] = clean_name(&i.text("name"))?.into();
    }
    if i.has("description") {
        columns["description"] = i.text("description").into();
    }
    if i.has("autoDeploy") {
        columns["autoDeploy"] = i.flag("autoDeploy").into();
    }
    if i.has("watchPaths") {
        columns["watchPaths"] = webhook::clean_patterns(i.list("watchPaths")?)?.into();
    }
    if i.has("env") {
        let env = i.text("env").replace('\r', "");
        s.check(&env)?;
        columns["env"] = crypto::encrypt(&env).into();
    }
    Ok(columns)
}

async fn application(
    app: App,
    actor: Actor,
    action: &str,
    id: String,
    i: Input,
) -> AppResult<Value> {
    let (state, path) = (State(app.clone()), Path(id.clone()));
    let s = apps::load(&app, &actor, &id).await?;
    match action {
        "start" => return Ok(started(apps::start_service(state, actor, path).await?)),
        "stop" => return Ok(started(apps::stop_service(state, actor, path).await?)),
        "delete" => {
            let input = form(json!({"volumes": i.checked("deleteVolumes")}))?;
            return Ok(started(apps::delete(state, actor, path, input).await?));
        }
        "update" => {
            let columns = common_columns(&s, &i)?;
            api_update::application(&app, &actor, &s, &i).await?;
            swarm::update(&app, "application", &id, &columns).await?;
        }
        "saveDockerProvider" => {
            let input = form(json!({
                "image": i.text("dockerImage"), "registry": i.text("registryUrl"),
                "username": i.text("username"), "password": i.text("password"),
            }))?;
            let _ = apps::save_docker(state, actor, path, input).await?;
            swarm::update(&app, "application", &id, &json!({"sourceType": "docker"})).await?;
        }
        "saveGitProvider" => {
            let columns = common_columns(&s, &i)?;
            let input = form(json!({
                "url": i.text("customGitUrl"), "branch": i.text("customGitBranch"), "folder": i.text("customGitBuildPath"),
                "key": i.text("customGitSSHKeyId"), "submodules": i.checked("enableSubmodules"),
            }))?;
            let _ = apps::save_git(state, actor, path, input).await?;
            swarm::update(&app, "application", &id, &columns).await?;
            swarm::update(&app, "application", &id, &json!({"sourceType": "git"})).await?;
        }
        "saveBuildType" => {
            let or = |field: &str| match i.has(field) {
                true => i.text(field),
                false => s.text(field).to_string(),
            };
            let spa = if i.has("isStaticSpa") {
                i.flag("isStaticSpa")
            } else {
                s.flag("isStaticSpa")
            };
            let yes = |on: bool| on.then_some("yes");
            let input = form(json!({
                "build_type": i.text("buildType"), "dockerfile": or("dockerfile"), "context": or("dockerContextPath"),
                "railpack": or("railpackVersion"), "heroku": or("herokuVersion"),
                "stage": or("dockerBuildStage"), "publish": or("publishDirectory"), "spa": yes(spa),
                "env_file": yes(s.flag("createEnvFile")), "no_cache": yes(s.flag("cleanCache")), "services": yes(crate::auto::known(&app, &id).await?.services),
                "build_args": swarm::decrypt(s.row["buildArgs"].as_str())?,
                "build_secrets": swarm::decrypt(s.row["buildSecrets"].as_str())?,
            }))?;
            let _ = apps::save_build(state, actor, path, input).await?;
        }
        "saveEnvironment" => {
            let mut columns = common_columns(&s, &i)?;
            for field in ["buildArgs", "buildSecrets"] {
                if i.has(field) {
                    let text = i.text(field).replace('\r', "");
                    s.check(&text)?;
                    columns[field] = crypto::encrypt(&text).into();
                }
            }
            if i.has("createEnvFile") {
                columns["createEnvFile"] = i.flag("createEnvFile").into();
            }
            swarm::update(&app, "application", &id, &columns).await?;
        }
        _ => return Err(AppError::NotFound),
    }
    Ok(done())
}

async fn compose_service(
    app: App,
    actor: Actor,
    action: &str,
    id: String,
    i: Input,
) -> AppResult<Value> {
    let (state, path) = (State(app.clone()), Path(id.clone()));
    let s = compose::load(&app, &actor, &id).await?;
    match action {
        "start" => return Ok(started(compose::start(state, actor, path).await?)),
        "stop" => return Ok(started(compose::stop(state, actor, path).await?)),
        "delete" => {
            let input = form(json!({"volumes": i.checked("deleteVolumes")}))?;
            return Ok(started(compose::delete(state, actor, path, input).await?));
        }
        "update" | "saveEnvironment" => {
            let mut columns = common_columns(&s, &i)?;
            if i.has("composeFile") {
                columns["composeFile"] = i.text("composeFile").replace('\r', "").into();
            }
            let own = ["customGitUrl", "customGitBranch", "customGitSSHKeyId"];
            let shared = i.has("composePath") || i.has("enableSubmodules");
            if own.iter().any(|f| i.has(f)) || (shared && s.text("sourceType") == "git") {
                let or = |field: &str| match i.has(field) {
                    true => i.text(field),
                    false => s.text(field).to_string(),
                };
                let submodules = if i.has("enableSubmodules") {
                    i.flag("enableSubmodules")
                } else {
                    s.flag("enableSubmodules")
                };
                let input = form(json!({
                    "url": or("customGitUrl"), "branch": or("customGitBranch"), "path": or("composePath"),
                    "key": or("customGitSSHKeyId"), "submodules": submodules.then_some("yes"),
                }))?;
                let _ = compose::save_git(state, actor.clone(), path, input).await?;
            } else if i.has("composePath") {
                let path = i.text("composePath");
                if path.is_empty() || !build::is_repo_path(&path) {
                    return bad("Enter the path of the Compose file inside the repository.");
                }
                columns["composePath"] = path.into();
            }
            api_update::compose(&app, &actor, &s, &i).await?;
            swarm::update(&app, "compose", &id, &columns).await?;
        }
        _ => return Err(AppError::NotFound),
    }
    Ok(done())
}

async fn add_domain(app: App, actor: Actor, i: Input) -> AppResult<Value> {
    let https = match (i.flag("https"), i.text("certificateType").as_str()) {
        (false, _) => "off",
        (true, "letsencrypt") => "letsencrypt",
        (true, "" | "none") => "own",
        _ => return bad("certificateType must be letsencrypt or none."),
    };
    let input = form(json!({
        "service": i.text("serviceName"), "host": i.text("host"), "port": i.number("port", 3000)?, "https": https,
        "path": i.text("path"), "internal": i.text("internalPath"), "strip": i.checked("stripPath"),
    }))?;
    let (application, compose) = (i.text("applicationId"), i.text("composeId"));
    let (table, id) = match (application.is_empty(), compose.is_empty()) {
        (false, true) => {
            actor.check(false, "/applications/{id}/domains", &application)?;
            let _ = domains::create(
                State(app.clone()),
                actor.clone(),
                Path(application.clone()),
                input,
            )
            .await?;
            ("application", application)
        }
        (true, false) => {
            actor.check(false, "/compose/{id}/domains", &compose)?;
            let _ = compose::add_domain(
                State(app.clone()),
                actor.clone(),
                Path(compose.clone()),
                input,
            )
            .await?;
            ("compose", compose)
        }
        _ => return bad("Give either applicationId or composeId."),
    };
    let mut all = domains_json(&app, &actor, table, &id).await?;
    all.as_array_mut()
        .and_then(Vec::pop)
        .ok_or(AppError::NotFound)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn operations_are_found_by_their_public_names() {
        assert_eq!(find("postgres.deploy").unwrap().1, "postgres");
        assert_eq!(find("compose.deploy").unwrap().0.name, "compose.deploy");
        assert_eq!(
            find("backup.manualBackupMySql").unwrap().0.name,
            "backup.run"
        );
        assert_eq!(find("notification.createSlack").unwrap().1, "slack");
        assert_eq!(find("redis.move").unwrap().1, "redis");
        for name in [
            "DB.deploy",
            "libsql.saveExternalPort",
            "application.saveExternalPort",
            "backup.manualBackupNothing",
            "nothing",
            "server.reboot",
            "notification.createNothing",
            "notification.create",
        ] {
            assert!(find(name).is_none(), "{name}");
        }
    }

    #[test]
    fn names_are_unique_and_routes_exist() {
        let main = include_str!("main.rs");
        let mut names = std::collections::HashSet::new();
        for o in operations() {
            assert!(names.insert(o.name), "{}", o.name);
            assert!(
                o.route.is_empty() || main.contains(&format!("\"{}\"", o.route)),
                "{}",
                o.name
            );
        }
    }

    #[test]
    fn unknown_fields_are_refused_unless_empty() {
        let (o, table) = find("redis.saveExternalPort").unwrap();
        let input = |v: Value| Input(v.as_object().unwrap().clone());
        let ok = input(json!({"redisId": "a", "externalPort": 1, "x": null, "y": false, "z": []}));
        assert_eq!(check_fields(o, table, &ok).unwrap(), "a");
        assert!(check_fields(o, table, &input(json!({"redisId": "a", "x": 1}))).is_err());
        assert!(check_fields(o, table, &input(json!({"externalPort": 1}))).is_err());
    }
}
