use std::sync::Arc;

use axum::Form;
use axum::extract::{Path, State};
use axum::response::Redirect;
use maud::{Html, html};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::{AssertSqlSafe, PgPool, Row};

use crate::access::{self, ASK, Actor, Created};
use crate::error::{AppError, AppResult, bad};
use crate::exec::Target;
use crate::jobs::Job;
use crate::orgs::clean_name;
use crate::swarm::{self, Defaults, Service};
use crate::util::{app_name, is_identifier, is_image_ref, now_iso, quote, random};
use crate::{App, copies, crypto, jobs, networks, servers, ui};

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Kind {
    Postgres,
    Mysql,
    Mariadb,
    Mongo,
    Redis,
}

impl Kind {
    const ALL: [Kind; 5] = [
        Kind::Postgres,
        Kind::Mysql,
        Kind::Mariadb,
        Kind::Mongo,
        Kind::Redis,
    ];

    /// Also the table name, so it must never come from input directly.
    pub fn slug(self) -> &'static str {
        match self {
            Kind::Postgres => "postgres",
            Kind::Mysql => "mysql",
            Kind::Mariadb => "mariadb",
            Kind::Mongo => "mongo",
            Kind::Redis => "redis",
        }
    }

    fn label(self) -> &'static str {
        match self {
            Kind::Postgres => "PostgreSQL",
            Kind::Mysql => "MySQL",
            Kind::Mariadb => "MariaDB",
            Kind::Mongo => "MongoDB",
            Kind::Redis => "Redis",
        }
    }

    pub fn parse(s: &str) -> AppResult<Self> {
        Self::ALL
            .into_iter()
            .find(|k| k.slug() == s)
            .ok_or(AppError::NotFound)
    }

    fn image(self) -> &'static str {
        match self {
            Kind::Postgres => "postgres:18",
            Kind::Mysql => "mysql:8",
            Kind::Mariadb => "mariadb:11",
            Kind::Mongo => "mongo:8",
            Kind::Redis => "redis:8",
        }
    }

    fn port(self) -> u16 {
        match self {
            Kind::Postgres => 5432,
            Kind::Mysql | Kind::Mariadb => 3306,
            Kind::Mongo => 27017,
            Kind::Redis => 6379,
        }
    }

    fn mount_path(self, image: &str) -> String {
        match self {
            Kind::Postgres => {
                let major = image
                    .split_once("postgres:")
                    .map(|(_, tag)| {
                        tag.chars()
                            .take_while(char::is_ascii_digit)
                            .collect::<String>()
                    })
                    .and_then(|v| v.parse::<u32>().ok());
                match major {
                    // PostgreSQL 18 images moved PGDATA into a versioned folder.
                    Some(v) if v >= 18 => format!("/var/lib/postgresql/{v}/docker"),
                    _ => "/var/lib/postgresql/data".into(),
                }
            }
            Kind::Mysql | Kind::Mariadb => "/var/lib/mysql".into(),
            Kind::Mongo => "/data/db".into(),
            Kind::Redis => "/data".into(),
        }
    }
}

async fn load(app: &App, actor: &Actor, kind: &str, id: &str) -> AppResult<(Kind, Service)> {
    let kind = Kind::parse(kind)?;
    Ok((kind, swarm::load(app, actor, kind.slug(), id).await?))
}

pub async fn environments(app: &App, actor: &Actor) -> AppResult<Vec<(String, String)>> {
    Ok(sqlx::query(
        r#"select e."environmentId", p.name || ' / ' || e.name from environment e
           join project p on p."projectId" = e."projectId"
           where p."organizationId" = $1 and ($2::text[] is null or p."projectId" = any($2))
             and ($3::text[] is null or e."environmentId" = any($3)) order by p.name, e.name"#,
    )
    .bind(&actor.org_id)
    .bind(actor.projects())
    .bind(actor.environments())
    .fetch_all(&app.pool)
    .await?
    .iter()
    .map(|r| (r.get(0), r.get(1)))
    .collect())
}

