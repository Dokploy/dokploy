use std::sync::LazyLock;
use std::time::Duration;

use anyhow::Context;
use axum::Form;
use axum::extract::{Path, Query, State};
use axum::response::Redirect;
use base64::Engine;
use base64::engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD};
use hmac::{Hmac, Mac};
use maud::{Html, html};
use rand::{Rng, RngExt};
use regex::{Captures, Regex};
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::Sha256;

use crate::access::{Actor, Created};
use crate::compose::{check_place, insert_file, is_file_name, place};
use crate::error::{AppError, AppResult, bad};
use crate::orgs::clean_name;
use crate::util::{app_name, is_docker_name, now_iso, random};
use crate::{App, compose, crypto, databases, icons, servers, swarm, traefik, ui};

const DEFAULT_SOURCE: &str = "https://templates.dokploy.com";
const MAX_BYTES: usize = 8 * 1024 * 1024;

static HTTP: LazyLock<reqwest::Client> = LazyLock::new(|| {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(15))
        .user_agent("opendeploy")
        .build()
        .expect("valid HTTP client")
});
static VARIABLE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\$\{([^}]+)\}").unwrap());

async fn fetch(path: &str) -> AppResult<String> {
    let data = fetch_bytes(path).await?;
    String::from_utf8(data)
        .map_err(|_| AppError::Remote(format!("The template file {path} is not text.")))
}

async fn fetch_bytes(path: &str) -> AppResult<Vec<u8>> {
    let base = std::env::var("TEMPLATES_URL").unwrap_or_else(|_| DEFAULT_SOURCE.into());
    let url = format!("{}/{path}", base.trim_end_matches('/'));
    let load = async {
        let mut response = HTTP.get(&url).send().await?.error_for_status()?;
        let mut body = Vec::new();
        while let Some(part) = response.chunk().await? {
            body.extend_from_slice(&part);
            anyhow::ensure!(body.len() <= MAX_BYTES, "the answer is too large");
        }
        anyhow::Ok(body)
    };
    load.await.map_err(|e| {
        AppError::Remote(format!(
            "The template could not be loaded from {url}: {e:#}"
        ))
    })
}

#[derive(Deserialize, serde::Serialize)]
pub struct Entry {
    id: String,
    name: String,
    #[serde(default)]
    description: String,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    logo: String,
}

/// Nothing if there is no usable picture: a service works without one.
async fn logo(id: &str) -> Option<String> {
    let entry = entries().await.ok()?.into_iter().find(|e| e.id == id)?;
    if entry.logo.is_empty() || entry.logo.contains(['/', '?', '#']) {
        return None;
    }
    let data = fetch_bytes(&format!("blueprints/{id}/{}", entry.logo)).await;
    icons::encode(&data.ok()?).ok()
}

pub async fn entries() -> AppResult<Vec<Entry>> {
    let text = fetch("meta.json").await?;
    Ok(serde_json::from_str(&text).context("the template list is not valid")?)
}

#[derive(Deserialize)]
pub struct Search {
    #[serde(default)]
    q: String,
}

