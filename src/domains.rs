use axum::Form;
use axum::extract::{Path, State};
use axum::response::Redirect;
use maud::{Html, html};
use regex::Regex;
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::{PgConnection, Postgres, Transaction};

use crate::access::Actor;
use crate::error::{AppError, AppResult, bad};
use crate::previews::Preview;
use crate::swarm::{self, Service};
use crate::traefik::{self, Routes};
use crate::util::{is_docker_name, now_iso, random};
use crate::{App, previews, servers, tunnel, ui};

async fn rows(
    db: impl sqlx::PgExecutor<'_>,
    table: &'static str,
    id: &str,
) -> AppResult<Vec<Value>> {
    // `table` is one of three constants below.
    Ok(sqlx::query_scalar(sqlx::AssertSqlSafe(format!(
        r#"select to_jsonb(t) from "{table}" t where "applicationId" = $1 order by "createdAt""#
    )))
    .bind(id)
    .fetch_all(db)
    .await?)
}

/// Writes the routing as the open transaction sees it, then commits. If the server cannot be
/// reached, nothing changes in the database either.
pub async fn publish(
    app: &App,
    actor: &Actor,
    s: &Service,
    mut tx: Transaction<'static, Postgres>,
) -> AppResult<()> {
    let (_, target) = servers::open(app, actor, s.server_id()).await?;
    let mut routes = Routes {
        app_name: s.app_name()?.into(),
        domains: rows(&mut *tx, "domain", &s.id).await?,
        redirects: rows(&mut *tx, "redirect", &s.id).await?,
        users: users(&mut tx, &s.id).await?,
    };
    traefik::apply(&target, &routes).await?;
    // Previews are behind the same password.
    for p in previews::of_application(&mut *tx, &s.id).await? {
        routes.app_name = p.app_name;
        routes.domains = vec![p.domain];
        traefik::apply(&target, &routes).await?;
    }
    tx.commit().await?;
    Ok(())
}

pub async fn publish_preview(app: &App, actor: &Actor, s: &Service, p: &Preview) -> AppResult<()> {
    let mut db = app.pool.acquire().await?;
    let routes = Routes {
        app_name: p.app_name.clone(),
        domains: vec![p.domain.clone()],
        redirects: rows(&mut *db, "redirect", &s.id).await?,
        users: users(&mut db, &s.id).await?,
    };
    drop(db);
    let (_, target) = servers::open(app, actor, s.server_id()).await?;
    traefik::apply(&target, &routes).await
}

async fn users(db: &mut PgConnection, id: &str) -> AppResult<Vec<String>> {
    let mut users = Vec::new();
    for u in rows(&mut *db, "security", id).await? {
        let password = u["password"].as_str().unwrap_or("").to_string();
        let hash = tokio::task::spawn_blocking(move || bcrypt::hash(password, 10))
            .await
            .map_err(anyhow::Error::from)?
            .map_err(anyhow::Error::from)?;
        users.push(format!("{}:{hash}", u["username"].as_str().unwrap_or("")));
    }
    Ok(users)
}

async fn open(app: &App, actor: &Actor, id: &str) -> AppResult<(Service, swarm::Lock)> {
    let s = swarm::load(app, actor, "application", id).await?;
    let lock = swarm::lock(app, &format!("routes:{id}"))?;
    Ok((s, lock))
}

fn back(id: &str) -> AppResult<Redirect> {
    Ok(Redirect::to(&format!("/applications/{id}/domains")))
}

fn text<'a>(v: &'a Value, key: &str) -> &'a str {
    v[key].as_str().unwrap_or("")
}

