use std::sync::Arc;

use axum::Form;
use axum::extract::{Path, Query, State};
use axum::response::{IntoResponse, Redirect, Response};
use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use maud::{Html, html};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::{AssertSqlSafe, PgPool, Row};

use crate::access::{self, ASK, Actor, Created};
use crate::apps::check;
use crate::error::{AppError, AppResult, bad};
use crate::exec::Target;
use crate::jobs::Job;
use crate::logs::Choice;
use crate::orgs::clean_name;
use crate::swarm::{self, Defaults, Service};
use crate::util::{app_name, is_identifier, is_image_ref, now_iso, quote, random};
use crate::{App, ai, copies, crypto, jobs, mounts, networks, resources, runs, servers, ui};

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Kind {
    Postgres,
    Mysql,
    Mariadb,
    Mongo,
    Redis,
    Libsql,
}

impl Kind {
    const ALL: [Kind; 6] = [
        Kind::Postgres,
        Kind::Mysql,
        Kind::Mariadb,
        Kind::Mongo,
        Kind::Redis,
        Kind::Libsql,
    ];

    /// The public ports a database can have: form name, column, port inside the container and text.
    fn ports(self) -> &'static [(&'static str, &'static str, u16, &'static str)] {
        const MAIN: (&str, &str, u16, &str) = ("port", "externalPort", 0, "Public port");
        match self {
            Kind::Libsql => &[
                MAIN,
                (
                    "grpc",
                    "externalGRPCPort",
                    5001,
                    "Public port for replicas (gRPC)",
                ),
                (
                    "admin",
                    "externalAdminPort",
                    5000,
                    "Public port for administration",
                ),
            ],
            _ => &[MAIN],
        }
    }

    /// Also the table name, so it must never come from input directly.
    pub fn slug(self) -> &'static str {
        match self {
            Kind::Postgres => "postgres",
            Kind::Mysql => "mysql",
            Kind::Mariadb => "mariadb",
            Kind::Mongo => "mongo",
            Kind::Redis => "redis",
            Kind::Libsql => "libsql",
        }
    }

    fn label(self) -> &'static str {
        match self {
            Kind::Postgres => "PostgreSQL",
            Kind::Mysql => "MySQL",
            Kind::Mariadb => "MariaDB",
            Kind::Mongo => "MongoDB",
            Kind::Redis => "Redis",
            Kind::Libsql => "libSQL",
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
            Kind::Libsql => "ghcr.io/tursodatabase/libsql-server:v0.24.32",
        }
    }

    fn port(self) -> u16 {
        match self {
            Kind::Postgres => 5432,
            Kind::Mysql | Kind::Mariadb => 3306,
            Kind::Mongo => 27017,
            Kind::Redis => 6379,
            Kind::Libsql => 8080,
        }
    }

    pub fn mount_path(self, image: &str) -> String {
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
            Kind::Libsql => "/var/lib/sqld".into(),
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
        servers::for_services(&app, &actor).await?,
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
                    details {
                        summary { "MongoDB and libSQL options" }
                        (check("replica_set", false, "MongoDB: run as a replica set with one member, which transactions and change streams need"))
                        label { "libSQL: address of the primary, to make this a replica of it" input name="primary" placeholder="http://primary:5001" autocapitalize="off"; }
                        (check("namespaces", false, "libSQL: several databases in one server (namespaces)"))
                    }
                    p.muted { "Redis uses neither the database name nor the user, and MongoDB and libSQL use only the user. A strong password is generated for you." }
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
    replica_set: Option<String>,
    #[serde(default)]
    primary: String,
    namespaces: Option<String>,
}

impl CreateInput {
    pub fn simple(kind: &str, name: &str, server: &str, environment: &str, image: &str) -> Self {
        Self {
            kind: kind.into(),
            name: name.into(),
            server: server.into(),
            environment: environment.into(),
            image: image.into(),
            db_name: "app".into(),
            user: "app".into(),
            password: String::new(),
            root_password: String::new(),
            replica_set: None,
            primary: String::new(),
            namespaces: None,
        }
    }
}

pub async fn create(
    State(app): State<App>,
    actor: Actor,
    Form(input): Form<CreateInput>,
) -> AppResult<Redirect> {
    Ok(Redirect::to(&insert(&app, &actor, input).await?.1))
}