pub async fn bookmarks(app: &App, actor: &Actor) -> AppResult<Vec<String>> {
    let ids: Option<Vec<String>> =
        sqlx::query_scalar(r#"select "bookmarkedTemplates" from "user" where id = $1"#)
            .bind(&actor.id)
            .fetch_one(&app.pool)
            .await?;
    Ok(ids.unwrap_or_default())
}

pub async fn bookmark(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
) -> AppResult<Redirect> {
    if !is_docker_name(&id) {
        return Err(AppError::NotFound);
    }
    sqlx::query(
        r#"update "user" set "bookmarkedTemplates" = case when $2 = any(coalesce("bookmarkedTemplates", '{}'))
             then array_remove("bookmarkedTemplates", $2) else array_append(coalesce("bookmarkedTemplates", '{}'), $2) end
           where id = $1"#,
    )
    .bind(&actor.id)
    .bind(&id)
    .execute(&app.pool)
    .await?;
    Ok(Redirect::to(&format!("/templates/{id}")))
}

pub async fn list(
    State(app): State<App>,
    actor: Actor,
    Query(search): Query<Search>,
) -> AppResult<Html> {
    let marked = bookmarks(&app, &actor).await?;
    let query = search.q.trim().to_lowercase();
    let mut found = entries().await?;
    found.retain(|e| {
        is_docker_name(&e.id)
            && (e.name.to_lowercase().contains(&query)
                || e.description.to_lowercase().contains(&query)
                || e.tags.iter().any(|t| t.to_lowercase().contains(&query)))
    });
    // Sorting keeps the order within both groups.
    found.sort_by_key(|e| !marked.contains(&e.id));
    Ok(ui::page(
        &actor,
        "Templates",
        html! {
            form method="get" action="/templates" {
                label { "Search" input name="q" value=(search.q) type="search"; }
                button { "Search" }
            }
            p { a href="/templates/import" { "Import a template" } " that you exported or got as text." }
            p.muted { (found.len()) " templates. They are written by the community, so check what one runs before you deploy it." }
            (ui::table(&["Name", "Description"], html! {
                @for e in &found {
                    tr { td { a href=(format!("/templates/{}", e.id)) { (e.name) } @if marked.contains(&e.id) { " " span class="badge plain" { "Bookmark" } } } td { (e.description) } }
                }
            }))
        },
    ))
}

async fn compose_file(id: &str) -> AppResult<String> {
    if !is_docker_name(id) {
        return Err(AppError::NotFound);
    }
    fetch(&format!("blueprints/{id}/docker-compose.yml")).await
}

pub async fn show(State(app): State<App>, actor: Actor, Path(id): Path<String>) -> AppResult<Html> {
    let file = compose_file(&id).await?;
    let marked = bookmarks(&app, &actor).await?.contains(&id);
    let environments = databases::environments(&app, &actor).await?;
    let servers = servers::for_services(&app, &actor).await?;
    Ok(ui::page(
        &actor,
        &id,
        html! {
            @if environments.is_empty() { p { a href="/projects" { "Create a project" } " first." } }
            @else if servers.is_empty() { p { a href="/servers" { "Add a server" } " first." } }
            @else {
                form method="post" action=(format!("/templates/{id}")) {
                    (place(&servers, &environments))
                    button { "Create service" }
                }
                p.muted { "Creates the service with new passwords and a test domain. You can change everything before you deploy it." }
            }
            (ui::action(&format!("/templates/{id}/bookmark"), if marked { "Remove bookmark" } else { "Bookmark" }, None, &[]))
            h2 { "Compose file" }
            pre.log { (file) }
        },
    ))
}

struct Place {
    slug: String,
    ip: String,
}

fn hex(length: usize) -> String {
    let mut bytes = vec![0u8; length.div_ceil(2)];
    rand::rng().fill_bytes(&mut bytes);
    let mut text = hex::encode(bytes);
    text.truncate(length);
    text
}

fn base64(length: usize) -> String {
    let mut bytes = vec![0u8; length];
    rand::rng().fill_bytes(&mut bytes);
    STANDARD.encode(bytes)
}

fn domain(c: &Place) -> String {
    let slug: String = c.slug.chars().take(40).collect();
    format!(
        "{slug}-{}-{}.sslip.io",
        hex(6),
        c.ip.replace(['.', ':'], "-")
    )
}

fn jwt(secret: Option<&str>, payload: Option<Value>) -> String {
    let now = chrono::Utc::now().timestamp();
    // The end date the TypeScript build uses: 2030-01-01.
    let mut claims = json!({"iat": now, "exp": 1_893_456_000, "iss": "dokploy"});
    if let Some(Value::Object(extra)) = payload {
        claims.as_object_mut().expect("an object").extend(extra);
    }
    let encode = |v: &Value| URL_SAFE_NO_PAD.encode(v.to_string());
    let body = format!(
        "{}.{}",
        encode(&json!({"alg": "HS256", "typ": "JWT"})),
        encode(&claims)
    );
    let secret = secret.map_or_else(|| hex(64), str::to_string);
    let mut mac =
        <Hmac<Sha256> as Mac>::new_from_slice(secret.as_bytes()).expect("any key length works");
    mac.update(body.as_bytes());
    format!(
        "{body}.{}",
        URL_SAFE_NO_PAD.encode(mac.finalize().into_bytes())
    )
}

type Vars = Vec<(String, String)>;

fn lookup<'a>(vars: &'a Vars, name: &str) -> Option<&'a str> {
    vars.iter()
        .find(|(k, _)| k == name)
        .map(|(_, v)| v.as_str())
}