pub fn fields(d: Option<&Value>) -> Html {
    let get = |key: &str| d.map(|d| text(d, key)).unwrap_or("");
    let https = d.is_some_and(|d| d["https"] == true);
    let mode = match (https, get("certificateType")) {
        (false, _) if d.is_some() => "off",
        (true, "none") => "own",
        (true, "custom") => "custom",
        _ => "letsencrypt",
    };
    html! {
        label { "Domain" input name="host" required[d.is_some()] value=(get("host")) placeholder="shop.example.com" autocapitalize="off"; }
        @if d.is_none() { p.muted { "Leave it empty for a free test address. Turn HTTPS off for that one." } }
        label { "Container port" input name="port" type="number" min="1" max="65535" required value=(d.and_then(|d| d["port"].as_i64()).unwrap_or(3000)); }
        label { "HTTPS" select name="https" {
            option value="letsencrypt" selected[mode == "letsencrypt"] { "Free certificate from Let's Encrypt" }
            option value="own" selected[mode == "own"] { "My own certificate" }
            option value="off" selected[mode == "off"] { "Off, only HTTP" }
            @if mode == "custom" { option value="custom" selected { "Custom resolver: " (get("customCertResolver")) } }
        } }
        details {
            summary { "Paths" }
            label { "Only answer under this path" input name="path" value=(d.map(|d| text(d, "path")).unwrap_or("/")) autocapitalize="off"; }
            label.check { input type="checkbox" name="strip" value="yes" checked[d.is_some_and(|d| d["stripPath"] == true)]; "Remove that path before the application sees it" }
            label { "Path inside the application" input name="internal" value=(d.map(|d| text(d, "internalPath")).unwrap_or("/")) autocapitalize="off"; }
        }
    }
}

