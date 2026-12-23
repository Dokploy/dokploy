//! Docker networks that connect chosen services with each other.

use axum::Form;
use axum::extract::{Path, State};
use axum::response::Redirect;
use maud::{Html, html};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::{AssertSqlSafe, Row};

use crate::access::Actor;
use crate::apps::check;
use crate::error::{AppError, AppResult, bad};
use crate::exec::Target;
use crate::swarm::{self, Service};
use crate::util::{is_docker_name, now_iso, quote, random};
use crate::{App, servers, ui};

const RESERVED: [&str; 6] = [
    "bridge",
    "host",
    "none",
    "ingress",
    "docker_gwbridge",
    "dokploy-network",
];

pub struct Network {
    pub id: String,
    pub name: String,
    pub overlay: bool,
    pub attachable: bool,
    row: Value,
}

impl Network {
    fn text(&self, column: &str) -> &str {
        self.row[column].as_str().unwrap_or("")
    }

    fn subnets(&self) -> String {
        let configs = self.row["ipam"]["config"].as_array();
        let subnets: Vec<&str> = configs
            .into_iter()
            .flatten()
            .filter_map(|c| c["subnet"].as_str())
            .collect();
        subnets.join(", ")
    }

    fn create_script(&self) -> String {
        let mut command = format!(
            "docker network create --driver {}",
            if self.overlay { "overlay" } else { "bridge" }
        );
        let on = |column: &str| self.row[column] == true;
        for (wanted, flag) in [
            (on("internal"), " --internal"),
            (self.attachable, " --attachable"),
            (!on("enableIPv4"), " --ipv4=false"),
            (on("enableIPv6"), " --ipv6"),
        ] {
            if wanted {
                command += flag;
            }
        }
        if let Some(mtu) = self.row["mtu"].as_i64() {
            command += &format!(" --opt com.docker.network.driver.mtu={mtu}");
        }
        for config in self.row["ipam"]["config"].as_array().into_iter().flatten() {
            for (key, flag) in [
                ("subnet", "--subnet"),
                ("gateway", "--gateway"),
                ("ipRange", "--ip-range"),
            ] {
                if let Some(value) = config[key].as_str().filter(|v| !v.is_empty()) {
                    command += &format!(" {flag} {}", quote(value));
                }
            }
        }
        format!("{command} {}", quote(&self.name))
    }
}

/// The organization's networks on one server.
pub async fn of_server(app: &App, organization: &str, server: &str) -> AppResult<Vec<Network>> {
    let rows: Vec<Value> = sqlx::query_scalar(
        r#"select to_jsonb(n) from network n where "organizationId" = $1 and coalesce("serverId", 'local') = $2 order by name"#,
    )
    .bind(organization)
    .bind(server)
    .fetch_all(&app.pool)
    .await?;
    let text = |v: &Value| v.as_str().unwrap_or("").to_string();
    Ok(rows
        .into_iter()
        .map(|row| Network {
            id: text(&row["networkId"]),
            name: text(&row["name"]),
            overlay: row["driver"] == "overlay",
            attachable: row["attachable"] == true,
            row,
        })
        .collect())
}

struct Found {
    id: String,
    name: String,
    driver: String,
}

/// Networks that exist in Docker and could be imported.
pub async fn unknown(
    app: &App,
    target: &Target,
    org: &str,
    server: &str,
) -> AppResult<Vec<String>> {
    let known = of_server(app, org, server).await?;
    let found = docker_networks(target).await?.into_iter();
    Ok(found
        .filter(|f| matches!(f.driver.as_str(), "bridge" | "overlay"))
        .filter(|f| !RESERVED.contains(&f.name.as_str()) && f.name != "ingress")
        .filter(|f| !known.iter().any(|n| n.name == f.name))
        .map(|f| f.name)
        .collect())
}

async fn docker_networks(target: &Target) -> AppResult<Vec<Found>> {
    let out = target
        .root("docker network ls --no-trunc --format '{{.ID}}\t{{.Name}}\t{{.Driver}}'")
        .await?
        .ok()?;
    Ok(out
        .lines()
        .filter_map(|l| {
            let mut parts = l.split('\t').map(str::to_string);
            Some(Found {
                id: parts.next()?,
                name: parts.next()?,
                driver: parts.next()?,
            })
        })
        .collect())
}