fn generate(name: &str, vars: &Vars, c: &Place) -> Option<String> {
    let (kind, arg) = name.split_once(':').unwrap_or((name, ""));
    let length = |default: usize| {
        arg.parse()
            .ok()
            .filter(|n| (1..=4096).contains(n))
            .unwrap_or(default)
    };
    let date = || chrono::DateTime::parse_from_rfc3339(arg).map(|d| d.timestamp_millis());
    Some(match kind {
        "domain" => domain(c),
        "base64" => base64(length(32)),
        "password" => random(length(16)).to_lowercase(),
        "hash" => hex(length(8)),
        "uuid" => uuid::Uuid::new_v4().to_string(),
        "timestamp" | "timestampms" if arg.is_empty() => {
            chrono::Utc::now().timestamp_millis().to_string()
        }
        "timestamps" if arg.is_empty() => chrono::Utc::now().timestamp().to_string(),
        "timestampms" => date().ok()?.to_string(),
        "timestamps" => (date().ok()? / 1000).to_string(),
        "randomPort" => rand::rng().random_range(1024..65535).to_string(),
        "username" => format!("user{}", hex(6)),
        "email" => format!("user{}@example.com", hex(6)),
        "jwt" if !arg.is_empty() && arg.len() <= 3 && arg.bytes().all(|b| b.is_ascii_digit()) => {
            hex(length(32) * 2)
        }
        "jwt" => {
            let (secret, payload) = arg.split_once(':').unwrap_or((arg, ""));
            let secret = (!secret.is_empty()).then(|| lookup(vars, secret).unwrap_or(secret));
            let payload = lookup(vars, payload).unwrap_or(payload);
            jwt(secret, serde_json::from_str(payload).ok())
        }
        _ => return None,
    })
}

fn expand(text: &str, vars: &Vars, c: &Place) -> String {
    let known = |m: &Captures| lookup(vars, &m[1]).unwrap_or(&m[0]).to_string();
    let first = VARIABLE.replace_all(text, |m: &Captures| {
        generate(&m[1], vars, c).unwrap_or_else(|| known(m))
    });
    VARIABLE.replace_all(&first, known).into_owned()
}

fn plain(value: &toml::Value) -> String {
    match value {
        toml::Value::String(s) => s.clone(),
        other => other.to_string(),
    }
}

#[derive(serde::Serialize)]
pub struct Filled {
    pub env: String,
    pub files: Vec<(String, String)>,
    /// Host, path, service name, port.
    pub domains: Vec<(String, String, String, i32)>,
}