pub async fn show(State(app): State<App>, actor: Actor, Path(id): Path<String>) -> AppResult<Html> {
    let s = swarm::load(&app, &actor, "application", &id).await?;
    let domains = rows(&app.pool, "domain", &id).await?;
    let redirects = rows(&app.pool, "redirect", &id).await?;
    let users = rows(&app.pool, "security", &id).await?;
    let ip: Option<String> =
        sqlx::query_scalar(r#"select "ipAddress" from server where "serverId" = $1"#)
            .bind(s.server_id())
            .fetch_optional(&app.pool)
            .await?;
    let link = tunnel::section(&app, &actor, &s, !users.is_empty()).await?;
    let base = format!("/applications/{id}");
    Ok(ui::page(
        &actor,
        &format!("{} domains", s.name()),
        html! {
            p.muted {
                "Point the domain's DNS record to " (ip.as_deref().unwrap_or("this server")) " and install Traefik on the server's "
                a href=(format!("/servers/{}/web", s.server_id())) { "Web server" } " tab. Changes here take effect at once."
            }
            @for d in &domains {
                @let did = text(d, "domainId");
                @let on = d["enabled"] == true;
                @let scheme = if d["https"] == true { "https" } else { "http" };
                @let url = format!("{scheme}://{}{}", text(d, "host"), text(d, "path"));
                section {
                    h2 { a href=(url) rel="noreferrer" { (text(d, "host")) (text(d, "path").trim_end_matches('/')) } " " (ui::badge(if on { "active" } else { "off" })) }
                    p { "Port " (d["port"]) ". " @if d["https"] == true { "HTTPS." } @else { "HTTP only." } }
                    a href=(format!("{base}/domains/{did}/check")) { "Check DNS" } " "
                    (ui::action(&format!("{base}/domains/{did}/toggle"), if on { "Turn off" } else { "Turn on" }, None, &[]))
                    (ui::action(&format!("{base}/domains/{did}/delete"), "Delete", Some("Delete this domain?"), &[]))
                    details {
                        summary { "Edit" }
                        form method="post" action=(format!("{base}/domains/{did}")) { (fields(Some(d))) button { "Save domain" } }
                    }
                }
            }
            h2 { "Add a domain" }
            form method="post" action=(format!("{base}/domains")) { (fields(None)) button { "Add domain" } }

            (link)

            h2 { "Password protection" }
            @if !users.is_empty() {
                (ui::table(&["User name", ""], html! {
                    @for u in &users {
                        tr {
                            td { (text(u, "username")) }
                            td {
                                details { summary { "Change" }
                                    form method="post" action=(format!("{base}/users")) { (user_fields(Some(u))) button { "Save user" } }
                                }
                                (ui::action(&format!("{base}/users/delete"), "Delete", Some("Delete this user? Without any user the site is open to everyone."), &[("id", text(u, "securityId"))]))
                            }
                        }
                    }
                }))
            }
            form method="post" action=(format!("{base}/users")) {
                (user_fields(None))
                button { "Add user" }
            }

            h2 { "Redirects" }
            @if !redirects.is_empty() {
                (ui::table(&["From", "To", "Kind", ""], html! {
                    @for r in &redirects {
                        tr {
                            td { code { (text(r, "regex")) } }
                            td { code { (text(r, "replacement")) } }
                            td { @if r["permanent"] == true { "Permanent" } @else { "Temporary" } }
                            td {
                                details { summary { "Change" }
                                    form method="post" action=(format!("{base}/redirects")) { (redirect_fields(Some(r))) button { "Save redirect" } }
                                }
                                (ui::action(&format!("{base}/redirects/delete"), "Delete", None, &[("id", text(r, "redirectId"))]))
                            }
                        }
                    }
                }))
            }
            form method="post" action=(format!("{base}/redirects")) {
                (redirect_fields(None))
                button { "Add redirect" }
            }
        },
    ))
}

fn user_fields(u: Option<&Value>) -> Html {
    let get = |key: &str| u.map_or("", |u| text(u, key));
    html! {
        input type="hidden" name="id" value=(get("securityId"));
        label { "User name" input name="username" required value=(get("username")) autocomplete="off" autocapitalize="off"; }
        label { "Password" input name="password" type="password" required autocomplete="new-password"; }
    }
}

fn redirect_fields(r: Option<&Value>) -> Html {
    let get = |key: &str| r.map_or("", |r| text(r, key));
    html! {
        input type="hidden" name="id" value=(get("redirectId"));
        label { "Address pattern (regular expression)" input name="regex" required value=(get("regex")) placeholder="^https?://www\\.example\\.com/(.*)" autocapitalize="off"; }
        label { "New address" input name="replacement" required value=(get("replacement")) placeholder="https://example.com/${1}" autocapitalize="off"; }
        label.check { input type="checkbox" name="permanent" value="yes" checked[r.is_some_and(|r| r["permanent"] == true)]; "Permanent" }
    }
}

#[derive(Deserialize)]
pub struct DomainInput {
    #[serde(default)]
    pub service: String,
    pub host: String,
    port: u16,
    https: String,
    path: String,
    strip: Option<String>,
    internal: String,
}

/// A name that leads to the server without any DNS record of one's own.
pub async fn test_host(app: &App, name: &str, server: Option<&str>) -> AppResult<String> {
    let Some(ip) = servers::address(app, server).await? else {
        return bad(
            "The public IP address of the server is not known. Enter it on the Web server page first.",
        );
    };
    let name: String = name.chars().take(30).collect();
    let name = name.trim_end_matches(['-', '.']).replace(['_', '.'], "-");
    // Browsers look for these on their own computer, without asking anyone on the internet.
    let end = match ip.as_str() {
        traefik::HERE => ".localhost".to_string(),
        ip => format!("-{}.sslip.io", ip.replace(['.', ':'], "-")),
    };
    Ok(format!("{name}-{}{end}", random(6)).to_lowercase())
}

/// From https://www.cloudflare.com/ips-v4 and https://api.fastly.com/public-ip-list
const PROXIES: [(&str, &[&str]); 2] = [
    (
        "Cloudflare",
        &[
            "173.245.48.0/20",
            "103.21.244.0/22",
            "103.22.200.0/22",
            "103.31.4.0/22",
            "141.101.64.0/18",
            "108.162.192.0/18",
            "190.93.240.0/20",
            "188.114.96.0/20",
            "197.234.240.0/22",
            "198.41.128.0/17",
            "162.158.0.0/15",
            "104.16.0.0/13",
            "104.24.0.0/14",
            "172.64.0.0/13",
            "131.0.72.0/22",
        ],
    ),
    (
        "Fastly",
        &[
            "23.235.32.0/20",
            "43.249.72.0/22",
            "103.244.50.0/24",
            "103.245.222.0/23",
            "103.245.224.0/24",
            "104.156.80.0/20",
            "140.248.64.0/18",
            "140.248.128.0/17",
            "146.75.0.0/17",
            "151.101.0.0/16",
            "157.52.64.0/18",
            "167.82.0.0/17",
            "167.82.128.0/20",
            "167.82.160.0/20",
            "167.82.224.0/20",
            "172.111.64.0/18",
            "185.31.16.0/22",
            "199.27.72.0/21",
            "199.232.0.0/16",
        ],
    ),
];

fn proxy_of(ip: std::net::IpAddr) -> Option<&'static str> {
    let std::net::IpAddr::V4(ip) = ip else {
        return None;
    };
    let within = |range: &str| {
        let (net, bits) = range.split_once('/').expect("a range");
        let net: std::net::Ipv4Addr = net.parse().expect("an address");
        let bits: u32 = bits.parse().expect("a number");
        (u32::from(ip) ^ u32::from(net)) >> (32 - bits) == 0
    };
    PROXIES
        .iter()
        .find(|(_, ranges)| ranges.iter().any(|r| within(r)))
        .map(|(name, _)| *name)
}

