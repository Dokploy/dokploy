use std::sync::Arc;

use axum::Form;
use axum::extract::{Path, State};
use axum::response::Redirect;
use maud::{Html, html};
use serde::Deserialize;
use sqlx::{AssertSqlSafe, PgPool, Row};

use crate::auth::Admin;
use crate::error::{AppError, AppResult, bad};
use crate::exec::Target;
use crate::jobs::Job;
use crate::orgs::clean_name;
use crate::util::{app_name, is_docker_name, is_identifier, is_image_ref, now_iso, quote, random};
use crate::{App, jobs, servers, ui};

#[derive(Clone, Copy, Debug, PartialEq)]
enum Kind {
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
    fn slug(self) -> &'static str {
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

    fn parse(s: &str) -> AppResult<Self> {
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

struct Database {
    kind: Kind,
    id: String,
    name: String,
    app_name: String,
    image: String,
    status: String,
    server_id: String,
    port: Option<i32>,
    db_name: String,
    user: String,
    password: String,
    root_password: String,
    memory_limit: Option<String>,
    memory_reservation: Option<String>,
    cpu_limit: Option<String>,
    cpu_reservation: Option<String>,
    /// Set through the TypeScript build and not understood here yet.
    advanced: bool,
    environment_id: String,
    environment: String,
    project_id: String,
    project: String,
    organization_id: String,
}

async fn load(app: &App, admin: &Admin, kind: &str, id: &str) -> AppResult<Database> {
    let kind = Kind::parse(kind)?;
    let (db_name, user, password, root) = match kind {
        Kind::Postgres => (
            r#"d."databaseName""#,
            r#"d."databaseUser""#,
            r#"d."databasePassword""#,
            "''",
        ),
        Kind::Mysql | Kind::Mariadb => (
            r#"d."databaseName""#,
            r#"d."databaseUser""#,
            r#"d."databasePassword""#,
            r#"d."rootPassword""#,
        ),
        Kind::Mongo => ("''", r#"d."databaseUser""#, r#"d."databasePassword""#, "''"),
        Kind::Redis => ("''", "''", "d.password", "''"),
    };
    let replica_sets = if kind == Kind::Mongo {
        r#"coalesce(d."replicaSets", false)"#
    } else {
        "false"
    };
    let table = kind.slug();
    let sql = format!(
        r#"select d.name, d."appName", d."dockerImage", d."applicationStatus"::text, d."serverId", d."externalPort",
             {db_name}, {user}, {password}, {root},
             d."memoryLimit", d."memoryReservation", d."cpuLimit", d."cpuReservation",
             ({replica_sets} or coalesce(d.command, '') <> '' or coalesce(array_length(d.args, 1), 0) > 0
              or coalesce(d.env, '') <> '' or d.replicas <> 1 or coalesce(d."detachDokployNetwork", false)
              or coalesce(array_length(d."networkIds", 1), 0) > 0
              or num_nonnulls(d."healthCheckSwarm", d."restartPolicySwarm", d."placementSwarm", d."updateConfigSwarm",
                   d."rollbackConfigSwarm", d."modeSwarm", d."labelsSwarm", d."networkSwarm", d."stopGracePeriodSwarm",
                   d."endpointSpecSwarm", d."ulimitsSwarm") > 0
              or exists(select 1 from mount m where m."{table}Id" = d."{table}Id" and m.type <> 'volume')),
             e."environmentId", e.name, p."projectId", p.name, p."organizationId"
           from "{table}" d join environment e on e."environmentId" = d."environmentId"
           join project p on p."projectId" = e."projectId"
           where d."{table}Id" = $1 and p."organizationId" = $2"#
    );
    let r = sqlx::query(AssertSqlSafe(sql))
        .bind(id)
        .bind(&admin.org_id)
        .fetch_one(&app.pool)
        .await?;
    Ok(Database {
        kind,
        id: id.into(),
        name: r.get(0),
        app_name: r.get(1),
        image: r
            .get::<Option<String>, _>(2)
            .unwrap_or_else(|| kind.image().into()),
        status: r.get(3),
        server_id: r
            .get::<Option<String>, _>(4)
            .unwrap_or_else(|| "local".into()),
        port: r.get(5),
        db_name: r.get(6),
        user: r.get(7),
        password: r.get(8),
        root_password: r.get(9),
        memory_limit: r.get(10),
        memory_reservation: r.get(11),
        cpu_limit: r.get(12),
        cpu_reservation: r.get(13),
        advanced: r.get(14),
        environment_id: r.get(15),
        environment: r.get(16),
        project_id: r.get(17),
        project: r.get(18),
        organization_id: r.get(19),
    })
}

async fn environments(app: &App, admin: &Admin) -> AppResult<Vec<(String, String)>> {
    Ok(sqlx::query(
        r#"select e."environmentId", p.name || ' / ' || e.name from environment e
           join project p on p."projectId" = e."projectId"
           where p."organizationId" = $1 order by p.name, e.name"#,
    )
    .bind(&admin.org_id)
    .fetch_all(&app.pool)
    .await?
    .iter()
    .map(|r| (r.get(0), r.get(1)))
    .collect())
}

pub async fn list(State(app): State<App>, admin: Admin) -> AppResult<Html> {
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
           where p."organizationId" = $1 order by d."createdAt" desc"#
    )))
    .bind(&admin.org_id)
    .fetch_all(&app.pool)
    .await?;
    let (environments, servers) = (
        environments(&app, &admin).await?,
        servers::options(&app, &admin).await?,
    );
    Ok(ui::page(
        &admin,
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
            @if environments.is_empty() {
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
}

pub async fn create(
    State(app): State<App>,
    admin: Admin,
    Form(input): Form<CreateInput>,
) -> AppResult<Redirect> {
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
    if !environments(&app, &admin)
        .await?
        .iter()
        .any(|(id, _)| *id == input.environment)
    {
        return bad("Choose one of this organization's projects.");
    }
    if !servers::options(&app, &admin)
        .await?
        .iter()
        .any(|(id, _)| *id == input.server)
    {
        return bad("Choose one of this organization's servers.");
    }
    let server = (input.server != "local").then_some(&input.server);
    let (id, service) = (random(21), app_name(name));
    let table = kind.slug();

    let mut columns: Vec<(&str, String)> = vec![];
    match kind {
        Kind::Redis => columns.push(("password", random(32))),
        Kind::Mongo => {
            columns.push(("databaseUser", input.user.clone()));
            columns.push(("databasePassword", random(32)));
        }
        _ => {
            columns.push(("databaseName", input.db_name.clone()));
            columns.push(("databaseUser", input.user.clone()));
            columns.push(("databasePassword", random(32)));
            if kind != Kind::Postgres {
                columns.push(("rootPassword", random(32)));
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

    let db = load(&app, &admin, table, &id).await?;
    Ok(Redirect::to(&start_deploy(&app, &admin, db).await?))
}

fn env_file(db: &Database) -> String {
    let pairs: Vec<(&str, &str)> = match db.kind {
        Kind::Postgres => vec![
            ("POSTGRES_DB", &db.db_name),
            ("POSTGRES_USER", &db.user),
            ("POSTGRES_PASSWORD", &db.password),
        ],
        Kind::Mysql if db.user == "root" => vec![
            ("MYSQL_DATABASE", &db.db_name),
            ("MYSQL_ROOT_PASSWORD", &db.root_password),
        ],
        Kind::Mysql => vec![
            ("MYSQL_USER", &db.user),
            ("MYSQL_DATABASE", &db.db_name),
            ("MYSQL_PASSWORD", &db.password),
            ("MYSQL_ROOT_PASSWORD", &db.root_password),
        ],
        Kind::Mariadb => vec![
            ("MARIADB_DATABASE", &db.db_name),
            ("MARIADB_USER", &db.user),
            ("MARIADB_PASSWORD", &db.password),
            ("MARIADB_ROOT_PASSWORD", &db.root_password),
        ],
        Kind::Mongo => vec![
            ("MONGO_INITDB_ROOT_USERNAME", &db.user),
            ("MONGO_INITDB_ROOT_PASSWORD", &db.password),
        ],
        Kind::Redis => vec![("REDIS_PASSWORD", &db.password)],
    };
    pairs.iter().map(|(k, v)| format!("{k}={v}\n")).collect()
}

fn resource_flags(db: &Database) -> AppResult<String> {
    let mut flags = String::new();
    for (value, flag, cpu) in [
        (&db.memory_limit, "--limit-memory", false),
        (&db.memory_reservation, "--reserve-memory", false),
        (&db.cpu_limit, "--limit-cpu", true),
        (&db.cpu_reservation, "--reserve-cpu", true),
    ] {
        let Some(value) = value.as_deref().filter(|v| !v.is_empty()) else {
            continue;
        };
        let Ok(number) = value.parse::<u64>() else {
            return bad("This database has a CPU or memory limit that cannot be read.");
        };
        // The TypeScript build stores bytes and billionths of a CPU.
        flags += &if cpu {
            format!(
                " {flag} {}.{:09}",
                number / 1_000_000_000,
                number % 1_000_000_000
            )
        } else {
            format!(" {flag} {number}b")
        };
    }
    Ok(flags)
}

fn remove_service(service: &str) -> String {
    let q = quote(service);
    let filter = quote(&format!("label=com.docker.swarm.service.name={service}"));
    format!(
        "if docker service inspect {q} >/dev/null 2>&1; then docker service rm {q}; fi
i=0
while [ -n \"$(docker ps -aq --filter {filter} --filter status=running)\" ]; do
  i=$((i+1)); [ $i -gt 60 ] && {{ echo 'The old container did not stop in time.' >&2; exit 1; }}; sleep 1
done
"
    )
}

fn deploy_script(db: &Database, mounts: &[(String, String)]) -> AppResult<String> {
    if db.advanced {
        return bad(
            "This database uses advanced settings that this version cannot apply yet \
             (custom command, environment variables, networks, file mounts or Swarm options). \
             It was left unchanged.",
        );
    }
    if !is_docker_name(&db.app_name) || !is_image_ref(&db.image) {
        return bad("This database has an invalid service or image name.");
    }
    let mut flags = String::new();
    for (volume, path) in mounts {
        if !is_docker_name(volume) || path.contains([',', '"']) {
            return bad("This database has a volume with an invalid name or path.");
        }
        flags += &format!(
            " --mount {}",
            quote(&format!("type=volume,source={volume},target={path}"))
        );
    }
    for (key, value) in [
        ("organization.id", &db.organization_id),
        ("project.id", &db.project_id),
        ("project", &db.project),
        ("environment.id", &db.environment_id),
        ("environment", &db.environment),
        ("application.id", &db.id),
        ("application", &db.name),
    ] {
        flags += &format!(
            " --container-label {}",
            quote(&format!("dokploy.{key}={value}"))
        );
    }
    if let Some(port) = db.port {
        flags += &format!(
            " --publish mode=host,protocol=tcp,published={port},target={}",
            db.kind.port()
        );
    }
    flags += &resource_flags(db)?;
    let command = match db.kind {
        Kind::Redis => " sh -c 'exec redis-server --requirepass \"$REDIS_PASSWORD\"'",
        _ => "",
    };
    let (service, image) = (quote(&db.app_name), quote(&db.image));
    // The environment arrives on stdin, so passwords never appear in the process list.
    Ok(format!(
        "set -e
docker network inspect dokploy-network >/dev/null 2>&1 || {{ echo 'This server is not ready. Use Prepare server on its Overview tab first.' >&2; exit 1; }}
docker pull {image} </dev/null
{}timeout 180 docker service create --quiet --name {service} --env-file /dev/stdin --network dokploy-network \
 --endpoint-mode dnsrr --constraint node.role==manager{flags} {image}{command} || {{
  echo 'The database did not start. Recent log lines:' >&2; docker service ps --no-trunc {service} >&2; timeout 10 docker service logs --tail 30 {service} >&2; exit 1; }}
echo 'The database is running.'
",
        remove_service(&db.app_name)
    ))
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

async fn start_deploy(app: &App, admin: &Admin, db: Database) -> AppResult<String> {
    let mounts: Vec<(String, String)> = sqlx::query(AssertSqlSafe(format!(
        r#"select coalesce("volumeName", ''), "mountPath" from mount where "{}Id" = $1 and type = 'volume'"#,
        db.kind.slug()
    )))
    .bind(&db.id)
    .fetch_all(&app.pool)
    .await?
    .iter()
    .map(|r| (r.get(0), r.get(1)))
    .collect();
    let script = deploy_script(&db, &mounts)?;
    let (_, target) = servers::open(app, admin, &db.server_id).await?;
    let pool = app.pool.clone();
    set_status(&pool, db.kind, &db.id, "running").await?;
    let title = format!("Deploy {} {}", db.kind.label(), db.name);
    jobs::spawn(app, admin, title, |job: Arc<Job>| async move {
        let result = target
            .root_job(&script, Some(env_file(&db).as_bytes()), &job)
            .await;
        let status = if result.is_ok() { "done" } else { "error" };
        set_status(&pool, db.kind, &db.id, status).await?;
        result
    })
    .await
}

fn connection_url(db: &Database, host: &str, port: i32) -> String {
    let (user, pass, name) = (&db.user, &db.password, &db.db_name);
    match db.kind {
        Kind::Postgres => format!("postgresql://{user}:{pass}@{host}:{port}/{name}"),
        Kind::Mysql => format!("mysql://{user}:{pass}@{host}:{port}/{name}"),
        Kind::Mariadb => format!("mariadb://{user}:{pass}@{host}:{port}/{name}"),
        Kind::Mongo => format!("mongodb://{user}:{pass}@{host}:{port}/?authSource=admin"),
        Kind::Redis => format!("redis://default:{pass}@{host}:{port}"),
    }
}

pub async fn show(
    State(app): State<App>,
    admin: Admin,
    Path((kind, id)): Path<(String, String)>,
) -> AppResult<Html> {
    let db = load(&app, &admin, &kind, &id).await?;
    let host: Option<String> =
        sqlx::query_scalar(r#"select "ipAddress" from server where "serverId" = $1"#)
            .bind(&db.server_id)
            .fetch_optional(&app.pool)
            .await?;
    let base = format!("/databases/{kind}/{id}");
    Ok(ui::page(
        &admin,
        &db.name,
        html! {
            p { (db.kind.label()) " (" (db.image) ") in " (db.project) " / " (db.environment) " " (ui::badge(&db.status)) }
            @if db.advanced {
                p.error { "This database has advanced settings that this version cannot apply yet, so it cannot be redeployed from here." }
            }
            (ui::action(&format!("{base}/deploy"), if db.status == "done" { "Redeploy" } else { "Start" },
                (db.status == "done").then_some("Redeploy? The database is offline for a few seconds."), &[]))
            (ui::action(&format!("{base}/stop"), "Stop", Some("Stop this database? Its data is kept."), &[]))
            a href=(format!("{base}/logs")) { "Logs" }
            h2 { "Connection" }
            p { "From other services on the same server:" }
            details { summary { "Show connection address and password" }
                p { code { (connection_url(&db, &db.app_name, db.kind.port().into())) } }
                @if let Some(port) = db.port {
                    p { "From outside:" }
                    p { code { (connection_url(&db, host.as_deref().unwrap_or("SERVER_IP"), port)) } }
                }
                @if !db.root_password.is_empty() { p { "Root password: " code { (db.root_password) } } }
            }
            h2 { "Outside access" }
            p.muted { "A public port makes the database reachable from the whole internet. ufw does not filter it. Leave it empty to keep the database private." }
            form method="post" action=(format!("{base}/port")) {
                label { "Public port" input name="port" type="number" min="1" max="65535" value=[db.port]; }
                button { "Save and redeploy" }
            }
            h2 { "Delete" }
            form method="post" action=(format!("{base}/delete")) data-confirm=(format!("Delete the database {}?", db.name)) {
                label.check { input type="checkbox" name="volumes" value="yes"; "Also delete its data for good" }
                button.quiet.danger { "Delete database" }
            }
        },
    ))
}

pub async fn deploy(
    State(app): State<App>,
    admin: Admin,
    Path((kind, id)): Path<(String, String)>,
) -> AppResult<Redirect> {
    let db = load(&app, &admin, &kind, &id).await?;
    Ok(Redirect::to(&start_deploy(&app, &admin, db).await?))
}

#[derive(Deserialize)]
pub struct PortInput {
    port: String,
}

pub async fn set_port(
    State(app): State<App>,
    admin: Admin,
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
    let mut db = load(&app, &admin, &kind, &id).await?;
    if db.advanced {
        return bad(
            "This database has advanced settings, so its port cannot be changed from here yet.",
        );
    }
    let table = db.kind.slug();
    sqlx::query(AssertSqlSafe(format!(
        r#"update "{table}" set "externalPort" = $1 where "{table}Id" = $2"#
    )))
    .bind(port)
    .bind(&id)
    .execute(&app.pool)
    .await?;
    db.port = port;
    Ok(Redirect::to(&start_deploy(&app, &admin, db).await?))
}

pub async fn stop(
    State(app): State<App>,
    admin: Admin,
    Path((kind, id)): Path<(String, String)>,
) -> AppResult<Redirect> {
    let db = load(&app, &admin, &kind, &id).await?;
    let (_, target) = servers::open(&app, &admin, &db.server_id).await?;
    let script = format!(
        "docker service scale --detach {}",
        quote(&format!("{}=0", db.app_name))
    );
    let pool = app.pool.clone();
    let title = format!("Stop {} {}", db.kind.label(), db.name);
    let url = jobs::spawn(&app, &admin, title, |job: Arc<Job>| async move {
        target.root_job(&script, None, &job).await?;
        set_status(&pool, db.kind, &db.id, "idle").await
    })
    .await?;
    Ok(Redirect::to(&url))
}

pub async fn logs(
    State(app): State<App>,
    admin: Admin,
    Path((kind, id)): Path<(String, String)>,
) -> AppResult<Html> {
    let db = load(&app, &admin, &kind, &id).await?;
    let (_, target): (_, Target) = servers::open(&app, &admin, &db.server_id).await?;
    let text = target
        .root(&format!(
            "docker service logs --raw --tail 500 {} 2>&1",
            quote(&db.app_name)
        ))
        .await?
        .ok()?;
    Ok(ui::page(
        &admin,
        &format!("{} logs", db.name),
        html! {
            p { a href=(format!("/databases/{kind}/{id}")) { "Back to the database" } }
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
    admin: Admin,
    Path((kind, id)): Path<(String, String)>,
    Form(input): Form<DeleteInput>,
) -> AppResult<Redirect> {
    let db = load(&app, &admin, &kind, &id).await?;
    let (_, target) = servers::open(&app, &admin, &db.server_id).await?;
    let table = db.kind.slug();
    let mut script = format!("set -e\n{}", remove_service(&db.app_name));
    if input.volumes.is_some() {
        let volumes: Vec<String> = sqlx::query_scalar(AssertSqlSafe(format!(
            r#"select "volumeName" from mount where "{table}Id" = $1 and type = 'volume' and "volumeName" is not null"#
        )))
        .bind(&id)
        .fetch_all(&app.pool)
        .await?;
        for volume in volumes {
            let v = quote(&volume);
            let filter = quote(&format!(
                "label=com.docker.swarm.service.name={}",
                db.app_name
            ));
            script += &format!(
                "old=$(docker ps -aq --filter {filter}); [ -z \"$old\" ] || docker rm -f $old >/dev/null
if docker volume inspect {v} >/dev/null 2>&1; then docker volume rm {v}; fi\n"
            );
        }
    }
    let pool = app.pool.clone();
    let title = format!("Delete {} {}", db.kind.label(), db.name);
    let url = jobs::spawn(&app, &admin, title, |job: Arc<Job>| async move {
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

    fn sample(kind: Kind) -> Database {
        Database {
            kind,
            id: "id".into(),
            name: "My 'db'".into(),
            app_name: "db-abc123".into(),
            image: kind.image().into(),
            status: "idle".into(),
            server_id: "local".into(),
            port: Some(15432),
            db_name: "app".into(),
            user: "app".into(),
            password: "sup3rsecret".into(),
            root_password: String::new(),
            memory_limit: Some("268435456".into()),
            memory_reservation: None,
            cpu_limit: Some("1500000000".into()),
            cpu_reservation: None,
            advanced: false,
            environment_id: "env".into(),
            environment: "production".into(),
            project_id: "prj".into(),
            project: "Shop".into(),
            organization_id: "org".into(),
        }
    }

    #[test]
    fn passwords_stay_out_of_the_script() {
        for kind in Kind::ALL {
            let db = sample(kind);
            assert!(!deploy_script(&db, &[]).unwrap().contains("sup3rsecret"));
            assert!(env_file(&db).contains("sup3rsecret"));
        }
    }

    #[test]
    fn stored_limits_are_converted() {
        let script = deploy_script(&sample(Kind::Postgres), &[]).unwrap();
        assert!(script.contains("--limit-memory 268435456b --limit-cpu 1.500000000"));
        assert!(script.contains("published=15432,target=5432"));
    }

    #[test]
    fn advanced_databases_are_not_redeployed() {
        let db = Database {
            advanced: true,
            ..sample(Kind::Mysql)
        };
        assert!(deploy_script(&db, &[]).is_err());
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