fn fill(template: &toml::Table, app: &str, c: &Place) -> Result<Filled, String> {
    let mut vars: Vars = vec![("APP_NAME".into(), app.into())];
    if let Some(table) = template.get("variables").and_then(|v| v.as_table()) {
        for (key, value) in table.iter().filter_map(|(k, v)| Some((k, v.as_str()?))) {
            // Each generator runs once here, so every use of the variable gets the same value.
            let value = VARIABLE.replace_all(value, |m: &Captures| match m[1].starts_with("jwt") {
                true => m[0].to_string(),
                false => generate(&m[1], &vars, c).unwrap_or_else(|| m[0].to_string()),
            });
            vars.push((key.clone(), value.into_owned()));
        }
    }
    for i in 0..vars.len() {
        vars[i].1 = expand(&vars[i].1.clone(), &vars, c);
    }
    let empty = toml::Table::new();
    let config = template
        .get("config")
        .and_then(|v| v.as_table())
        .unwrap_or(&empty);

    let mut env = Vec::new();
    let table = |t: &toml::Table| -> Vec<String> {
        t.iter()
            .map(|(key, value)| format!("{key}={}", expand(&plain(value), &vars, c)))
            .collect()
    };
    match config.get("env") {
        Some(toml::Value::Table(t)) => env = table(t),
        Some(toml::Value::Array(items)) => {
            for item in items {
                match item {
                    toml::Value::Table(t) => env.extend(table(t)),
                    other => env.push(expand(&plain(other), &vars, c)),
                }
            }
        }
        _ => {}
    }

    let array = |key: &str| {
        config
            .get(key)
            .and_then(|v| v.as_array())
            .cloned()
            .unwrap_or_default()
    };
    let text = |v: &toml::Value, key: &str| v.get(key).map(plain).unwrap_or_default();
    let mut files = Vec::new();
    for mount in array("mounts") {
        let name = expand(&text(&mount, "filePath"), &vars, c);
        let name = name.trim_start_matches('/').to_string();
        let name = name.strip_prefix("./").unwrap_or(&name).to_string();
        if !is_file_name(&name) {
            return Err(format!("The template has an invalid file name: {name}"));
        }
        files.push((name, expand(&text(&mount, "content"), &vars, c)));
    }
    let mut domains = Vec::new();
    for d in array("domains") {
        let service = text(&d, "serviceName");
        if service.is_empty() {
            continue;
        }
        let host = match text(&d, "host").as_str() {
            "" => domain(c),
            host => expand(host, &vars, c),
        };
        let path = Some(text(&d, "path"))
            .filter(|p| !p.is_empty())
            .unwrap_or("/".into());
        let port = text(&d, "port").parse().unwrap_or(3000);
        let Some(host) = traefik::ascii_host(&host).filter(|_| traefik::is_path(&path)) else {
            return Err(format!("The template has an invalid domain: {host}"));
        };
        domains.push((host, path, service, port));
    }
    Ok(Filled {
        env: env.join("\n"),
        files,
        domains,
    })
}

#[derive(Deserialize)]
pub struct CreateInput {
    server: String,
    environment: String,
}

pub async fn create(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(i): Form<CreateInput>,
) -> AppResult<Redirect> {
    let server = check_place(&app, &actor, &i.server, &i.environment).await?;
    let file = compose_file(&id).await?;
    let template: toml::Table = fetch(&format!("blueprints/{id}/template.toml"))
        .await?
        .parse()
        .map_err(|e| AppError::Remote(format!("The template is not valid: {e}")))?;
    let ip = servers::address(&app, server).await?;
    let name = app_name(&id);
    let context = Place {
        slug: id.to_lowercase().replace(['_', '.'], "-"),
        ip: ip.unwrap_or_else(|| "127.0.0.1".into()),
    };
    let filled = fill(&template, &name, &context).map_err(AppError::Remote)?;
    let new = NewService {
        name: &id,
        app_name: &name,
        environment: &i.environment,
        server,
        file: &file,
    };
    let to = add_service(&app, &actor, new, &filled).await?;
    if let (Some(icon), Some(service)) = (logo(&id).await, to.location().strip_prefix("/compose/"))
    {
        swarm::update(
            &app,
            "compose",
            service,
            &serde_json::json!({ "icon": icon }),
        )
        .await?;
    }
    Ok(to)
}

/// A template that travels as text: base64 of JSON with the Compose file and the settings.
#[derive(Deserialize)]
pub struct Exported {
    pub compose: String,
    config: String,
}

pub fn decode(text: &str) -> AppResult<Exported> {
    let compact: String = text.split_whitespace().collect();
    let decoded = STANDARD.decode(compact).ok();
    decoded
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .filter(|e: &Exported| !e.compose.trim().is_empty())
        .ok_or_else(|| {
            AppError::BadRequest(
                "This is not an exported template. Paste the whole text, without anything around it."
                    .into(),
            )
        })
}

