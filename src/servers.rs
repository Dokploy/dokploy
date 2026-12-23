use std::collections::HashMap;

use axum::Form;
use axum::extract::{Path, State};
use axum::response::Redirect;
use maud::{Html, html};
use serde::Deserialize;
use sqlx::Row;

use crate::access::Actor;
use crate::error::{AppError, AppResult, bad};
use crate::exec::{Remote, Target};
use crate::orgs::clean_name;
use crate::util::{app_name, is_host, is_username, now_iso, random};
use crate::{App, apps, jobs, quick_connect, telemetry, ui};

pub struct ServerView {
    pub id: String,
    pub name: String,
    pub address: String,
}

/// Resolves a server id for the active organization. "local" is the machine OpenDeploy runs on.
pub async fn open(app: &App, actor: &Actor, id: &str) -> AppResult<(ServerView, Target)> {
    if id == "local" {
        if !actor.local {
            return Err(AppError::NotFound);
        }
        let view = ServerView {
            id: "local".into(),
            name: "This server".into(),
            address: "The machine OpenDeploy runs on".into(),
        };
        return Ok((view, Target::Local));
    }
    let row = sqlx::query(
        r#"select s.name, s."ipAddress", s.port, s.username, k."privateKey", h.fingerprint,
                  exists(select 1 from opendeploy.managed_access where server_id = s."serverId")
           from server s
           left join "ssh-key" k on k."sshKeyId" = s."sshKeyId" and k."organizationId" = s."organizationId"
           left join opendeploy.host_key h on h.server_id = s."serverId"
           where s."serverId" = $1 and s."organizationId" = $2"#,
    )
    .bind(id)
    .bind(&actor.org_id)
    .fetch_one(&app.pool)
    .await?;
    let (host, port, user): (String, i32, String) = (row.get(1), row.get(2), row.get(3));
    let view = ServerView {
        id: id.into(),
        name: row.get(0),
        address: format!("{user}@{host}:{port}"),
    };
    if row.get::<bool, _>(6) && row.get::<Option<String>, _>(5).is_none() {
        return bad("This server needs a verified host key.");
    }
    let target = Target::Remote(Box::new(Remote {
        server_id: id.into(),
        host,
        port: port as u16,
        user,
        private_key: crate::crypto::decrypt_ssh(row.get::<Option<&str>, _>(4).unwrap_or_default())?,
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
        r#"select "serverId", name from server where "organizationId" = $1 and "serverType" = 'build' order by name"#,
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
        r#"select "serverId", name from server where "organizationId" = $1 and "serverType" = 'deploy' order by name"#,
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
    axum::extract::ConnectInfo(peer): axum::extract::ConnectInfo<std::net::SocketAddr>,
    headers: axum::http::HeaderMap,
) -> AppResult<Html> {
    let rows = sqlx::query(
        r#"select "serverId", name, username || '@' || "ipAddress" || ':' || port, "serverType"::text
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
                            td { (r.get::<String, _>(3)) }
                        }
                    }
                }))
            }
            @if actor.is_admin() && actor.local {
                @if quick_connect::https(peer, &headers) {
                    (quick_connect::form())
                } @else {
                    h2 { "Quick Connect" }
                    p.muted { "Use HTTPS through a trusted proxy to connect a VPS with a password." }
                }
            }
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
    let view = ServerView {
        id: id.clone(),
        name: name.clone(),
        address: format!("{user}@{host}:{}", row.get::<i32, _>(2)),
    };
    if quick_connect::managed(&app, &actor, &id).await? {
        return Ok(ui::server_page(
            &actor,
            &view,
            "Settings",
            html! {
                h2 { "Verified SSH connection" }
                p { (view.address) }
                p { code { (row.get::<Option<String>, _>(5).unwrap_or_default()) } }
                p.muted { "Disconnect before changing the address, account or host fingerprint." }
                h2 { "Rotate SSH key" }
                p.muted { "Verify a replacement before revoking the old key. Retry here to complete interrupted cleanup." }
                form method="post" action=(format!("/servers/{id}/rotate-key")) {
                    (quick_connect::code_field())
                    button { "Rotate key or finish cleanup" }
                }
                h2 { "Disconnect" }
                p { "Revoke the dedicated key on this VPS, then remove this connection. Installed software stays on the host." }
                form method="post" action=(format!("/servers/{id}/disconnect")) data-confirm="Revoke this server key and disconnect?" {
                    (quick_connect::code_field())
                    button { "Revoke access and disconnect" }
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

async fn has_services(app: &App, actor: &Actor, id: &str) -> AppResult<bool> {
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
    .bind(&id)
    .fetch_one(&app.pool)
    .await?;
    if builds {
        return bad(
            "Applications are built on this server. Choose another build server for them first.",
        );
    }
    if has_services(&app, &actor, &id).await? {
        return bad("This server still has applications or databases. Delete them first.");
    }
    if telemetry::in_use(&app, &actor, &id).await? {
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
    let facts = match target.root(FACTS).await.and_then(|o| o.ok()) {
        Ok(text) => Ok(text),
        Err(AppError::Remote(m) | AppError::BadRequest(m)) => Err(m),
        Err(e) => return Err(e),
    };
    let builds = jobs::builds_at_once(&app, &id).await?;
    let here = services_here(&app).await?;
    let managed = quick_connect::managed(&app, &actor, &id).await?;
    let ready = facts.as_ref().is_ok_and(|f| f.contains("Swarm=active"));
    Ok(ui::server_page(
        &actor,
        &view,
        "Overview",
        html! {
            @match &facts {
                Err(message) => p.error.pre role="alert" { (message) }
                Ok(text) => {
                    (ui::table(&["", ""], html! {
                        @for (k, v) in text.lines().filter_map(|l| l.split_once('=')) {
                            tr { th { (k) } td { @if v.is_empty() { "Not available" } @else { (v) } } }
                        }
                    }))
                    @if managed && !ready {
                        p.muted { "Connected. Automatic changes are disabled here. Review Docker and Swarm before deploying." }
                    }
                    @if !ready && !managed {
                        h2 { "Prepare for deployments" }
                        p { "Installs Docker if it is missing, turns on Swarm mode and creates the shared network." }
                        (ui::action(&format!("/servers/{id}/prepare"), "Prepare server",
                            Some("Install Docker and turn on Swarm mode on this server?"), &[]))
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

pub const PREPARE: &str = r#"set -e
if command -v snap >/dev/null && snap list docker >/dev/null 2>&1; then
  echo "Docker is installed through snap, which OpenDeploy does not support. Remove it and try again." >&2; exit 1
fi
if command -v docker >/dev/null; then echo "Docker is already installed."
else
  echo "Installing Docker."
  command -v curl >/dev/null || { command -v apt-get >/dev/null && apt-get update && apt-get install -y curl ca-certificates; }
  tmp=$(mktemp); curl -fsSL https://get.docker.com -o "$tmp"; sh "$tmp"; rm -f "$tmp"
fi
docker info >/dev/null 2>&1 || systemctl enable --now docker
state=$(docker info --format '{{.Swarm.LocalNodeState}}')
if [ "$state" = active ]; then echo "Swarm mode is already on."
else
  addr=$(ip route get 1.1.1.1 2>/dev/null | sed -n 's/.* src \([^ ]*\).*/\1/p')
  docker swarm init --advertise-addr "${addr:-127.0.0.1}" >/dev/null
  echo "Swarm mode is on."
fi
if docker network inspect dokploy-network >/dev/null 2>&1; then echo "The network already exists."
else docker network create --driver overlay --attachable dokploy-network >/dev/null; echo "Network created."; fi
echo "The server is ready."
"#;

pub async fn prepare(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
) -> AppResult<Redirect> {
    quick_connect::manual_only(&app, &actor, &id).await?;
    let (view, target) = open(&app, &actor, &id).await?;
    let url = jobs::root_script(
        &app,
        &actor,
        target,
        format!("Prepare {}", view.name),
        PREPARE.into(),
        None,
    )
    .await?;
    Ok(Redirect::to(&url))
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
    axum::extract::ConnectInfo(peer): axum::extract::ConnectInfo<std::net::SocketAddr>,
    headers: axum::http::HeaderMap,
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
