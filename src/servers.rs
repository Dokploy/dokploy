use std::collections::HashMap;
use std::net::SocketAddr;

use axum::Form;
use axum::extract::{ConnectInfo, Path, State};
use axum::http::HeaderMap;
use axum::response::Redirect;
use maud::{Html, html};
use serde::Deserialize;
use sqlx::Row;

use crate::access::Actor;
use crate::error::{AppError, AppResult, bad};
use crate::exec::{Remote, Target};
use crate::orgs::clean_name;
use crate::setup::{self, Found};
use crate::util::{app_name, is_host, is_username, now_iso, random};
use crate::{App, apps, jobs, quick_connect, telemetry, ui};

pub struct ServerView {
    pub id: String,
    pub name: String,
    pub address: String,
    /// Nothing on it may be changed.
    pub watched: bool,
}

tokio::task_local!(static LOOKING: ());

/// Marks everything in `work` as only looking at servers.
pub async fn looking<T>(work: impl Future<Output = T>) -> T {
    LOOKING.scope((), work).await
}

/// A server that somebody only wants to watch opens for requests that read and for measurements.
/// Every change goes through here first, whether it comes from a page, the API or a schedule.
pub async fn open(app: &App, actor: &Actor, id: &str) -> AppResult<(ServerView, Target)> {
    let (view, target) = reach(app, actor, id).await?;
    if LOOKING.try_with(|()| ()).is_err() {
        view.changeable()?;
    }
    Ok((view, target))
}

impl ServerView {
    pub fn changeable(&self) -> AppResult<()> {
        if self.watched {
            return bad(
                "This server is only being watched, so nothing on it can be changed. An administrator can allow changes on its Settings tab.",
            );
        }
        Ok(())
    }
}

/// Resolves a server id for the active organization, also of a server that is only watched.
/// "local" is the machine OpenDeploy runs on.
pub async fn reach(app: &App, actor: &Actor, id: &str) -> AppResult<(ServerView, Target)> {
    if id == "local" {
        if !actor.local {
            return Err(AppError::NotFound);
        }
        let view = ServerView {
            id: "local".into(),
            name: "This server".into(),
            address: "The machine OpenDeploy runs on".into(),
            watched: false,
        };
        return Ok((view, Target::Local));
    }
    let row = sqlx::query(
        r#"select s.name, s."ipAddress", s.port, s.username, k."privateKey", h.fingerprint,
                  a.mode
           from server s
           left join opendeploy.managed_access a on a.server_id = s."serverId"
           left join "ssh-key" k on k."sshKeyId" = s."sshKeyId" and k."organizationId" = s."organizationId"
           left join opendeploy.host_key h on h.server_id = s."serverId"
           where s."serverId" = $1 and s."organizationId" = $2"#,
    )
    .bind(id)
    .bind(&actor.org_id)
    .fetch_one(&app.pool)
    .await?;
    let (host, port, user): (String, i32, String) = (row.get(1), row.get(2), row.get(3));
    let mode: Option<String> = row.get(6);
    let view = ServerView {
        id: id.into(),
        name: row.get(0),
        address: format!("{user}@{host}:{port}"),
        watched: mode.as_deref() == Some("monitor"),
    };
    if mode.is_some() && row.get::<Option<String>, _>(5).is_none() {
        return bad("This server needs a verified host key.");
    }
    let target = Target::Remote(Box::new(Remote {
        server_id: id.into(),
        host,
        port: port as u16,
        user,
        private_key: crate::crypto::decrypt_ssh(row.get::<Option<&str>, _>(4).unwrap_or_default())
            .map_err(|_| AppError::BadRequest(
                "The SSH key of this server was saved with another BETTER_AUTH_SECRET. Start OpenDeploy with that one, or connect the server again.".into(),
            ))?,
        pinned_key: row.get(5),
        pool: app.pool.clone(),
    }));
    Ok((view, target))
}

async fn key_options(app: &App, actor: &Actor) -> AppResult<Vec<(String, String)>> {
    Ok(sqlx::query(
        r#"select "sshKeyId", name from opendeploy.shared_ssh_keys where "organizationId" = $1 order by name"#,
    )
    .bind(&actor.org_id)
    .fetch_all(&app.pool)
    .await?
    .iter()
    .map(|r| (r.get(0), r.get(1)))
    .collect())
}