impl Exported {
    /// New passwords and domains for a service with this `app_name`.
    pub async fn fill(&self, app: &App, server: Option<&str>, name: &str) -> AppResult<Filled> {
        let template: toml::Table = self
            .config
            .parse()
            .map_err(|e| AppError::BadRequest(format!("The template is not valid: {e}")))?;
        let ip = servers::address(app, server).await?;
        let context = Place {
            slug: name.to_lowercase().replace(['_', '.'], "-"),
            ip: ip.unwrap_or_else(|| "127.0.0.1".into()),
        };
        fill(&template, name, &context).map_err(AppError::BadRequest)
    }
}

pub async fn import_form(State(app): State<App>, actor: Actor) -> AppResult<Html> {
    let environments = databases::environments(&app, &actor).await?;
    let servers = servers::for_services(&app, &actor).await?;
    Ok(ui::page(
        &actor,
        "Import a template",
        html! {
            @if environments.is_empty() { p { a href="/projects" { "Create a project" } " first." } }
            @else if servers.is_empty() { p { a href="/servers" { "Add a server" } " first." } }
            @else {
                form method="post" {
                    label { "Name" input name="name" required maxlength="60"; }
                    (place(&servers, &environments))
                    label { "Exported template (base64)" textarea name="template" required spellcheck="false" {} }
                    button { "Create service" }
                }
                p.muted { "Creates the service with new passwords. Check its Compose file before you deploy it." }
            }
        },
    ))
}

#[derive(Deserialize)]
pub struct ImportInput {
    name: String,
    server: String,
    environment: String,
    template: String,
}

pub async fn import(
    State(app): State<App>,
    actor: Actor,
    Form(i): Form<ImportInput>,
) -> AppResult<Redirect> {
    let name = clean_name(&i.name)?;
    let server = check_place(&app, &actor, &i.server, &i.environment).await?;
    let exported = decode(&i.template)?;
    let app_name = app_name(name);
    let filled = exported.fill(&app, server, &app_name).await?;
    let new = NewService {
        name,
        app_name: &app_name,
        environment: &i.environment,
        server,
        file: &exported.compose,
    };
    add_service(&app, &actor, new, &filled).await
}

#[derive(Deserialize)]
pub struct ReplaceInput {
    template: String,
}

/// Puts a template in the place of what a service has now.
pub async fn replace(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(i): Form<ReplaceInput>,
) -> AppResult<Redirect> {
    let s = compose::load(&app, &actor, &id).await?;
    let exported = decode(&i.template)?;
    let server = s.row["serverId"].as_str();
    let filled = exported.fill(&app, server, s.app_name()?).await?;
    let mut tx = app.pool.begin().await?;
    for sql in [
        r#"delete from mount where "composeId" = $1"#,
        r#"delete from domain where "composeId" = $1"#,
    ] {
        sqlx::query(sql).bind(&id).execute(&mut *tx).await?;
    }
    sqlx::query(
        r#"update compose set "composeFile" = $2, "sourceType" = 'raw', env = $3 where "composeId" = $1"#,
    )
    .bind(&id)
    .bind(&exported.compose)
    .bind(crypto::encrypt(&filled.env))
    .execute(&mut *tx)
    .await?;
    add_parts(&app, &mut tx, &id, server, &filled).await?;
    tx.commit().await?;
    Ok(Redirect::to(&format!("/compose/{id}")))
}

pub struct NewService<'a> {
    pub name: &'a str,
    pub app_name: &'a str,
    pub environment: &'a str,
    /// The database value, empty for this server.
    pub server: Option<&'a str>,
    pub file: &'a str,
}