pub async fn list(State(app): State<App>, actor: Actor, Path(id): Path<String>) -> AppResult<Html> {
    let (view, target) = servers::open(&app, &actor, &id).await?;
    let known = of_server(&app, &actor.org_id, &id).await?;
    let found = docker_networks(&target).await?;
    let base = format!("/servers/{id}/networks");
    let others: Vec<&Found> = found
        .iter()
        .filter(|f| matches!(f.driver.as_str(), "bridge" | "overlay"))
        .filter(|f| !RESERVED.contains(&f.name.as_str()) && !known.iter().any(|n| n.name == f.name))
        .collect();
    Ok(ui::server_page(
        &actor,
        &view,
        "Networks",
        html! {
            p { "Services in the same network reach each other by name. Every service can join more networks on its own page." }
            @if known.is_empty() { p.muted { "No networks of your own yet." } } @else {
                (ui::table(&["Name", "Type", "Addresses", "Status", ""], html! {
                    @for n in &known {
                        @let real = found.iter().find(|f| f.name == n.name);
                        @let changed = real.is_some_and(|f| !n.text("dockerId").is_empty() && f.id != n.text("dockerId"));
                        tr {
                            td { (n.name) }
                            td {
                                (n.text("driver"))
                                @if n.row["internal"] == true { ", no internet" }
                                @if n.attachable { ", for Compose too" }
                            }
                            td { (n.subnets()) }
                            td { (ui::badge(if real.is_none() { "missing" } else if changed { "changed" } else { "active" })) }
                            td {
                                @if real.is_none() { (ui::action(&format!("{base}/create-again"), "Create again", None, &[("id", &n.id)])) " " }
                                @if changed { (ui::action(&format!("{base}/refresh"), "Read again", None, &[("id", &n.id)])) " " }
                                (ui::action(&format!("{base}/delete"), "Delete", Some(&format!("Delete the network {}?", n.name)), &[("id", &n.id)]))
                            }
                        }
                    }
                }))
            }
            h2 { "New network" }
            form method="post" action=(base) {
                label { "Name" input name="name" required maxlength="60" autocapitalize="off"; }
                label { "Type" select name="driver" {
                    option value="overlay" { "Overlay: for applications, databases and stacks" }
                    option value="bridge" { "Bridge: for Docker Compose only" }
                } }
                (check("attachable", true, "Docker Compose services can join an overlay network too"))
                (check("internal", false, "No access to the internet from this network"))
                details {
                    summary { "Addresses" }
                    label { "Address ranges, one per line: subnet, gateway, range for containers (empty for automatic)"
                        textarea name="subnets" spellcheck="false" placeholder="10.50.0.0/16 10.50.0.1" {} }
                    (check("ipv4", true, "IPv4"))
                    (check("ipv6", false, "IPv6"))
                    label { "Largest packet size (MTU)" input name="mtu" type="number" min="68" max="65535"; }
                }
                button { "Create network" }
            }
            @if !others.is_empty() {
                h2 { "Other networks on this server" }
                (ui::table(&["Name", "Type", ""], html! {
                    @for f in others {
                        tr {
                            td { (f.name) }
                            td { (f.driver) }
                            td { (ui::action(&format!("{base}/import"), "Add to the list", None, &[("name", &f.name)])) }
                        }
                    }
                }))
            }
        },
    ))
}

#[derive(Deserialize)]
pub struct CreateInput {
    name: String,
    driver: String,
    attachable: Option<String>,
    internal: Option<String>,
    subnets: String,
    ipv4: Option<String>,
    ipv6: Option<String>,
    mtu: String,
}

fn is_subnet(text: &str) -> bool {
    text.split_once('/').is_some_and(|(ip, bits)| {
        let most = match ip.parse::<std::net::IpAddr>() {
            Ok(std::net::IpAddr::V4(_)) => 32,
            Ok(std::net::IpAddr::V6(_)) => 128,
            Err(_) => return false,
        };
        bits.parse::<u8>().is_ok_and(|b| b <= most)
    })
}