/// Servers that only build images, as (id, name).
pub async fn builders(app: &App, actor: &Actor) -> AppResult<Vec<(String, String)>> {
    Ok(sqlx::query(
        r#"select "serverId", name from server where "organizationId" = $1 and "serverType" = 'build'
             and not exists (select 1 from opendeploy.managed_access a where a.server_id = "serverId" and a.mode = 'monitor') order by name"#,
    )
    .bind(&actor.org_id)
    .fetch_all(&app.pool)
    .await?
    .iter()
    .map(|r| (r.get(0), r.get(1)))
    .collect())
}

/// Whether the machine of OpenDeploy itself may get new services.
async fn services_here(app: &App) -> AppResult<bool> {
    let remote_only: Option<bool> =
        sqlx::query_scalar(r#"select "remoteServersOnly" from "webServerSettings" limit 1"#)
            .fetch_optional(&app.pool)
            .await?;
    Ok(!remote_only.unwrap_or(false))
}

/// Servers on which new services can be created, as (id, name).
pub async fn for_services(app: &App, actor: &Actor) -> AppResult<Vec<(String, String)>> {
    let mut servers = options(app, actor).await?;
    if !services_here(app).await? {
        servers.retain(|(id, _)| id != "local");
    }
    Ok(servers)
}

/// Whether the caller may put services on this server.
pub async fn check(app: &App, actor: &Actor, server: &str) -> AppResult<()> {
    let allowed = for_services(app, actor).await?;
    if allowed.iter().any(|(id, _)| id == server) {
        return Ok(());
    }
    bad("Choose one of this organization's servers.")
}

#[derive(Deserialize)]
pub struct HereInput {
    allow: Option<String>,
}

pub async fn set_services_here(
    State(app): State<App>,
    actor: Actor,
    Form(input): Form<HereInput>,
) -> AppResult<Redirect> {
    if !actor.local {
        return Err(AppError::NotFound);
    }
    sqlx::query(r#"update "webServerSettings" set "remoteServersOnly" = $1"#)
        .bind(input.allow.is_none())
        .execute(&app.pool)
        .await?;
    Ok(Redirect::to("/servers/local"))
}

pub async fn all(app: &App, actor: &Actor) -> AppResult<Vec<(String, String)>> {
    let mut servers = options(app, actor).await?;
    servers.extend(builders(app, actor).await?);
    Ok(servers)
}

/// The public address of a server, or of this one.
pub async fn address(app: &App, server: Option<&str>) -> AppResult<Option<String>> {
    let ip: Option<Option<String>> = match server {
        Some(server) => {
            sqlx::query_scalar(r#"select "ipAddress" from server where "serverId" = $1"#)
                .bind(server)
                .fetch_optional(&app.pool)
                .await?
        }
        None => {
            sqlx::query_scalar(r#"select "serverIp" from "webServerSettings" limit 1"#)
                .fetch_optional(&app.pool)
                .await?
        }
    };
    Ok(ip.flatten().filter(|ip| !ip.is_empty()))
}

/// Servers the current user can deploy to, as (id, name).
pub async fn options(app: &App, actor: &Actor) -> AppResult<Vec<(String, String)>> {
    let mut servers: Vec<(String, String)> = sqlx::query(
        r#"select "serverId", name from server where "organizationId" = $1 and "serverType" = 'deploy'
             and not exists (select 1 from opendeploy.managed_access a where a.server_id = "serverId" and a.mode = 'monitor') order by name"#,
    )
    .bind(&actor.org_id)
    .fetch_all(&app.pool)
    .await?
    .iter()
    .map(|r| (r.get(0), r.get(1)))
    .collect();
    if actor.local {
        servers.insert(0, ("local".into(), "This server".into()));
    }
    Ok(servers)
}

struct Fields<'a> {
    name: &'a str,
    host: &'a str,
    port: i32,
    user: &'a str,
    key: &'a str,
    builds: bool,
}

fn server_fields(keys: &[(String, String)], v: Fields) -> Html {
    html! {
        label { "Name" input name="name" value=(v.name) required maxlength="100"; }
        label { "IP address or hostname" input name="host" value=(v.host) required; }
        label { "SSH port" input name="port" type="number" min="1" max="65535" value=(v.port) required; }
        label { "User (root, or a user with passwordless sudo)" input name="username" value=(v.user) required; }
        label { "SSH key"
            select name="ssh_key" required {
                @for (id, name) in keys { option value=(id) selected[id == v.key] { (name) } }
            }
        }
        label { "Purpose" select name="kind" {
            option value="deploy" { "Runs applications and databases" }
            option value="build" selected[v.builds] { "Only builds images for other servers" }
        } }
    }
}

pub async fn list(
    State(app): State<App>,
    actor: Actor,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
) -> AppResult<Html> {
    let quick = if actor.is_admin() && actor.first {
        quick_connect::section(&app, &actor, peer, &headers).await?
    } else {
        html! {}
    };
    let rows = sqlx::query(
        r#"select "serverId", name, username || '@' || "ipAddress" || ':' || port, "serverType"::text,
                  exists(select 1 from opendeploy.managed_access where server_id = "serverId" and mode = 'monitor')
           from server where "organizationId" = $1 order by "createdAt""#,
    )
    .bind(&actor.org_id)
    .fetch_all(&app.pool)
    .await?;
    let keys = key_options(&app, &actor).await?;
    let tab = match actor.is_admin() {
        true => "",
        false if actor.may("docker") => "/docker",
        false => "/web/files",
    };
    Ok(ui::page(
        &actor,
        "Remote Servers",
        html! {
            @if rows.is_empty() && !actor.local {
                p.muted { "This organization has no servers yet." }
            } @else {
                (ui::table(&["Name", "Address", "Type"], html! {
                    @if actor.local {
                        tr {
                            td { a href=(format!("/servers/local{tab}")) { "This server" } }
                            td { "The machine OpenDeploy runs on" }
                            td { "deploy" }
                        }
                    }
                    @for r in &rows {
                        tr {
                            td { a href=(format!("/servers/{}{tab}", r.get::<String, _>(0))) { (r.get::<String, _>(1)) } }
                            td { (r.get::<String, _>(2)) }
                            td { @if r.get(4) { span class="badge busy" { "Monitor only" } } @else { (r.get::<String, _>(3)) } }
                        }
                    }
                }))
            }
            (quick)
            @if actor.is_admin() { h2 { "Add a server with an SSH key" } }
            @if !actor.is_admin() {}
            @else if keys.is_empty() {
                p { a href="/ssh-keys" { "Create an SSH key" } " first, and add its public key to the server." }
            } @else {
                form method="post" action="/servers" {
                    (server_fields(&keys, Fields { name: "", host: "", port: 22, user: "root", key: "", builds: false }))
                    button { "Add server" }
                }
            }
        },
    ))
}

#[derive(Deserialize)]
pub struct ServerInput {
    name: String,
    host: String,
    port: u16,
    username: String,
    ssh_key: String,
    #[serde(default = "deploys")]
    kind: String,
}

fn deploys() -> String {
    "deploy".into()
}

impl ServerInput {
    async fn check(&self, app: &App, actor: &Actor) -> AppResult<()> {
        clean_name(&self.name)?;
        if !matches!(self.kind.as_str(), "deploy" | "build") {
            return bad("Choose what the server is for.");
        }
        if !is_host(self.host.trim()) {
            return bad("Enter a valid IP address or hostname.");
        }
        if self.port == 0 {
            return bad("Enter an SSH port between 1 and 65535.");
        }
        if !is_username(&self.username) {
            return bad("Enter a valid user name.");
        }
        if !key_options(app, actor)
            .await?
            .iter()
            .any(|(id, _)| *id == self.ssh_key)
        {
            return bad("Choose one of this organization's SSH keys.");
        }
        Ok(())
    }
}

pub async fn create(
    State(app): State<App>,
    actor: Actor,
    Form(input): Form<ServerInput>,
) -> AppResult<Redirect> {
    input.check(&app, &actor).await?;
    let id = random(21);
    sqlx::query(
        r#"insert into server ("serverId", name, "ipAddress", port, username, "appName", "createdAt", "organizationId", "sshKeyId", "serverType")
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::"serverType")"#,
    )
    .bind(&id)
    .bind(input.name.trim())
    .bind(input.host.trim())
    .bind(i32::from(input.port))
    .bind(&input.username)
    .bind(app_name("server"))
    .bind(now_iso())
    .bind(&actor.org_id)
    .bind(&input.ssh_key)
    .bind(&input.kind)
    .execute(&app.pool)
    .await?;
    Ok(Redirect::to(&format!("/servers/{id}")))
}

pub async fn settings(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
) -> AppResult<Html> {
    let row = sqlx::query(
        r#"select s.name, s."ipAddress", s.port, s.username, s."sshKeyId", h.fingerprint, s."serverType" = 'build'
           from server s left join opendeploy.host_key h on h.server_id = s."serverId"
           where s."serverId" = $1 and s."organizationId" = $2"#,
    )
    .bind(&id)
    .bind(&actor.org_id)
    .fetch_one(&app.pool)
    .await?;
    let (name, host, user): (String, String, String) = (row.get(0), row.get(1), row.get(3));
    let key: Option<String> = row.get(4);
    let mode = quick_connect::mode(&app, &actor, &id).await?;
    let watched = mode.as_deref() == Some("monitor");
    let view = ServerView {
        id: id.clone(),
        name: name.clone(),
        address: format!("{user}@{host}:{}", row.get::<i32, _>(2)),
        watched,
    };
    if mode.is_some() {
        return Ok(ui::server_page(
            &actor,
            &view,
            "Settings",
            html! {
                h2 { "Connection" }
                p { "Fingerprint of the server: " code { (row.get::<Option<String>, _>(5).unwrap_or_default()) } }
                p.muted { "OpenDeploy talks only to the server with this fingerprint. If you reinstalled the server or its address changed, disconnect it and connect it again." }
                @if watched {
                    h2 { "Monitor only" }
                    p { "OpenDeploy shows this server and changes nothing on it. Allow changes to deploy here and to manage it. Even then nothing changes until you do something yourself." }
                    form method="post" action=(format!("/servers/{id}/mode")) {
                        input type="hidden" name="mode" value="existing";
                        (quick_connect::code_field())
                        button { "Allow changes" }
                    }
                } @else {
                    h2 { "Monitor only" }
                    p { "Keep OpenDeploy from changing anything on this server. This works while no application or database of OpenDeploy runs on it." }
                    form method="post" action=(format!("/servers/{id}/mode")) {
                        input type="hidden" name="mode" value="monitor";
                        (quick_connect::code_field())
                        button { "Only watch it" }
                    }
                }
                h2 { "SSH key" }
                p { "OpenDeploy signs in with a key that was made for this server only. Replace it if somebody may have seen it. The old key is removed once the new one works." }
                form method="post" action=(format!("/servers/{id}/rotate-key")) {
                    (quick_connect::code_field())
                    button { "Replace the key" }
                }
                h2 { "Disconnect" }
                p { "Removes the key of OpenDeploy from the server and forgets the connection. Whatever is installed there stays and keeps running." }
                form method="post" action=(format!("/servers/{id}/disconnect")) data-confirm=(format!("Disconnect {name}?")) {
                    (quick_connect::code_field())
                    button.danger { "Disconnect" }
                }
            },
        ));
    }
    let keys = key_options(&app, &actor).await?;
    Ok(ui::server_page(
        &actor,
        &view,
        "Settings",
        html! {
            form method="post" action=(format!("/servers/{id}/settings")) {
                (server_fields(&keys, Fields {
                    name: &name, host: &host, port: row.get(2), user: &user, key: key.as_deref().unwrap_or(""), builds: row.get(6),
                }))
                button { "Save" }
            }
            h2 { "SSH host key" }
            @match row.get::<Option<String>, _>(5) {
                Some(fingerprint) => {
                    p { code { (fingerprint) } }
                    (ui::action(&format!("/servers/{id}/reset-host-key"), "Reset host key",
                        Some("Trust whatever host key the server presents next?"), &[]))
                }
                None => p.muted { "It will be recorded on the first successful connection." }
            }
            h2 { "Remove" }
            p.muted { "Removes the server from OpenDeploy. Nothing on the server itself is changed." }
            (ui::action(&format!("/servers/{id}/delete"), "Remove server",
                Some(&format!("Remove {name} from OpenDeploy?")), &[]))
        },
    ))
}

pub async fn update(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(input): Form<ServerInput>,
) -> AppResult<Redirect> {
    quick_connect::manual_only(&app, &actor, &id).await?;
    input.check(&app, &actor).await?;
    if input.kind == "build" && has_services(&app, &actor, &id).await? {
        return bad("This server runs applications or databases, so it cannot be only for builds.");
    }
    let mut tx = app.pool.begin().await?;
    let old = sqlx::query(
        r#"select "ipAddress", port from server where "serverId" = $1 and "organizationId" = $2 for update"#,
    )
    .bind(&id)
    .bind(&actor.org_id)
    .fetch_one(&mut *tx)
    .await?;
    sqlx::query(
        r#"update server set name = $2, "ipAddress" = $3, port = $4, username = $5, "sshKeyId" = $6, "serverType" = $7::"serverType"
           where "serverId" = $1"#,
    )
    .bind(&id)
    .bind(input.name.trim())
    .bind(input.host.trim())
    .bind(i32::from(input.port))
    .bind(&input.username)
    .bind(&input.ssh_key)
    .bind(&input.kind)
    .execute(&mut *tx)
    .await?;
    if old.get::<String, _>(0) != input.host.trim() || old.get::<i32, _>(1) != i32::from(input.port)
    {
        sqlx::query("delete from opendeploy.host_key where server_id = $1")
            .bind(&id)
            .execute(&mut *tx)
            .await?;
    }
    tx.commit().await?;
    Ok(Redirect::to(&format!("/servers/{id}/settings")))
}

pub async fn reset_host_key(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
) -> AppResult<Redirect> {
    quick_connect::manual_only(&app, &actor, &id).await?;
    sqlx::query(
        r#"delete from opendeploy.host_key h using server s
           where h.server_id = s."serverId" and s."serverId" = $1 and s."organizationId" = $2"#,
    )
    .bind(&id)
    .bind(&actor.org_id)
    .execute(&app.pool)
    .await?;
    Ok(Redirect::to(&format!("/servers/{id}/settings")))
}

pub async fn has_services(app: &App, actor: &Actor, id: &str) -> AppResult<bool> {
    Ok(sqlx::query_scalar(
        r#"select exists(select 1 from application where "serverId" = s."serverId")
               or exists(select 1 from compose where "serverId" = s."serverId")
               or exists(select 1 from postgres where "serverId" = s."serverId")
               or exists(select 1 from mysql where "serverId" = s."serverId")
               or exists(select 1 from mariadb where "serverId" = s."serverId")
               or exists(select 1 from mongo where "serverId" = s."serverId")
               or exists(select 1 from redis where "serverId" = s."serverId")
               or exists(select 1 from libsql where "serverId" = s."serverId")
           from server s where s."serverId" = $1 and s."organizationId" = $2"#,
    )
    .bind(id)
    .bind(&actor.org_id)
    .fetch_one(&app.pool)
    .await?)
}

pub async fn delete(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
) -> AppResult<Redirect> {
    quick_connect::manual_only(&app, &actor, &id).await?;
    removable(&app, &actor, &id).await?;
    sqlx::query(r#"delete from server where "serverId" = $1 and "organizationId" = $2"#)
        .bind(&id)
        .bind(&actor.org_id)
        .execute(&app.pool)
        .await?;
    Ok(Redirect::to("/servers"))
}

pub(crate) async fn removable(app: &App, actor: &Actor, id: &str) -> AppResult<()> {
    let builds: bool = sqlx::query_scalar(
        r#"select exists(select 1 from application where "buildServerId" = $1)"#,
    )
    .bind(id)
    .fetch_one(&app.pool)
    .await?;
    if builds {
        return bad(
            "Applications are built on this server. Choose another build server for them first.",
        );
    }
    if has_services(app, actor, id).await? {
        return bad("Move the applications and databases on this server before disconnecting.");
    }
    if telemetry::in_use(app, actor, id).await? {
        return bad(
            "This server still sends logs or its load. Remove its choice on the Logs & Metrics page first.",
        );
    }
    Ok(())
}

pub const FACTS: &str = r#"
. /etc/os-release 2>/dev/null
echo "Hostname=$(uname -n)"
echo "System=${PRETTY_NAME:-$(uname -s)}"
echo "Kernel=$(uname -r) ($(uname -m))"
echo "Uptime=$(uptime -p 2>/dev/null || uptime)"
echo "CPU cores=$(nproc 2>/dev/null)"
echo "Load average=$(cut -d' ' -f1-3 /proc/loadavg)"
echo "Memory=$(awk '/^MemTotal/{t=$2}/^MemAvailable/{a=$2}END{printf "%.1f GB used of %.1f GB",(t-a)/1048576,t/1048576}' /proc/meminfo)"
echo "Disk=$(df -hP / | awk 'NR==2{print $3" used of "$2" ("$5")"}')"
echo "Docker=$(docker version --format '{{.Server.Version}}' 2>/dev/null)"
echo "Swarm=$(docker info --format '{{.Swarm.LocalNodeState}}' 2>/dev/null)"
[ -f /var/run/reboot-required ] && echo "Restart=An update needs a restart to take effect"
true
"#;

pub async fn overview(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
) -> AppResult<Html> {
    let (view, target) = open(&app, &actor, &id).await?;
    let both = format!("{FACTS}\necho --found--\n{}", Found::script());
    let facts = match target.root(&both).await.and_then(|o| o.ok()) {
        Ok(text) => {
            let (facts, found) = text.split_once("--found--").unwrap_or((&text, ""));
            Ok((facts.to_string(), Found::parse(found)))
        }
        Err(AppError::Remote(m) | AppError::BadRequest(m)) => Err(m),
        Err(e) => return Err(e),
    };
    let builds = jobs::builds_at_once(&app, &id).await?;
    let here = services_here(&app).await?;
    let mode = quick_connect::mode(&app, &actor, &id).await?;
    let watched = view.watched;
    let builds_only = only_builds(&app, &id).await?;
    Ok(ui::server_page(
        &actor,
        &view,
        "Overview",
        html! {
            @match &facts {
                Err(message) => p.error.pre role="alert" { (message) }
                Ok((text, found)) => {
                    (ui::table(&["", ""], html! {
                        @for (k, v) in text.lines().filter_map(|l| l.split_once('=')) {
                            tr { th { (k) } td { @if v.is_empty() { "Not available" } @else { (v) } } }
                        }
                    }))
                    @if watched || (mode.is_some() && !found.ready(builds_only)) { (found.inventory()) }
                    @if !watched {
                    h2 { "Ready for deployments" }
                    (found.needs_table(builds_only))
                    @if found.can_be_completed(builds_only) {
                        p { "Adds only what is missing: Docker, Swarm mode, the shared network and the web server. Containers, volumes, databases and settings that are there already stay as they are." }
                        @if mode.is_some() {
                            form method="post" action=(format!("/servers/{id}/prepare")) data-confirm="Add what is missing to this server?" {
                                (quick_connect::code_field())
                                button { "Prepare server" }
                            }
                        } @else {
                            (ui::main_action(&format!("/servers/{id}/prepare"), "Prepare server", Some("Add what is missing to this server?")))
                        }
                    }
                    h2 { "Builds at the same time" }
                    form method="post" action=(format!("/servers/{id}/builds")) {
                        label { "Further deployments wait until there is room" input name="count" type="number" min="1" max="100" required value=(builds); }
                        button { "Save" }
                    }
                    @if id == "local" {
                        h2 { "Services on this server" }
                        form method="post" action="/services-here" {
                            (apps::check("allow", here, "New services can be created on this server, not only on the others"))
                            button { "Save" }
                        }
                    }
                    h2 { "Power" }
                    (ui::action(&format!("/servers/{id}/reboot"), "Restart server",
                        Some(&format!("Restart {}? Everything running on it goes offline until it is back.", view.name)), &[]))
                    }
                }
            }
        },
    ))
}

#[derive(Deserialize)]
pub struct BuildsInput {
    count: i32,
}

pub async fn set_builds(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(input): Form<BuildsInput>,
) -> AppResult<Redirect> {
    open(&app, &actor, &id).await?;
    if !(1..=100).contains(&input.count) {
        return bad("Choose between 1 and 100 builds.");
    }
    let query = if id == "local" {
        r#"update "webServerSettings" set "buildsConcurrency" = $1 where $2 = 'local'"#
    } else {
        r#"update server set "buildsConcurrency" = $1 where "serverId" = $2"#
    };
    sqlx::query(query)
        .bind(input.count)
        .bind(&id)
        .execute(&app.pool)
        .await?;
    Ok(Redirect::to(&format!("/servers/{id}")))
}

pub async fn reboot(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
) -> AppResult<Redirect> {
    let (view, target) = open(&app, &actor, &id).await?;
    // Delayed and detached, so the SSH session can report success before the machine goes down.
    let script =
        "command -v shutdown >/dev/null || { echo 'shutdown is not available here' >&2; exit 1; }
nohup sh -c 'sleep 3; shutdown -r now' >/dev/null 2>&1 &
echo 'Restarting in 3 seconds.'";
    let url = jobs::root_script(
        &app,
        &actor,
        target,
        format!("Restart {}", view.name),
        script.into(),
        None,
    )
    .await?;
    Ok(Redirect::to(&url))
}

pub async fn prepare(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Form(input): Form<HashMap<String, String>>,
) -> AppResult<Redirect> {
    if quick_connect::managed(&app, &actor, &id).await? {
        quick_connect::transport(peer, &headers)?;
        let code = input.get("code").map_or("", String::as_str);
        crate::two_factor::require_fresh(&app, &actor, code).await?;
    }
    start_prepare(&app, &actor, &id).await
}

/// The API has no authenticator codes to ask for.
pub async fn api_prepare(app: &App, actor: &Actor, id: &str) -> AppResult<Redirect> {
    quick_connect::manual_only(app, actor, id).await?;
    start_prepare(app, actor, id).await
}

async fn start_prepare(app: &App, actor: &Actor, id: &str) -> AppResult<Redirect> {
    let (view, target) = open(app, actor, id).await?;
    let web = !only_builds(app, id).await?;
    let fresh = quick_connect::mode(app, actor, id).await?.as_deref() == Some("fresh");
    let email = actor.email.clone();
    let title = format!("Prepare {}", view.name);
    let url = jobs::spawn(app, actor, title, |job| async move {
        match fresh {
            true => setup::fresh(&target, &email, web, &job).await,
            false => setup::missing(&target, &email, web, &job).await,
        }
    })
    .await?;
    Ok(Redirect::to(&url))
}

async fn only_builds(app: &App, id: &str) -> AppResult<bool> {
    let found: Option<bool> =
        sqlx::query_scalar(r#"select "serverType" = 'build' from server where "serverId" = $1"#)
            .bind(id)
            .fetch_optional(&app.pool)
            .await?;
    Ok(found.unwrap_or(false))
}

pub async fn command_form(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
) -> AppResult<Html> {
    let (view, _) = open(&app, &actor, &id).await?;
    let managed = quick_connect::managed(&app, &actor, &id).await?;
    Ok(ui::server_page(
        &actor,
        &view,
        "Command",
        html! {
            p.muted { "Runs as root and cannot ask for input. The command and its output are kept in Activity, so do not type passwords here." }
            form method="post" action=(format!("/servers/{id}/command")) {
                label { "Command or script" textarea name="command" required spellcheck="false" {} }
                @if managed { (quick_connect::code_field()) }
                button { "Run as root" }
            }
        },
    ))
}

pub async fn command(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Form(input): Form<HashMap<String, String>>,
) -> AppResult<Redirect> {
    if quick_connect::managed(&app, &actor, &id).await? {
        quick_connect::transport(peer, &headers)?;
        let code = input.get("code").map_or("", String::as_str);
        crate::two_factor::require_fresh(&app, &actor, code).await?;
    }
    let command = input
        .get("command")
        .map(|c| c.replace('\r', ""))
        .unwrap_or_default();
    if command.trim().is_empty() || command.contains('\0') {
        return bad("Enter a command.");
    }
    let (view, target) = open(&app, &actor, &id).await?;
    let summary: String = command
        .trim()
        .lines()
        .next()
        .unwrap_or("")
        .chars()
        .take(80)
        .collect();
    let url = jobs::root_script(
        &app,
        &actor,
        target,
        format!("{}: {summary}", view.name),
        command,
        None,
    )
    .await?;
    Ok(Redirect::to(&url))
}