pub async fn list(State(app): State<App>, actor: Actor) -> AppResult<Html> {
    let union = Kind::ALL
        .map(|k| {
            let t = k.slug();
            format!(
                r#"select '{t}' as kind, d."{t}Id" as id, d.name, d."applicationStatus"::text as status,
                     d."serverId", d."environmentId", d."createdAt" from "{t}" d"#
            )
        })
        .join(" union all ");
    let rows = sqlx::query(AssertSqlSafe(format!(
        r#"select d.kind, d.id, d.name, d.status, coalesce(s.name, 'This server'), p.name || ' / ' || e.name
           from ({union}) d join environment e on e."environmentId" = d."environmentId"
           join project p on p."projectId" = e."projectId"
           left join server s on s."serverId" = d."serverId"
           where p."organizationId" = $1 and ($2::text[] is null or d.id = any($2)) order by d."createdAt" desc"#
    )))
    .bind(&actor.org_id)
    .bind(actor.services())
    .fetch_all(&app.pool)
    .await?;
    let (environments, servers) = (
        environments(&app, &actor).await?,
        servers::options(&app, &actor).await?,
    );
    Ok(ui::page(
        &actor,
        "Databases",
        html! {
            @if rows.is_empty() { p.muted { "No databases yet." } } @else {
                (ui::table(&["Name", "Type", "Status", "Server", "Project"], html! {
                    @for r in &rows {
                        @let kind: String = r.get(0);
                        tr {
                            td { a href=(format!("/databases/{kind}/{}", r.get::<String, _>(1))) { (r.get::<String, _>(2)) } }
                            td { (Kind::parse(&kind)?.label()) }
                            td { (ui::badge(r.get(3))) }
                            td { (r.get::<String, _>(4)) }
                            td { (r.get::<String, _>(5)) }
                        }
                    }
                }))
            }
            h2 { "New database" }
            @if !actor.may("create_services") {
                p.muted { (ASK) }
            } @else if environments.is_empty() {
                p { a href="/projects" { "Create a project" } " first." }
            } @else if servers.is_empty() {
                p { a href="/servers" { "Add a server" } " first." }
            } @else {
                form method="post" action="/databases" {
                    label { "Type" select name="kind" {
                        @for k in Kind::ALL { option value=(k.slug()) { (k.label()) } }
                    } }
                    label { "Name" input name="name" required maxlength="100"; }
                    label { "Server" select name="server" {
                        @for (id, name) in &servers { option value=(id) { (name) } }
                    } }
                    label { "Project" select name="environment" {
                        @for (id, name) in &environments { option value=(id) { (name) } }
                    } }
                    label { "Docker image (empty for the default version)" input name="image" autocapitalize="off"; }
                    label { "Database name" input name="db_name" value="app" required; }
                    label { "User" input name="user" value="app" required; }
                    p.muted { "Redis uses neither the database name nor the user, and MongoDB uses only the user. A strong password is generated for you." }
                    button { "Create and deploy" }
                }
            }
        },
    ))
}

#[derive(Deserialize)]
pub struct CreateInput {
    kind: String,
    name: String,
    server: String,
    environment: String,
    image: String,
    db_name: String,
    user: String,
    /// Only the API sets these. Empty ones are generated.
    #[serde(default)]
    password: String,
    #[serde(default)]
    root_password: String,
}

pub async fn create(
    State(app): State<App>,
    actor: Actor,
    Form(input): Form<CreateInput>,
) -> AppResult<Redirect> {
    Ok(Redirect::to(&insert(&app, &actor, input).await?.1))
}