/// Checks a password, or makes one if none is given.
fn secret(given: &str) -> AppResult<String> {
    match given {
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
    }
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
    if !servers::for_services(app, actor)
        .await?
        .iter()
        .any(|(id, _)| *id == input.server)
    {
        return bad("Choose one of this organization's servers.");
    }
    let server = (input.server != "local").then_some(&input.server);
    let (id, service) = (random(21), app_name(name));
    let table = kind.slug();

    let password = secret(&input.password)?;
    let primary = input.primary.trim();
    if input.replica_set.is_some() && kind != Kind::Mongo {
        return bad("Only MongoDB has the replica set option.");
    }
    if kind != Kind::Libsql && (!primary.is_empty() || input.namespaces.is_some()) {
        return bad("Only libSQL has a primary address and namespaces.");
    }
    if !primary.is_empty() && !is_primary(primary) {
        return bad("Enter the address of the primary, such as http://primary:5001.");
    }
    let mut columns: Vec<(&str, String)> = vec![];
    match kind {
        Kind::Redis => columns.push(("password", password)),
        Kind::Mongo | Kind::Libsql => {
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
    match kind {
        Kind::Mongo => {
            sqlx::query(r#"update mongo set "replicaSets" = $2 where "mongoId" = $1"#)
                .bind(&id)
                .bind(input.replica_set.is_some())
                .execute(&mut *tx)
                .await?;
        }
        Kind::Libsql => {
            sqlx::query(
                r#"update libsql set "enableNamespaces" = $2, "sqldPrimaryUrl" = $3,
                     "sqldNode" = (case when $3 is null then 'primary' else 'replica' end)::"sqldNode"
                   where "libsqlId" = $1"#,
            )
            .bind(&id)
            .bind(input.namespaces.is_some())
            .bind(Some(primary).filter(|p| !p.is_empty()))
            .execute(&mut *tx)
            .await?;
        }
        _ => {}
    }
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
        Kind::Libsql => &[
            ("SQLD_NODE", "sqldNode"),
            ("SQLD_PRIMARY_GRPC_URL", "sqldPrimaryUrl"),
        ],
    };
    let own: String = names
        .iter()
        .filter(|(name, column)| *name != "SQLD_PRIMARY_GRPC_URL" || !db.text(column).is_empty())
        .map(|(name, column)| format!("{name}=\"{}\"\n", db.text(column)))
        .collect();
    let own = match kind {
        Kind::Libsql => {
            let login = format!(
                "{}:{}",
                db.text("databaseUser"),
                db.text("databasePassword")
            );
            format!("{own}SQLD_HTTP_AUTH=\"basic:{}\"\n", STANDARD.encode(login))
        }
        _ => own,
    };
    db.resolve(&(own + &db.env))
}

pub fn image(kind: Kind, db: &Service) -> AppResult<&str> {
    match db.text("dockerImage") {
        "" => Ok(kind.image()),
        image if is_image_ref(image) => Ok(image),
        _ => bad("This database has an invalid image name."),
    }
}

fn is_primary(address: &str) -> bool {
    let host = address
        .strip_prefix("http://")
        .or_else(|| address.strip_prefix("https://"))
        .unwrap_or("");
    !host.is_empty()
        && host
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || ".-_:/[]".contains(c))
}

/// Starts MongoDB as a replica set of one. Members of a set must share a key when passwords are
/// required, and a set of one can make a new key at every start.
const REPLICA_SET: &str = r#"
umask 077
head -c 600 /dev/urandom | base64 -w0 >/tmp/replica.key
mongod --port 27017 --replSet rs0 --bind_ip_all --keyFile /tmp/replica.key &
pid=$!
trap 'kill -TERM $pid; wait $pid; exit' TERM INT
until mongosh --quiet --eval 'db.adminCommand("ping")' >/dev/null 2>&1; do
  kill -0 $pid 2>/dev/null || { wait $pid; exit; }
  sleep 1
done
if [ "$(mongosh --quiet --eval 'db.hello().setName || ""')" != rs0 ]; then
  echo 'Creating the replica set.'
  cat >/tmp/replica.js <<'END'
const { MEMBER, MONGO_INITDB_ROOT_USERNAME: user, MONGO_INITDB_ROOT_PASSWORD: pwd } = process.env;
const admin = db.getSiblingDB("admin");
let known = false;
try { admin.auth(user, pwd); known = true; } catch {}
rs.initiate({ _id: "rs0", members: [{ _id: 0, host: MEMBER + ":27017" }] });
while (!db.hello().isWritablePrimary) sleep(500);
if (!known) admin.createUser({ user, pwd, roles: ["root"] });
END
  mongosh --quiet /tmp/replica.js || { kill -TERM $pid; wait $pid; exit 1; }
  rm /tmp/replica.js
fi
"#;

const SQLD: &str =
    "exec sqld --db-path iku.db --http-listen-addr 0.0.0.0:8080 --admin-listen-addr 0.0.0.0:5000";

fn build_spec(kind: Kind, db: &Service) -> AppResult<Value> {
    let ports: Vec<Value> = kind
        .ports()
        .iter()
        .filter_map(|(_, column, inside, _)| {
            let port = db.number(column)?;
            let inside = if *inside == 0 { kind.port() } else { *inside };
            Some(json!({"Protocol": "tcp", "TargetPort": inside, "PublishedPort": port, "PublishMode": "host"}))
        })
        .collect();
    let redis = kind == Kind::Redis;
    let mut spec = swarm::spec(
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
    )?;
    let own = Some(db.text("command")).filter(|c| !c.is_empty());
    let (shell, script) = match kind {
        Kind::Mongo if db.flag("replicaSets") => {
            let member = format!("export MEMBER={}", quote(db.app_name()?));
            let last = own.unwrap_or("wait $pid");
            ("/bin/bash", format!("{member}{REPLICA_SET}{last}"))
        }
        Kind::Libsql => {
            let namespaces = match db.flag("enableNamespaces") {
                true => " --enable-namespaces",
                false => "",
            };
            // sqld refuses to start as a replica that serves other replicas.
            let command = || match db.text("sqldNode") {
                "replica" => SQLD.to_string(),
                _ => format!("{SQLD} --grpc-listen-addr 0.0.0.0:5001"),
            };
            (
                "/bin/sh",
                format!("{}{namespaces}", own.map_or_else(command, str::to_string)),
            )
        }
        _ => return Ok(spec),
    };
    let container = &mut spec["TaskTemplate"]["ContainerSpec"];
    container["Command"] = json!([shell]);
    container["Args"] = json!(["-c", script]);
    Ok(spec)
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
    deploy_after(app, actor, kind, db, "Deploy", String::new(), None).await
}

/// Runs a script and deploys the database afterwards. `saved` is a column to change in between,
/// when the script has succeeded.
async fn deploy_after(
    app: &App,
    actor: &Actor,
    kind: Kind,
    mut db: Service,
    verb: &str,
    first: String,
    saved: Option<(&'static str, String)>,
) -> AppResult<String> {
    db.unlock(app).await?;
    if let Some((column, value)) = &saved {
        db.row[*column] = value.as_str().into();
    }
    let spec = build_spec(kind, &db)?;
    let script = format!(
        "set -e\n{}docker pull {}",
        db.write_files()?,
        quote(image(kind, &db)?)
    );
    let (_, target) = servers::open(app, actor, db.server_id()).await?;
    let lock = swarm::lock(app, &db.id)?;
    let pool = app.pool.clone();
    let before = db.text("applicationStatus").to_string();
    set_status(&pool, kind, &db.id, "running").await?;
    let title = format!("{verb} {} {}", kind.label(), db.name());
    let app_ = app.clone();
    jobs::spawn(app, actor, title, |job: Arc<Job>| async move {
        let _lock = lock;
        let mut changed = true;
        let result = async {
            if !first.is_empty() {
                let done = target.root_secret_job(&first, &job).await;
                if done.is_err() && saved.is_some() {
                    // The database itself was left as it was.
                    changed = false;
                }
                done?;
            }
            if let Some((column, value)) = saved {
                swarm::update(&app_, kind.slug(), &db.id, &json!({column: value})).await?;
            }
            target.root_secret_job(&script, &job).await?;
            swarm::deploy(&target, spec, None, &job).await
        }
        .await;
        let status = match &result {
            Ok(()) => "done",
            Err(_) if changed => "error",
            Err(_) => &before,
        };
        set_status(&pool, kind, &db.id, status).await?;
        result?;
        job.line("The database is running.");
        Ok(())
    })
    .await
}

pub async fn redeploy(app: &App, actor: &Actor, kind: &str, id: &str) -> AppResult<String> {
    let (kind, db) = load(app, actor, kind, id).await?;
    start_deploy(app, actor, kind, db).await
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
        // The replica set knows its member only by the name inside the Docker network.
        Kind::Mongo if db.flag("replicaSets") && host == db.text("appName") => {
            format!("mongodb://{user}:{pass}@{host}:{port}/?authSource=admin&replicaSet=rs0")
        }
        Kind::Mongo => {
            format!("mongodb://{user}:{pass}@{host}:{port}/?authSource=admin&directConnection=true")
        }
        Kind::Libsql => format!("http://{user}:{pass}@{host}:{port}"),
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
            p.muted { (kind.label()) " (" (image(kind, &db)?) ") in " a href=(format!("/projects/{}", db.project.id)) { (db.project.name) } " / " (db.environment.name) " " (ui::badge(status)) }
            div.actions {
            (ui::main_action(&format!("{base}/deploy"), if status == "done" { "Redeploy" } else { "Start" },
                (status == "done").then_some("Redeploy? The database is offline for a few seconds.")))
            (ui::action(&format!("{base}/restart"), "Restart", Some("Restart this database? Applications lose their connections for a moment."), &[]))
            (ui::action(&format!("{base}/stop"), "Stop", Some("Stop this database? Its data is kept."), &[]))
            }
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
            details { summary { "Change the password" }
                form method="post" action=(format!("{base}/password")) data-confirm="Change the password? The database restarts, and services that use the old password lose their connection until you change it there too." {
                    label { "New password (empty for a generated one)" input name="password" type="password" autocomplete="new-password"; }
                    @if matches!(kind, Kind::Mysql | Kind::Mariadb) { (check("root", false, "Change the root password instead")) }
                    button { "Change password" }
                }
            }
            h2 { "Outside access" }
            p.muted { "A public port makes the database reachable from the whole internet. ufw does not filter it. Leave it empty to keep the database private." }
            form method="post" action=(format!("{base}/port")) {
                @for (name, column, _, text) in kind.ports() {
                    label { (text) input name=(name) type="number" min="1" max="65535" value=[db.number(column)]; }
                }
                @if kind == Kind::Libsql {
                    p.error { "The ports for replicas and administration ask for no password. Whoever reaches them can read all data or delete databases. Leave them empty unless a firewall in front of the server protects them." }
                }
                button { "Save and redeploy" }
            }
            h2 { "Environment variables" }
            form method="post" action=(format!("{base}/env")) {
                label { "One NAME=value per line" textarea name="env" spellcheck="false" autocomplete="off" { "\n" (db.env) } }
                button { "Save and redeploy" }
            }
            (resources::form(&db, &format!("{base}/resources"), Some(image(kind, &db)?)))
            p { a href=(format!("{base}/swarm")) { "Health check, restarts, updates and other Swarm settings" } }
            (mounts::section(kind.slug(), &db, &base))
            (networks)
            (place)
            @if actor.may("delete_services") {
                h2 { "Start again empty" }
                p { "Deletes all data of this database for good and creates it again with the same settings." }
                (ui::action(&format!("{base}/rebuild"), "Delete the data", Some(&format!("Delete all data of {}? This cannot be undone.", db.name())), &[]))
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
    #[serde(default)]
    grpc: String,
    #[serde(default)]
    admin: String,
}

fn port_number(text: &str) -> AppResult<Option<u16>> {
    match text.trim() {
        "" => Ok(None),
        p => match p.parse::<u16>() {
            Ok(p) if p > 0 => Ok(Some(p)),
            _ => bad("Enter a port from 1 to 65535."),
        },
    }
}

pub async fn set_port(
    State(app): State<App>,
    actor: Actor,
    Path((kind, id)): Path<(String, String)>,
    Form(input): Form<PortInput>,
) -> AppResult<Redirect> {
    let (kind, mut db) = load(&app, &actor, &kind, &id).await?;
    let mut columns = json!({});
    let mut used = vec![];
    for ((_, column, ..), text) in kind
        .ports()
        .iter()
        .zip([&input.port, &input.grpc, &input.admin])
    {
        let port = port_number(text)?;
        if port.is_some() && used.contains(&port) {
            return bad("Every public port needs a number of its own.");
        }
        if *column == "externalGRPCPort" && port.is_some() && db.text("sqldNode") == "replica" {
            return bad("A replica does not serve other replicas, so it needs no port for them.");
        }
        used.push(port);
        columns[*column] = json!(port);
        db.row[*column] = json!(port);
    }
    swarm::update(&app, kind.slug(), &id, &columns).await?;
    Ok(Redirect::to(&start_deploy(&app, &actor, kind, db).await?))
}

#[derive(Deserialize)]
pub struct PasswordInput {
    password: String,
    /// The account called root of MySQL and MariaDB, instead of the own user.
    root: Option<String>,
}

/// Changes a password inside the running database, which reads the variables only when it is new.
fn password_script(kind: Kind, db: &Service, root: bool, new: &str) -> AppResult<String> {
    let user = db.text("databaseUser");
    let find = || -> AppResult<String> {
        let mut script = runs::find_container(db.app_name()?, None);
        script += &format!("export DB_USER={}\n", quote(user));
        Ok(script)
    };
    let double = |text: &str, sign: char| text.replace(sign, &format!("{sign}{sign}"));
    Ok(match kind {
        // They take the password from the variables at every start.
        Kind::Redis | Kind::Libsql => String::new(),
        Kind::Postgres => format!(
            "{}export PGPASSWORD={}
docker exec -i -e DB_USER -e PGPASSWORD \"$c\" sh -c 'exec psql -q -v ON_ERROR_STOP=1 -U \"$DB_USER\" -d postgres' <<'SQL'
alter user \"{}\" with password '{new}';
SQL
",
            find()?,
            quote(db.text("databasePassword")),
            double(user, '"')
        ),
        Kind::Mysql | Kind::Mariadb => {
            let program = if kind == Kind::Mysql { "mysql" } else { "mariadb" };
            let account = if root { "root" } else { user };
            let hosts = if root { ["%", "localhost"].as_slice() } else { &["%"] };
            let changes: String = hosts
                .iter()
                .map(|host| {
                    let exists = if root { "if exists " } else { "" };
                    let account = account.replace('\\', "\\\\");
                    format!(
                        "alter user {exists}'{}'@'{host}' identified by '{new}';\n",
                        double(&account, '\'')
                    )
                })
                .collect();
            format!(
                "{}export MYSQL_PWD={}
docker exec -i -e MYSQL_PWD \"$c\" {program} -u root <<'SQL'
{changes}SQL
",
                find()?,
                quote(db.text("rootPassword"))
            )
        }
        Kind::Mongo => format!(
            "{}export DB_PASS={} DB_NEW={new}
docker exec -i -e DB_USER -e DB_PASS -e DB_NEW \"$c\" sh -c 'cat >/tmp/password.js; mongosh --quiet /tmp/password.js; s=$?; rm -f /tmp/password.js; exit $s' <<'JS'
const admin = db.getSiblingDB(\"admin\");
admin.auth(process.env.DB_USER, process.env.DB_PASS);
admin.changeUserPassword(process.env.DB_USER, process.env.DB_NEW);
JS
",
            find()?,
            quote(db.text("databasePassword"))
        ),
    })
}

pub async fn set_password(
    State(app): State<App>,
    actor: Actor,
    Path((kind, id)): Path<(String, String)>,
    Form(input): Form<PasswordInput>,
) -> AppResult<Redirect> {
    let (kind, db) = load(&app, &actor, &kind, &id).await?;
    let root = input.root.is_some();
    if root && !matches!(kind, Kind::Mysql | Kind::Mariadb) {
        return bad("Only MySQL and MariaDB have a separate root password.");
    }
    if kind == Kind::Mysql && !root && db.text("databaseUser") == "root" {
        return bad("This database has only the root account. Change the root password instead.");
    }
    let new = secret(input.password.trim())?;
    let script = password_script(kind, &db, root, &new)?;
    let column = match kind {
        _ if root => "rootPassword",
        Kind::Redis => "password",
        _ => "databasePassword",
    };
    let verb = "Change the password of";
    let url = deploy_after(&app, &actor, kind, db, verb, script, Some((column, new))).await?;
    Ok(Redirect::to(&url))
}

/// Deletes the data and starts the database empty.
pub async fn rebuild(
    State(app): State<App>,
    actor: Actor,
    Path((kind, id)): Path<(String, String)>,
) -> AppResult<Redirect> {
    let (kind, mut db) = load(&app, &actor, &kind, &id).await?;
    // Other volumes may be shared with other services.
    let all = db.mounts.clone();
    db.mounts = all
        .iter()
        .filter(|m| mounts::is_data(kind.slug(), &db, m))
        .cloned()
        .collect();
    if !db.mounts.iter().any(|m| m["type"] == "volume") {
        return bad(
            "The data of this database is not in a Docker volume, so it cannot be emptied here.",
        );
    }
    let script = format!(
        "set -e\n{}{}",
        swarm::remove_script(db.app_name()?),
        swarm::remove_volumes_script(&db)
    );
    db.mounts = all;
    let url = deploy_after(&app, &actor, kind, db, "Empty", script, None).await?;
    Ok(Redirect::to(&url))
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
    db.check(&db.env)?;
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

pub async fn restart(
    State(app): State<App>,
    actor: Actor,
    Path((kind, id)): Path<(String, String)>,
) -> AppResult<Redirect> {
    let (kind, db) = load(&app, &actor, &kind, &id).await?;
    let (_, target) = servers::open(&app, &actor, db.server_id()).await?;
    let script = swarm::restart_script(db.app_name()?);
    let lock = swarm::lock(&app, &db.id)?;
    let title = format!("Restart {} {}", kind.label(), db.name());
    let url = jobs::spawn(&app, &actor, title, |job: Arc<Job>| async move {
        let _lock = lock;
        target.root_job(&script, None, &job).await
    })
    .await?;
    Ok(Redirect::to(&url))
}

pub async fn stop(
    State(app): State<App>,
    actor: Actor,
    Path((kind, id)): Path<(String, String)>,
) -> AppResult<Redirect> {
    let (kind, db) = load(&app, &actor, &kind, &id).await?;
    let (_, target) = servers::open(&app, &actor, db.server_id()).await?;
    let script = swarm::scale_script(db.app_name()?, 0);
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
    Query(choice): Query<Choice>,
) -> AppResult<Response> {
    let (_, db) = load(&app, &actor, &kind, &id).await?;
    let (_, target): (_, Target) = servers::open(&app, &actor, db.server_id()).await?;
    let text = target
        .root(&choice.of_service(db.app_name()?))
        .await?
        .ok()?;
    let text = choice.in_order(&text);
    if let Some(answer) = choice.plain(db.app_name()?, &text) {
        return Ok(answer);
    }
    let explain = ai::explain_form(&app, &actor, ai::Log::Service(&text)).await?;
    Ok(ui::page(
        &actor,
        &format!("{} logs", db.name()),
        html! {
            (explain)
            (choice.show(&text, &[]))
        },
    )
    .into_response())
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
                    .contains(if kind == Kind::Libsql {
                        "basic:YXBwOnMzY3JldA=="
                    } else {
                        "s3cret"
                    })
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
    fn replica_sets_keep_their_password_out_of_the_command() {
        let mut db = sample();
        db.row["replicaSets"] = true.into();
        let spec = build_spec(Kind::Mongo, &db).unwrap();
        let script = spec["TaskTemplate"]["ContainerSpec"]["Args"].to_string();
        assert!(script.contains("--keyFile") && !script.contains("s3cret"));
        assert!(connection_url(Kind::Mongo, &db, "db-abc123", 27017).contains("replicaSet=rs0"));
        assert!(connection_url(Kind::Mongo, &db, "1.2.3.4", 1).contains("directConnection=true"));
    }

    #[test]
    fn libsql_replicas_know_their_primary() {
        let mut db = sample();
        let has = |db: &Service, name: &str| {
            let vars = variables(Kind::Libsql, db).unwrap();
            vars.iter().any(|(key, _)| key == name)
        };
        let command = |db: &Service| {
            build_spec(Kind::Libsql, db).unwrap()["TaskTemplate"]["ContainerSpec"]["Args"]
                .to_string()
        };
        assert!(has(&db, "SQLD_HTTP_AUTH") && !has(&db, "SQLD_PRIMARY_GRPC_URL"));
        assert!(command(&db).contains("--grpc-listen-addr"));
        db.row["sqldPrimaryUrl"] = "http://main:5001".into();
        db.row["sqldNode"] = "replica".into();
        assert!(!command(&db).contains("--grpc-listen-addr"));
        assert!(has(&db, "SQLD_PRIMARY_GRPC_URL"));
        assert!(is_primary("http://main:5001") && !is_primary("http://a\"b"));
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