/// Whether the name leads to `expected`, the address of the server when it is known.
pub async fn look_up(host: &str, expected: Option<&str>) -> Value {
    let found = tokio::time::timeout(
        std::time::Duration::from_secs(10),
        tokio::net::lookup_host((host, 80)),
    )
    .await;
    let mut ips: Vec<_> = match found {
        Ok(Ok(found)) => found.map(|a| a.ip()).collect(),
        _ => Vec::new(),
    };
    ips.sort();
    ips.dedup();
    let list = ips.iter().map(ToString::to_string).collect::<Vec<_>>();
    let list = list.join(", ");
    let proxy = ips.iter().find_map(|ip| proxy_of(*ip));
    let good = expected.is_some_and(|e| ips.iter().any(|ip| ip.to_string() == e));
    let message = match (proxy, expected) {
        _ if ips.is_empty() => format!("{host} has no DNS record yet. A new one can take a while."),
        (Some(proxy), _) => format!(
            "{host} goes through {proxy} ({list}). That works if {proxy} sends it on to this server."
        ),
        _ if good => format!("{host} points to this server ({list})."),
        (_, Some(expected)) => {
            format!("{host} points to {list}, but the server has the address {expected}.")
        }
        _ => format!(
            "{host} points to {list}. The address of the server is not known, so compare it yourself."
        ),
    };
    json!({"isValid": good || proxy.is_some(), "resolvedIp": list, "cdnProvider": proxy, "message": message})
}

pub async fn check_page(
    app: &App,
    actor: &Actor,
    s: &Service,
    domain: &str,
    back: &str,
) -> AppResult<Html> {
    let host: String = sqlx::query_scalar(
        r#"select host from domain where "domainId" = $1 and coalesce("applicationId", "composeId") = $2"#,
    )
    .bind(domain)
    .bind(&s.id)
    .fetch_one(&app.pool)
    .await?;
    let ip = servers::address(app, s.row["serverId"].as_str()).await?;
    let found = look_up(&host, ip.as_deref()).await;
    Ok(ui::page(
        actor,
        &host,
        html! {
            p { (ui::badge(if found["isValid"] == true { "done" } else { "error" })) " " (text(&found, "message")) }
            p { a href=(back) { "Back" } }
        },
    ))
}

pub async fn check(
    State(app): State<App>,
    actor: Actor,
    Path((id, domain)): Path<(String, String)>,
) -> AppResult<Html> {
    let s = swarm::load(&app, &actor, "application", &id).await?;
    let back = format!("/applications/{id}/domains");
    check_page(&app, &actor, &s, &domain, &back).await
}

/// A checked form, ready to be stored.
pub struct Parsed {
    host: String,
    port: i32,
    https: bool,
    /// `None` keeps the stored one.
    certificate: Option<&'static str>,
    path: String,
    strip: bool,
    internal: String,
}

impl Parsed {
    pub fn new(i: &DomainInput, exists: bool) -> AppResult<Self> {
        let Some(host) = traefik::ascii_host(&i.host) else {
            return bad("Enter a domain such as shop.example.com, without https://.");
        };
        let slash = |p: &str| match p.trim().trim_end_matches('/') {
            "" => "/".to_string(),
            p => p.to_string(),
        };
        let (path, internal) = (slash(&i.path), slash(&i.internal));
        if i.port == 0 || !traefik::is_path(&path) || !traefik::is_path(&internal) {
            return bad("Paths must start with a slash, and the port must be from 1 to 65535.");
        }
        let (https, certificate) = match i.https.as_str() {
            "letsencrypt" => (true, Some("letsencrypt")),
            "own" => (true, Some("none")),
            "off" => (false, Some("none")),
            "custom" if exists => (true, None),
            _ => return bad("Choose an HTTPS option."),
        };
        Ok(Self {
            host,
            port: i32::from(i.port),
            https,
            certificate,
            path,
            strip: i.strip.is_some(),
            internal,
        })
    }