/// Creates a Compose service with its variables, files and domains.
pub async fn add_service(
    app: &App,
    actor: &Actor,
    new: NewService<'_>,
    filled: &Filled,
) -> AppResult<Redirect> {
    let compose = random(21);
    let mut tx = app.pool.begin().await?;
    sqlx::query(
        r#"insert into compose ("composeId", name, "appName", "createdAt", "environmentId", "serverId", "sourceType",
             "composeType", "refreshToken", "autoDeploy", "composeFile", env)
           values ($1, $2, $3, $4, $5, $6, 'raw', 'docker-compose', $7, true, $8, $9)"#,
    )
    .bind(&compose)
    .bind(new.name)
    .bind(new.app_name)
    .bind(now_iso())
    .bind(new.environment)
    .bind(new.server)
    .bind(random(21))
    .bind(new.file)
    .bind(crypto::encrypt(&filled.env))
    .execute(&mut *tx)
    .await?;
    add_parts(app, &mut tx, &compose, new.server, filled).await?;
    tx.commit().await?;
    actor.created(app, Created::Service, &compose).await?;
    Ok(Redirect::to(&format!("/compose/{compose}")))
}

async fn add_parts(
    app: &App,
    tx: &mut sqlx::PgConnection,
    compose: &str,
    server: Option<&str>,
    filled: &Filled,
) -> AppResult<()> {
    for (file, content) in &filled.files {
        insert_file(&mut *tx, compose, file, content).await?;
    }
    for (host, path, service, port) in &filled.domains {
        if traefik::in_use(&app.pool, server, host, path, "new").await? {
            return bad(format!(
                "The domain {host} is already in use on this server."
            ));
        }
        sqlx::query(
            r#"insert into domain ("domainId", host, path, "serviceName", port, "composeId", "createdAt", "domainType")
               values ($1, $2, $3, $4, $5, $6, $7, 'compose')"#,
        )
        .bind(random(21))
        .bind(host)
        .bind(path)
        .bind(service)
        .bind(port)
        .bind(compose)
        .bind(now_iso())
        .execute(&mut *tx)
        .await?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    const TEMPLATE: &str = r#"
[variables]
main_domain = "${domain}"
pw = "${password:20}"
url = "db://u:${pw}@db"
key = "${jwt:pw}"

[config]
[[config.domains]]
serviceName = "web"
port = 8080
host = "${main_domain}"

[config.env]
PASSWORD = "${pw}"
URL = "${url}"
KEY = "${key}"
DEBUG = false
LEFT = "${UNKNOWN}"

[[config.mounts]]
filePath = "/conf/a.txt"
content = "pw=${pw} app=${APP_NAME}"
"#;

    fn context() -> Place {
        Place {
            slug: "demo".into(),
            ip: "203.0.113.5".into(),
        }
    }

    #[test]
    fn fills_a_template() {
        let filled = fill(&TEMPLATE.parse().unwrap(), "demo-1", &context()).unwrap();
        let vars = crate::envs::parse(&filled.env);
        let pw = lookup(&vars, "PASSWORD").unwrap();
        assert_eq!(pw.len(), 20);
        assert_eq!(lookup(&vars, "URL").unwrap(), format!("db://u:{pw}@db"));
        assert_eq!(lookup(&vars, "KEY").unwrap().split('.').count(), 3);
        assert_eq!(lookup(&vars, "DEBUG"), Some("false"));
        assert_eq!(lookup(&vars, "LEFT"), Some("${UNKNOWN}"));
        assert_eq!(
            filled.files,
            [("conf/a.txt".to_string(), format!("pw={pw} app=demo-1"))]
        );
        let (host, path, service, port) = &filled.domains[0];
        assert!(
            host.starts_with("demo-") && host.ends_with("-203-0-113-5.sslip.io"),
            "{host}"
        );
        assert_eq!((path.as_str(), service.as_str(), *port), ("/", "web", 8080));
    }

    #[test]
    fn refuses_files_outside_the_service_folder() {
        let bad = TEMPLATE.replace("/conf/a.txt", "../../../etc/cron.d/x");
        assert!(fill(&bad.parse().unwrap(), "demo-1", &context()).is_err());
    }
}