fn addresses(text: &str) -> AppResult<Value> {
    let mut configs = Vec::new();
    for line in text.lines().map(str::trim).filter(|l| !l.is_empty()) {
        let parts: Vec<&str> = line
            .split([' ', ',', '\t'])
            .filter(|p| !p.is_empty())
            .collect();
        let valid = parts.len() <= 3
            && is_subnet(parts[0])
            && parts
                .get(1)
                .is_none_or(|g| g.parse::<std::net::IpAddr>().is_ok())
            && parts.get(2).is_none_or(|r| is_subnet(r));
        if !valid {
            return bad(format!(
                "{line} is not valid. Write a subnet such as 10.50.0.0/16, then a gateway such as 10.50.0.1 if you want one."
            ));
        }
        let mut config = json!({"subnet": parts[0]});
        for (key, value) in ["gateway", "ipRange"].iter().zip(&parts[1..]) {
            config[key] = (*value).into();
        }
        configs.push(config);
    }
    Ok(json!({"config": configs}))
}

fn back(id: &str) -> AppResult<Redirect> {
    Ok(Redirect::to(&format!("/servers/{id}/networks")))
}

async fn make(app: &App, target: &Target, network: &Network) -> AppResult<()> {
    let id = target.root(&network.create_script()).await?.ok()?;
    sqlx::query(r#"update network set "dockerId" = $1 where "networkId" = $2"#)
        .bind(id.trim())
        .bind(&network.id)
        .execute(&app.pool)
        .await?;
    Ok(())
}

pub async fn create(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(i): Form<CreateInput>,
) -> AppResult<Redirect> {
    let (_, target) = servers::open(&app, &actor, &id).await?;
    let name = i.name.trim();
    if !is_docker_name(name) || RESERVED.contains(&name) {
        return bad(
            "Choose another name. It may contain letters, digits, dots, dashes and underscores.",
        );
    }
    if !matches!(i.driver.as_str(), "overlay" | "bridge") {
        return bad("Choose a type.");
    }
    if i.ipv4.is_none() && i.ipv6.is_none() {
        return bad("Turn on IPv4, IPv6 or both.");
    }
    let mtu = match i.mtu.trim() {
        "" => None,
        m => match m.parse::<i32>() {
            Ok(m) if (68..=65535).contains(&m) => Some(m),
            _ => return bad("The packet size must be from 68 to 65535."),
        },
    };
    let ipam = addresses(&i.subnets)?;
    if of_server(&app, &actor.org_id, &id)
        .await?
        .iter()
        .any(|n| n.name == name)
    {
        return bad("There is already a network with this name.");
    }
    let network = random(21);
    let insert = sqlx::query(
        r#"insert into network ("networkId", name, driver, internal, attachable, "enableIPv4", "enableIPv6", mtu, ipam,
             "createdAt", "organizationId", "serverId")
           values ($1, $2, $3::"networkDriver", $4, $5, $6, $7, $8, $9, $10, $11, nullif($12, 'local'))"#,
    )
    .bind(&network)
    .bind(name)
    .bind(&i.driver)
    .bind(i.internal.is_some())
    // Containers can always join a bridge.
    .bind(i.driver == "bridge" || i.attachable.is_some())
    .bind(i.ipv4.is_some())
    .bind(i.ipv6.is_some())
    .bind(mtu)
    .bind(ipam)
    .bind(now_iso())
    .bind(&actor.org_id)
    .bind(&id);
    insert.execute(&app.pool).await?;
    let made = find(&app, &actor, &id, &network).await?;
    if let Err(e) = make(&app, &target, &made).await {
        sqlx::query(r#"delete from network where "networkId" = $1"#)
            .bind(&network)
            .execute(&app.pool)
            .await?;
        return Err(e);
    }
    back(&id)
}

async fn find(app: &App, actor: &Actor, server: &str, id: &str) -> AppResult<Network> {
    of_server(app, &actor.org_id, server)
        .await?
        .into_iter()
        .find(|n| n.id == id)
        .ok_or(AppError::NotFound)
}

#[derive(Deserialize)]
pub struct IdInput {
    id: String,
}

pub async fn create_again(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(i): Form<IdInput>,
) -> AppResult<Redirect> {
    let (_, target) = servers::open(&app, &actor, &id).await?;
    let network = find(&app, &actor, &id, &i.id).await?;
    make(&app, &target, &network).await?;
    back(&id)
}

pub async fn delete(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(i): Form<IdInput>,
) -> AppResult<Redirect> {
    let (_, target) = servers::open(&app, &actor, &id).await?;
    let network = find(&app, &actor, &id, &i.id).await?;
    let name = quote(&network.name);
    target
        .root(&format!(
            "if docker network inspect {name} >/dev/null 2>&1; then docker network rm {name}; fi"
        ))
        .await?
        .ok()?;
    sqlx::query(r#"delete from network where "networkId" = $1"#)
        .bind(&network.id)
        .execute(&app.pool)
        .await?;
    back(&id)
}

/// The settings of a network as Docker reports them, with the names of our columns.
async fn read(target: &Target, name: &str) -> AppResult<Value> {
    let out = target
        .root(&format!(
            "docker network inspect --format '{{{{json .}}}}' {}",
            quote(name)
        ))
        .await?
        .ok()?;
    let info: Value = serde_json::from_str(out.trim()).map_err(anyhow::Error::from)?;
    let driver = info["Driver"].as_str().unwrap_or("");
    if RESERVED.contains(&name)
        || info["Ingress"] == true
        || !matches!(driver, "bridge" | "overlay")
    {
        return bad("This network cannot be used.");
    }
    let configs: Vec<Value> = info["IPAM"]["Config"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|c| {
            let mut config = json!({});
            for (from, to) in [
                ("Subnet", "subnet"),
                ("Gateway", "gateway"),
                ("IPRange", "ipRange"),
            ] {
                if let Some(value) = c[from].as_str().filter(|v| !v.is_empty()) {
                    config[to] = value.into();
                }
            }
            config
        })
        .collect();
    let mtu = info["Options"]["com.docker.network.driver.mtu"]
        .as_str()
        .and_then(|m| m.parse::<i32>().ok());
    Ok(json!({
        "dockerId": info["Id"], "driver": driver, "internal": info["Internal"] == true,
        "attachable": driver == "bridge" || info["Attachable"] == true,
        "enableIPv4": info["EnableIPv4"] != false, "enableIPv6": info["EnableIPv6"] == true,
        "mtu": mtu, "ipam": {"driver": info["IPAM"]["Driver"], "config": configs},
    }))
}

const COPY: &str = r#"update network n set "dockerId" = v."dockerId", driver = v.driver, internal = v.internal,
    attachable = v.attachable, "enableIPv4" = v."enableIPv4", "enableIPv6" = v."enableIPv6", mtu = v.mtu, ipam = v.ipam
    from jsonb_populate_record(null::network, $1) v where n."networkId" = $2"#;

#[derive(Deserialize)]
pub struct NameInput {
    name: String,
}

pub async fn import(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(i): Form<NameInput>,
) -> AppResult<Redirect> {
    let (_, target) = servers::open(&app, &actor, &id).await?;
    if !is_docker_name(&i.name) {
        return bad("That is not a valid network name.");
    }
    let known = of_server(&app, &actor.org_id, &id).await?;
    if known.iter().any(|n| n.name == i.name) {
        return bad("This network is already in the list.");
    }
    let settings = read(&target, &i.name).await?;
    let network = random(21);
    let mut tx = app.pool.begin().await?;
    sqlx::query(
        r#"insert into network ("networkId", name, "createdAt", "organizationId", "serverId") values ($1, $2, $3, $4, nullif($5, 'local'))"#,
    )
    .bind(&network)
    .bind(&i.name)
    .bind(now_iso())
    .bind(&actor.org_id)
    .bind(&id)
    .execute(&mut *tx)
    .await?;
    sqlx::query(COPY)
        .bind(settings)
        .bind(&network)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    back(&id)
}

pub async fn refresh(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(i): Form<IdInput>,
) -> AppResult<Redirect> {
    let (_, target) = servers::open(&app, &actor, &id).await?;
    let network = find(&app, &actor, &id, &i.id).await?;
    let settings = read(&target, &network.name).await?;
    sqlx::query(COPY)
        .bind(settings)
        .bind(&network.id)
        .execute(&app.pool)
        .await?;
    back(&id)
}

/// Check boxes for `networks`. The form fields repeat, so read them as a list of pairs.
pub fn choices(networks: &[&Network], chosen: &[&str], detached: bool, shared: &str) -> Html {
    html! {
        @for n in networks {
            label.check { input type="checkbox" name="network" value=(n.id) checked[chosen.contains(&n.id.as_str())]; (n.name) }
        }
        (check("detach", detached, shared))
    }
}

pub fn strings(value: &Value) -> Vec<&str> {
    value
        .as_array()
        .map(|v| v.iter().filter_map(Value::as_str).collect())
        .unwrap_or_default()
}

pub struct Chosen {
    pub ids: Vec<String>,
    pub detach: bool,
}

impl Chosen {
    /// Only networks from `allowed` can be chosen.
    pub fn read(form: &[(String, String)], allowed: &[&Network]) -> AppResult<Self> {
        let ids: Vec<String> = form
            .iter()
            .filter(|(k, _)| k == "network")
            .map(|(_, v)| v.clone())
            .collect();
        if ids.iter().any(|id| !allowed.iter().any(|n| n.id == *id)) {
            return bad("Choose networks from the list.");
        }
        let detach = form.iter().any(|(k, _)| k == "detach");
        if detach && ids.is_empty() {
            return bad("Choose at least one other network before you leave the shared one.");
        }
        Ok(Self { ids, detach })
    }
}

/// The networks that a single Swarm service can join.
pub fn for_swarm(networks: &[Network]) -> Vec<&Network> {
    networks.iter().filter(|n| n.overlay).collect()
}

/// The form of an application or database.
pub async fn section(app: &App, s: &Service, base: &str) -> AppResult<Html> {
    let networks = of_server(app, &s.organization_id, s.server_id()).await?;
    let networks = for_swarm(&networks);
    Ok(html! {
        @if !networks.is_empty() {
            h2 { "Networks" }
            form method="post" action=(format!("{base}/networks")) {
                (choices(&networks, &strings(&s.row["networkIds"]), s.flag("detachDokployNetwork"),
                    "Leave the shared network. Domains and other services then no longer reach it."))
                button { "Save networks" }
            }
            p.muted { "Networks take effect with the next deployment." }
        }
    })
}

pub async fn save(
    app: &App,
    actor: &Actor,
    table: &'static str,
    id: &str,
    form: &[(String, String)],
) -> AppResult<()> {
    let s = swarm::load(app, actor, table, id).await?;
    let networks = of_server(app, &s.organization_id, s.server_id()).await?;
    let chosen = Chosen::read(form, &for_swarm(&networks))?;
    sqlx::query(AssertSqlSafe(format!(
        r#"update "{table}" set "networkIds" = $1, "detachDokployNetwork" = $2 where "{table}Id" = $3"#
    )))
    .bind(chosen.ids)
    .bind(chosen.detach)
    .bind(id)
    .execute(&app.pool)
    .await?;
    Ok(())
}

pub async fn save_application(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(form): Form<Vec<(String, String)>>,
) -> AppResult<Redirect> {
    save(&app, &actor, "application", &id, &form).await?;
    Ok(Redirect::to(&format!("/applications/{id}")))
}

pub async fn save_database(
    State(app): State<App>,
    actor: Actor,
    Path((kind, id)): Path<(String, String)>,
    Form(form): Form<Vec<(String, String)>>,
) -> AppResult<Redirect> {
    let table = crate::databases::Kind::parse(&kind)?.slug();
    save(&app, &actor, table, &id, &form).await?;
    Ok(Redirect::to(&format!("/databases/{kind}/{id}")))
}

/// The names behind saved network IDs.
pub async fn names(app: &App, s: &Service) -> AppResult<Vec<(String, String)>> {
    let rows = sqlx::query(
        r#"select "networkId", name from network where "organizationId" = $1 and coalesce("serverId", 'local') = $2"#,
    )
    .bind(&s.organization_id)
    .bind(s.server_id())
    .fetch_all(&app.pool)
    .await?;
    Ok(rows.iter().map(|r| (r.get(0), r.get(1))).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn address_ranges_are_checked() {
        let a = addresses("10.5.0.0/16, 10.5.0.1 10.5.1.0/24\n\nfd00::/64").unwrap();
        assert_eq!(
            a,
            json!({"config": [
                {"subnet": "10.5.0.0/16", "gateway": "10.5.0.1", "ipRange": "10.5.1.0/24"},
                {"subnet": "fd00::/64"},
            ]})
        );
        for wrong in [
            "10.5.0.0",
            "10.5.0.0/33",
            "10.5.0.0/16 x",
            "a b c d",
            "$(id)/8",
        ] {
            assert!(addresses(wrong).is_err(), "{wrong}");
        }
    }
}