    /// Saves the domain for the service `s`. `kind` must be a constant. Returns how many rows changed.
    pub async fn store(
        &self,
        app: &App,
        tx: &mut Transaction<'static, Postgres>,
        s: &Service,
        kind: &'static str,
        domain: &str,
        new: bool,
    ) -> AppResult<u64> {
        let server = s.row["serverId"].as_str();
        if traefik::in_use(&app.pool, server, &self.host, &self.path, domain).await? {
            return bad("This domain and path are already in use on this server.");
        }
        if new {
            sqlx::query(sqlx::AssertSqlSafe(format!(
                r#"insert into domain ("domainId", host, "{kind}Id", "createdAt", "domainType") values ($1, $2, $3, $4, '{kind}')"#
            )))
            .bind(domain)
            .bind(&self.host)
            .bind(&s.id)
            .bind(now_iso())
            .execute(&mut **tx)
            .await?;
        }
        let changed = sqlx::query(sqlx::AssertSqlSafe(format!(
            r#"update domain set host = $1, port = $2, https = $3, "certificateType" = coalesce($4::"certificateType", "certificateType"),
                 path = $5, "stripPath" = $6, "internalPath" = $7
               where "domainId" = $8 and "{kind}Id" = $9"#
        )))
        .bind(&self.host)
        .bind(self.port)
        .bind(self.https)
        .bind(self.certificate)
        .bind(&self.path)
        .bind(self.strip)
        .bind(&self.internal)
        .bind(domain)
        .bind(&s.id)
        .execute(&mut **tx)
        .await?;
        Ok(changed.rows_affected())
    }
}

async fn save(
    app: App,
    actor: Actor,
    id: String,
    domain: Option<String>,
    mut i: DomainInput,
) -> AppResult<Redirect> {
    let new = domain.is_none();
    let (s, _lock) = open(&app, &actor, &id).await?;
    if new && i.host.trim().is_empty() {
        i.host = test_host(&app, s.app_name()?, s.row["serverId"].as_str()).await?;
    }
    let parsed = Parsed::new(&i, !new)?;
    let domain = domain.unwrap_or_else(|| random(21));
    let mut tx = app.pool.begin().await?;
    let changed = parsed
        .store(&app, &mut tx, &s, "application", &domain, new)
        .await?;
    finish(&app, &actor, &s, tx, changed).await
}

async fn finish(
    app: &App,
    actor: &Actor,
    s: &Service,
    tx: Transaction<'static, Postgres>,
    changed: u64,
) -> AppResult<Redirect> {
    if changed == 0 {
        return Err(AppError::NotFound);
    }
    publish(app, actor, s, tx).await?;
    back(&s.id)
}

/// Gives an application an address that needs no domain of one's own.
pub async fn add_free(app: &App, actor: &Actor, id: &str) -> AppResult<()> {
    let (s, _lock) = open(app, actor, id).await?;
    let host = test_host(app, s.app_name()?, s.row["serverId"].as_str()).await?;
    let port = crate::auto::known(app, id).await?.port;
    let mut tx = app.pool.begin().await?;
    sqlx::query(
        r#"insert into domain ("domainId", host, "applicationId", "createdAt", "domainType", port, https, "certificateType", path)
           values ($1, $2, $3, $4, 'application', $5, false, 'none', '/')"#,
    )
    .bind(random(21))
    .bind(host)
    .bind(id)
    .bind(now_iso())
    .bind(port)
    .execute(&mut *tx)
    .await?;
    publish(app, actor, &s, tx).await
}

pub async fn create(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(i): Form<DomainInput>,
) -> AppResult<Redirect> {
    save(app, actor, id, None, i).await
}

pub async fn update(
    State(app): State<App>,
    actor: Actor,
    Path((id, domain)): Path<(String, String)>,
    Form(i): Form<DomainInput>,
) -> AppResult<Redirect> {
    save(app, actor, id, Some(domain), i).await
}

/// Runs a statement that takes the application as `$1` and one of its rows as `$2`.
async fn change(
    app: App,
    actor: Actor,
    id: String,
    row: String,
    sql: &'static str,
) -> AppResult<Redirect> {
    let (s, _lock) = open(&app, &actor, &id).await?;
    let mut tx = app.pool.begin().await?;
    let changed = sqlx::query(sql)
        .bind(&id)
        .bind(&row)
        .execute(&mut *tx)
        .await?;
    finish(&app, &actor, &s, tx, changed.rows_affected()).await
}