/// Creates a database and starts it. Returns its ID and the page of the job.
pub async fn insert(app: &App, actor: &Actor, input: CreateInput) -> AppResult<(String, String)> {
    let kind = Kind::parse(&input.kind)?;
    let name = clean_name(&input.name)?;
    let image = match input.image.trim() {
        "" => kind.image(),
        image if is_image_ref(image) => image,
        _ => return bad("That is not a valid image name."),
    };
    if !is_identifier(&input.db_name) || !is_identifier(&input.user) {
        return bad(
            "The database name and user must start with a letter and use only letters, digits and underscores.",
        );
    }
    if matches!(kind, Kind::Mysql | Kind::Mariadb) && input.user == "root" {
        return bad("Choose a user other than root. The root account is always created too.");
    }
    if !environments(app, actor)
        .await?
        .iter()
        .any(|(id, _)| *id == input.environment)
    {
        return bad("Choose one of this organization's projects.");
    }
    if !servers::options(app, actor)
        .await?
        .iter()
        .any(|(id, _)| *id == input.server)
    {
        return bad("Choose one of this organization's servers.");
    }
    let server = (input.server != "local").then_some(&input.server);
    let (id, service) = (random(21), app_name(name));
    let table = kind.slug();

    let secret = |given: &str| match given {
        "" => Ok(random(32)),
        // Anything else would need escaping in the connection address.
        g if (8..=128).contains(&g.len())
            && g.chars()
                .all(|c| c.is_ascii_alphanumeric() || "-_.~".contains(c)) =>
        {
            Ok(g.to_string())
        }
        _ => {
            bad("Use 8 to 128 letters, digits, dashes, dots, underscores or tildes for a password.")
        }
    };
    let password = secret(&input.password)?;
    let mut columns: Vec<(&str, String)> = vec![];
    match kind {
        Kind::Redis => columns.push(("password", password)),
        Kind::Mongo => {
            columns.push(("databaseUser", input.user.clone()));
            columns.push(("databasePassword", password));
        }
        _ => {
            columns.push(("databaseName", input.db_name.clone()));
            columns.push(("databaseUser", input.user.clone()));
            columns.push(("databasePassword", password));
            if kind != Kind::Postgres {
                columns.push(("rootPassword", secret(&input.root_password)?));
            }
        }
    }
    let names: String = columns.iter().map(|(c, _)| format!(r#", "{c}""#)).collect();
    let slots: String = (0..columns.len())
        .map(|i| format!(", ${}", i + 8))
        .collect();
    let sql = format!(
        r#"insert into "{table}" ("{table}Id", name, "appName", "dockerImage", "createdAt", "serverId", "environmentId"{names})
           values ($1, $2, $3, $4, $5, $6, $7{slots})"#
    );
    let mut tx = app.pool.begin().await?;
    let mut query = sqlx::query(AssertSqlSafe(sql))
        .bind(&id)
        .bind(name)
        .bind(&service)
        .bind(image)
        .bind(now_iso())
        .bind(server)
        .bind(&input.environment);
    for (_, value) in columns {
        query = query.bind(value);
    }
    query.execute(&mut *tx).await?;
    sqlx::query(AssertSqlSafe(format!(
        r#"insert into mount ("mountId", type, "volumeName", "mountPath", "serviceType", "{table}Id")
           values ($1, 'volume', $2, $3, '{table}', $4)"#
    )))
    .bind(random(21))
    .bind(format!("{service}-data"))
    .bind(kind.mount_path(image))
    .bind(&id)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    actor.created(app, Created::Service, &id).await?;

    let created = access::limits(app, &actor.id, &actor.org_id, &actor.role).await?;
    let actor = Actor {
        user: actor.user.clone(),
        limits: created,
    };
    let (kind, db) = load(app, &actor, table, &id).await?;
    let url = start_deploy(app, &actor, kind, db).await?;
    Ok((id, url))
}

fn variables(kind: Kind, db: &Service) -> AppResult<Vec<(String, String)>> {
    let names: &[(&str, &str)] = match kind {
        Kind::Postgres => &[
            ("POSTGRES_DB", "databaseName"),
            ("POSTGRES_USER", "databaseUser"),
            ("POSTGRES_PASSWORD", "databasePassword"),
        ],
        // MySQL images refuse to start when MYSQL_USER is root.
        Kind::Mysql if db.text("databaseUser") == "root" => &[
            ("MYSQL_DATABASE", "databaseName"),
            ("MYSQL_ROOT_PASSWORD", "rootPassword"),
        ],
        Kind::Mysql => &[
            ("MYSQL_USER", "databaseUser"),
            ("MYSQL_DATABASE", "databaseName"),
            ("MYSQL_PASSWORD", "databasePassword"),
            ("MYSQL_ROOT_PASSWORD", "rootPassword"),
        ],
        Kind::Mariadb => &[
            ("MARIADB_DATABASE", "databaseName"),
            ("MARIADB_USER", "databaseUser"),
            ("MARIADB_PASSWORD", "databasePassword"),
            ("MARIADB_ROOT_PASSWORD", "rootPassword"),
        ],
        Kind::Mongo => &[
            ("MONGO_INITDB_ROOT_USERNAME", "databaseUser"),
            ("MONGO_INITDB_ROOT_PASSWORD", "databasePassword"),
        ],
        Kind::Redis => &[("REDIS_PASSWORD", "password")],
    };
    let own: String = names
        .iter()
        .map(|(name, column)| format!("{name}=\"{}\"\n", db.text(column)))
        .collect();
    db.resolve(&(own + &db.env))
}

fn image(kind: Kind, db: &Service) -> AppResult<&str> {
    match db.text("dockerImage") {
        "" => Ok(kind.image()),
        image if is_image_ref(image) => Ok(image),
        _ => bad("This database has an invalid image name."),
    }
}

fn build_spec(kind: Kind, db: &Service) -> AppResult<Value> {
    if db.flag("replicaSets") {
        return bad(
            "MongoDB replica sets are not supported by this version yet. The database was left unchanged.",
        );
    }
    let redis = kind == Kind::Redis;
    let ports = match db.number("externalPort") {
        Some(port) => json!([{
            "Protocol": "tcp", "TargetPort": kind.port(), "PublishedPort": port, "PublishMode": "host",
        }]),
        None => json!([]),
    };
    swarm::spec(
        db,
        Defaults {
            image: image(kind, db)?.into(),
            env: variables(kind, db)?,
            command: redis.then(|| vec!["/bin/sh".into(), "-c".into()]),
            args: redis.then(|| vec!["exec redis-server --requirepass \"$REDIS_PASSWORD\"".into()]),
            endpoint: json!({"Mode": "dnsrr", "Ports": ports}),
            // Two database processes must never share one data folder.
            update: json!({"Parallelism": 1, "Order": "stop-first", "FailureAction": "rollback"}),
            stop_grace_ns: Some(30_000_000_000),
        },
    )
}

async fn set_status(pool: &PgPool, kind: Kind, id: &str, status: &str) -> AppResult<()> {
    let table = kind.slug();
    sqlx::query(AssertSqlSafe(format!(
        r#"update "{table}" set "applicationStatus" = $1::"applicationStatus" where "{table}Id" = $2"#
    )))
    .bind(status)
    .bind(id)
    .execute(pool)
    .await?;
    Ok(())
}

async fn start_deploy(app: &App, actor: &Actor, kind: Kind, db: Service) -> AppResult<String> {
    let spec = build_spec(kind, &db)?;
    let script = format!(
        "set -e\n{}docker pull {}",
        db.write_files()?,
        quote(image(kind, &db)?)
    );
    let (_, target) = servers::open(app, actor, db.server_id()).await?;
    let lock = swarm::lock(app, &db.id)?;
    let pool = app.pool.clone();
    set_status(&pool, kind, &db.id, "running").await?;
    let title = format!("Deploy {} {}", kind.label(), db.name());
    jobs::spawn(app, actor, title, |job: Arc<Job>| async move {
        let _lock = lock;
        let result = async {
            target.root_secret_job(&script, &job).await?;
            swarm::deploy(&target, spec, None, &job).await
        }
        .await;
        let status = if result.is_ok() { "done" } else { "error" };
        set_status(&pool, kind, &db.id, status).await?;
        result?;
        job.line("The database is running.");
        Ok(())
    })
    .await
}

fn connection_url(kind: Kind, db: &Service, host: &str, port: i64) -> String {
    let (user, name) = (db.text("databaseUser"), db.text("databaseName"));
    let pass = db.text(if kind == Kind::Redis {
        "password"
    } else {
        "databasePassword"
    });
    match kind {
        Kind::Postgres => format!("postgresql://{user}:{pass}@{host}:{port}/{name}"),
        Kind::Mysql => format!("mysql://{user}:{pass}@{host}:{port}/{name}"),
        Kind::Mariadb => format!("mariadb://{user}:{pass}@{host}:{port}/{name}"),
        Kind::Mongo => format!("mongodb://{user}:{pass}@{host}:{port}/?authSource=admin"),
        Kind::Redis => format!("redis://default:{pass}@{host}:{port}"),
    }
}

pub async fn show(
    State(app): State<App>,
    actor: Actor,
    Path((kind, id)): Path<(String, String)>,
) -> AppResult<Html> {
    let (kind, db) = load(&app, &actor, &kind, &id).await?;
    let host: Option<String> =
        sqlx::query_scalar(r#"select "ipAddress" from server where "serverId" = $1"#)
            .bind(db.server_id())
            .fetch_optional(&app.pool)
            .await?;
    let base = format!("/databases/{}/{id}", kind.slug());
    let status = db.text("applicationStatus");
    let place = copies::section(&app, &actor, &db, &base).await?;
    let networks = networks::section(&app, &db, &base).await?;
    Ok(ui::page(
        &actor,
        db.name(),
        html! {
            p { (kind.label()) " (" (image(kind, &db)?) ") in " (db.project.name) " / " (db.environment.name) " " (ui::badge(status)) }
            (ui::action(&format!("{base}/deploy"), if status == "done" { "Redeploy" } else { "Start" },
                (status == "done").then_some("Redeploy? The database is offline for a few seconds."), &[]))
            (ui::action(&format!("{base}/stop"), "Stop", Some("Stop this database? Its data is kept."), &[]))
            a href=(format!("{base}/logs")) { "Logs" } " "
            a href=(format!("{base}/monitoring")) { "Monitoring" }
            h2 { "Connection" }
            p { "From other services on the same server:" }
            details { summary { "Show connection address and password" }
                p { code { (connection_url(kind, &db, db.app_name()?, kind.port().into())) } }
                @if let Some(port) = db.number("externalPort") {
                    p { "From outside:" }
                    p { code { (connection_url(kind, &db, host.as_deref().unwrap_or("SERVER_IP"), port)) } }
                }
                @if !db.text("rootPassword").is_empty() { p { "Root password: " code { (db.text("rootPassword")) } } }
            }
            h2 { "Outside access" }
            p.muted { "A public port makes the database reachable from the whole internet. ufw does not filter it. Leave it empty to keep the database private." }
            form method="post" action=(format!("{base}/port")) {
                label { "Public port" input name="port" type="number" min="1" max="65535" value=[db.number("externalPort")]; }
                button { "Save and redeploy" }
            }
            h2 { "Environment variables" }
            form method="post" action=(format!("{base}/env")) {
                label { "One NAME=value per line" textarea name="env" spellcheck="false" autocomplete="off" { "\n" (db.env) } }
                button { "Save and redeploy" }
            }
            (networks)
            (place)
            @if actor.may("delete_services") {
                h2 { "Delete" }
                form method="post" action=(format!("{base}/delete")) data-confirm=(format!("Delete the database {}?", db.name())) {
                    label.check { input type="checkbox" name="volumes" value="yes"; "Also delete its data for good" }
                    button.quiet.danger { "Delete database" }
                }
            }
        },
    ))
}

pub async fn deploy(
    State(app): State<App>,
    actor: Actor,
    Path((kind, id)): Path<(String, String)>,
) -> AppResult<Redirect> {
    let (kind, db) = load(&app, &actor, &kind, &id).await?;
    Ok(Redirect::to(&start_deploy(&app, &actor, kind, db).await?))
}

#[derive(Deserialize)]
pub struct PortInput {
    port: String,
}

pub async fn set_port(
    State(app): State<App>,
    actor: Actor,
    Path((kind, id)): Path<(String, String)>,
    Form(input): Form<PortInput>,
) -> AppResult<Redirect> {
    let port = match input.port.trim() {
        "" => None,
        p => match p.parse::<u16>() {
            Ok(p) if p > 0 => Some(i32::from(p)),
            _ => return bad("Enter a port from 1 to 65535."),
        },
    };
    let (kind, mut db) = load(&app, &actor, &kind, &id).await?;
    let table = kind.slug();
    sqlx::query(AssertSqlSafe(format!(
        r#"update "{table}" set "externalPort" = $1 where "{table}Id" = $2"#
    )))
    .bind(port)
    .bind(&id)
    .execute(&app.pool)
    .await?;
    db.row["externalPort"] = json!(port);
    Ok(Redirect::to(&start_deploy(&app, &actor, kind, db).await?))
}

#[derive(Deserialize)]
pub struct EnvInput {
    env: String,
}

pub async fn set_env(
    State(app): State<App>,
    actor: Actor,
    Path((kind, id)): Path<(String, String)>,
    Form(input): Form<EnvInput>,
) -> AppResult<Redirect> {
    let (kind, mut db) = load(&app, &actor, &kind, &id).await?;
    db.env = input.env.replace('\r', "");
    variables(kind, &db)?;
    let table = kind.slug();
    sqlx::query(AssertSqlSafe(format!(
        r#"update "{table}" set env = $1 where "{table}Id" = $2"#
    )))
    .bind(crypto::encrypt(&db.env))
    .bind(&id)
    .execute(&app.pool)
    .await?;
    Ok(Redirect::to(&start_deploy(&app, &actor, kind, db).await?))
}

pub async fn stop(
    State(app): State<App>,
    actor: Actor,
    Path((kind, id)): Path<(String, String)>,
) -> AppResult<Redirect> {
    let (kind, db) = load(&app, &actor, &kind, &id).await?;
    let (_, target) = servers::open(&app, &actor, db.server_id()).await?;
    let script = format!(
        "docker service scale --detach {}",
        quote(&format!("{}=0", db.app_name()?))
    );
    let lock = swarm::lock(&app, &db.id)?;
    let pool = app.pool.clone();
    let title = format!("Stop {} {}", kind.label(), db.name());
    let url = jobs::spawn(&app, &actor, title, |job: Arc<Job>| async move {
        let _lock = lock;
        target.root_job(&script, None, &job).await?;
        set_status(&pool, kind, &db.id, "idle").await
    })
    .await?;
    Ok(Redirect::to(&url))
}

pub async fn logs(
    State(app): State<App>,
    actor: Actor,
    Path((kind, id)): Path<(String, String)>,
) -> AppResult<Html> {
    let (kind, db) = load(&app, &actor, &kind, &id).await?;
    let (_, target): (_, Target) = servers::open(&app, &actor, db.server_id()).await?;
    let text = target
        .root(&format!(
            "docker service logs --raw --tail 500 {} 2>&1 || true",
            quote(db.app_name()?)
        ))
        .await?
        .ok()?;
    Ok(ui::page(
        &actor,
        &format!("{} logs", db.name()),
        html! {
            p { a href=(format!("/databases/{}/{id}", kind.slug())) { "Back to the database" } }
            pre.log { (text) }
        },
    ))
}

#[derive(Deserialize)]
pub struct DeleteInput {
    volumes: Option<String>,
}

pub async fn delete(
    State(app): State<App>,
    actor: Actor,
    Path((kind, id)): Path<(String, String)>,
    Form(input): Form<DeleteInput>,
) -> AppResult<Redirect> {
    let (kind, db) = load(&app, &actor, &kind, &id).await?;
    let (_, target) = servers::open(&app, &actor, db.server_id()).await?;
    let table = kind.slug();
    let mut script = format!("set -e\n{}", swarm::remove_script(db.app_name()?));
    if input.volumes.is_some() {
        script += &swarm::remove_volumes_script(&db);
    }
    let lock = swarm::lock(&app, &db.id)?;
    let pool = app.pool.clone();
    let title = format!("Delete {} {}", kind.label(), db.name());
    let url = jobs::spawn(&app, &actor, title, |job: Arc<Job>| async move {
        let _lock = lock;
        target.root_job(&script, None, &job).await?;
        sqlx::query(AssertSqlSafe(format!(
            r#"delete from "{table}" where "{table}Id" = $1"#
        )))
        .bind(&db.id)
        .execute(&pool)
        .await?;
        job.line("Deleted.");
        Ok(())
    })
    .await?;
    Ok(Redirect::to(&url))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::swarm::tests::service;

    fn sample() -> Service {
        service(json!({
            "name": "db", "appName": "db-abc123", "databaseName": "app", "databaseUser": "app",
            "databasePassword": "s3cret", "rootPassword": "r00t", "password": "s3cret", "externalPort": 15432,
        }))
    }

    #[test]
    fn every_kind_builds_a_spec() {
        for kind in Kind::ALL {
            let spec = build_spec(kind, &sample()).unwrap();
            assert_eq!(spec["EndpointSpec"]["Ports"][0]["TargetPort"], kind.port());
            assert_eq!(spec["UpdateConfig"]["Order"], "stop-first");
            assert!(
                spec["TaskTemplate"]["ContainerSpec"]["Env"]
                    .to_string()
                    .contains("s3cret")
            );
        }
    }

    #[test]
    fn own_variables_can_refer_to_the_password() {
        let mut db = sample();
        db.env = "URL=x:${{POSTGRES_PASSWORD}}".into();
        assert_eq!(variables(Kind::Postgres, &db).unwrap()[3].1, "x:s3cret");
    }

    #[test]
    fn replica_sets_are_left_alone() {
        let mut db = sample();
        db.row["replicaSets"] = true.into();
        assert!(build_spec(Kind::Mongo, &db).is_err());
    }

    #[test]
    fn postgres_mount_follows_the_major_version() {
        assert_eq!(
            Kind::Postgres.mount_path("postgres:18-alpine"),
            "/var/lib/postgresql/18/docker"
        );
        assert_eq!(
            Kind::Postgres.mount_path("postgres:16"),
            "/var/lib/postgresql/data"
        );
        assert_eq!(
            Kind::Postgres.mount_path("pgvector/pgvector:pg17"),
            "/var/lib/postgresql/data"
        );
    }
}