pub async fn toggle(
    State(app): State<App>,
    actor: Actor,
    Path((id, domain)): Path<(String, String)>,
) -> AppResult<Redirect> {
    change(
        app,
        actor,
        id,
        domain,
        r#"update domain set enabled = not enabled where "applicationId" = $1 and "domainId" = $2"#,
    )
    .await
}

pub async fn delete(
    State(app): State<App>,
    actor: Actor,
    Path((id, domain)): Path<(String, String)>,
) -> AppResult<Redirect> {
    change(
        app,
        actor,
        id,
        domain,
        r#"delete from domain where "applicationId" = $1 and "domainId" = $2"#,
    )
    .await
}

#[derive(Deserialize)]
pub struct IdInput {
    id: String,
}

pub async fn delete_user(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(i): Form<IdInput>,
) -> AppResult<Redirect> {
    change(
        app,
        actor,
        id,
        i.id,
        r#"delete from security where "applicationId" = $1 and "securityId" = $2"#,
    )
    .await
}

pub async fn delete_redirect(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(i): Form<IdInput>,
) -> AppResult<Redirect> {
    change(
        app,
        actor,
        id,
        i.id,
        r#"delete from redirect where "applicationId" = $1 and "redirectId" = $2"#,
    )
    .await
}

#[derive(Deserialize)]
pub struct UserInput {
    /// Empty for a new one.
    #[serde(default)]
    id: String,
    username: String,
    password: String,
}

fn new_or(id: String) -> String {
    if id.is_empty() { random(21) } else { id }
}

pub async fn add_user(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(i): Form<UserInput>,
) -> AppResult<Redirect> {
    let name = i.username.trim();
    if !is_docker_name(name) {
        return bad("Use only letters, digits, dots, dashes and underscores in the user name.");
    }
    if i.password.is_empty() || i.password.len() > 72 {
        return bad("The password must have 1 to 72 bytes.");
    }
    let (s, _lock) = open(&app, &actor, &id).await?;
    // It would lead around the password.
    tunnel::close(&app, &actor, &s).await?;
    let mut tx = app.pool.begin().await?;
    let added = sqlx::query(
        r#"with other as (select 1 from security where "applicationId" = $5 and username = $2 and "securityId" <> $1)
           insert into security ("securityId", username, password, "createdAt", "applicationId")
           select $1, $2, $3, $4, $5 where not exists (select 1 from other)
           on conflict ("securityId") do update set username = $2, password = $3 where security."applicationId" = $5"#,
    )
    .bind(new_or(i.id))
    .bind(name)
    .bind(&i.password)
    .bind(now_iso())
    .bind(&id)
    .execute(&mut *tx)
    .await?;
    if added.rows_affected() == 0 {
        return bad("There is already a user with this name.");
    }
    finish(&app, &actor, &s, tx, 1).await
}

#[derive(Deserialize)]
pub struct RedirectInput {
    /// Empty for a new one.
    #[serde(default)]
    id: String,
    regex: String,
    replacement: String,
    permanent: Option<String>,
}

pub async fn add_redirect(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(i): Form<RedirectInput>,
) -> AppResult<Redirect> {
    let (regex, replacement) = (i.regex.trim(), i.replacement.trim());
    if regex.is_empty() || Regex::new(regex).is_err() {
        return bad("The address pattern is not a valid regular expression.");
    }
    if replacement.is_empty() || replacement.contains(char::is_whitespace) {
        return bad("Enter the new address.");
    }
    let (s, _lock) = open(&app, &actor, &id).await?;
    let mut tx = app.pool.begin().await?;
    let saved = sqlx::query(
        r#"insert into redirect ("redirectId", regex, replacement, permanent, "createdAt", "applicationId") values ($1, $2, $3, $4, $5, $6)
           on conflict ("redirectId") do update set regex = $2, replacement = $3, permanent = $4 where redirect."applicationId" = $6"#,
    )
    .bind(new_or(i.id))
    .bind(regex)
    .bind(replacement)
    .bind(i.permanent.is_some())
    .bind(now_iso())
    .bind(&id)
    .execute(&mut *tx)
    .await?;
    finish(&app, &actor, &s, tx, saved.rows_affected()).await
}
