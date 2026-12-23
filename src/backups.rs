use std::sync::Arc;

use axum::Form;
use axum::extract::{Path, State};
use axum::response::Redirect;
use maud::{Html, html};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::{AssertSqlSafe, Row};

use crate::access::Actor;
use crate::apps::{check, optional};
use crate::error::{AppResult, bad};
use crate::exec::Target;
use crate::jobs::{self, Job};
use crate::notify::{self, Event};
use crate::runs::{self, SERVICES, cron_field, find_container, next_run, tracked};
use crate::storage::{self, Storage, download, folder_of, is_key, retention};
use crate::swarm::{self, Service};
use crate::util::{app_name, is_docker_name, quote, random};
use crate::volumes::{self, GUARD, Runner, TAR_IMAGE};
use crate::{App, servers, ui};

#[derive(Clone, Copy, PartialEq)]
enum Engine {
    Postgres,
    Mysql,
    Mariadb,
    Mongo,
    Libsql,
}

impl Engine {
    const ALL: [(&'static str, &'static str, Engine); 5] = [
        ("postgres", "PostgreSQL", Engine::Postgres),
        ("mysql", "MySQL", Engine::Mysql),
        ("mariadb", "MariaDB", Engine::Mariadb),
        ("mongo", "MongoDB", Engine::Mongo),
        ("libsql", "libSQL", Engine::Libsql),
    ];

    fn parse(s: &str) -> AppResult<Self> {
        match Self::ALL.iter().find(|(slug, ..)| *slug == s) {
            Some((.., engine)) => Ok(*engine),
            None => bad("Backups of this database type are not supported by this version yet."),
        }
    }

    fn extension(self) -> &'static str {
        if self == Self::Mongo {
            "bson.gz"
        } else {
            "sql.gz"
        }
    }

    /// Runs inside the container and writes the dump to its output.
    fn dump(self, root: bool) -> String {
        // Reading routines and events needs rights that an ordinary user may lack.
        let all = if root { " --routines --events" } else { "" };
        match self {
            Self::Postgres => {
                r#"exec pg_dump -Fc --no-acl --no-owner -h localhost -U "$DB_USER" --no-password "$DB_NAME""#.into()
            }
            Self::Mysql => format!(
                r#"exec mysqldump --default-character-set=utf8mb4 -u "$DB_USER" --single-transaction --no-tablespaces --quick{all} "$DB_NAME""#
            ),
            Self::Mariadb => format!(
                r#"exec mariadb-dump --default-character-set=utf8mb4 -u "$DB_USER" --single-transaction --quick{all} "$DB_NAME""#
            ),
            Self::Mongo => mongo(r#"mongodump -d "$DB_NAME" --archive"#),
            Self::Libsql => String::new(),
        }
    }

    /// Runs inside the container and reads the uncompressed dump from its input.
    fn restore(self) -> String {
        match self {
            // One transaction: if anything fails, the database stays as it was.
            Self::Postgres => {
                r#"exec pg_restore --single-transaction --clean --if-exists --no-owner --no-acl -h localhost -U "$DB_USER" -d "$DB_NAME""#.into()
            }
            Self::Mysql => r#"exec mysql --default-character-set=utf8mb4 -u "$DB_USER" "$DB_NAME""#.into(),
            Self::Mariadb => r#"exec mariadb --default-character-set=utf8mb4 -u "$DB_USER" "$DB_NAME""#.into(),
            Self::Mongo => mongo(r#"mongorestore --archive --drop --nsFrom '$db$.$name$' --nsTo "$DB_NAME.\$name\$""#),
            Self::Libsql => String::new(),
        }
    }
}

/// The MongoDB tools take a password only as an argument, which any process on the server could
/// read, or from a file.
fn mongo(command: &str) -> String {
    format!(
        r#"umask 077; f=$(mktemp); printf 'password: %s\n' "$DB_PASS_YAML" >"$f"
{command} --config "$f" -u "$DB_USER" --authenticationDatabase admin; s=$?; rm -f "$f"; exit $s"#
    )
}

/// Everything needed to reach the database a backup row points to.
struct Source {
    service: Service,
    engine: Engine,
    user: String,
    password: String,
    /// Swarm stack or Compose service, if the database is part of a Compose file.
    container: String,
    folder: String,
}

impl Source {
    fn new(row: &Value, service: Service, table: &str) -> AppResult<Self> {
        let engine = Engine::parse(row["databaseType"].as_str().unwrap_or(""))?;
        let name = service.app_name()?.to_string();
        let (user, password, container, folder);
        if table == "compose" {
            let part = row["serviceName"].as_str().unwrap_or("");
            if !is_docker_name(part) {
                return bad("This backup has no valid service name.");
            }
            let login = &row["metadata"][row["databaseType"].as_str().unwrap_or("")];
            let get = |key: &str| login[key].as_str().unwrap_or("").to_string();
            (user, password) = match engine {
                Engine::Mysql => ("root".into(), get("databaseRootPassword")),
                _ => (get("databaseUser"), get("databasePassword")),
            };
            container = find_container(&name, Some((part, service.text("composeType") == "stack")));
            folder = format!("{name}_{part}");
        } else {
            let root = service.text("rootPassword");
            (user, password) = match engine {
                Engine::Mysql | Engine::Mariadb if !root.is_empty() => ("root".into(), root.into()),
                _ => (
                    service.text("databaseUser").into(),
                    service.text("databasePassword").into(),
                ),
            };
            container = find_container(&name, None);
            folder = name;
        }
        Ok(Self {
            service,
            engine,
            user,
            password,
            container,
            folder,
        })
    }

    /// Shell lines that define `$c` and the variables, then the start of a `docker exec` command.
    fn connect(&self, database: &str) -> AppResult<String> {
        if !is_database(database) {
            return bad("The database name is not valid.");
        }
        let mut script = self.container.clone();
        for (name, value) in [
            ("DB_NAME", database),
            ("DB_USER", &self.user),
            ("MYSQL_PWD", &self.password),
            ("DB_PASS_YAML", &json!(self.password).to_string()),
        ] {
            script += &format!("export {name}={}\n", quote(value));
        }
        Ok(script
            + "in_container() { docker exec -i -e DB_NAME -e DB_USER -e MYSQL_PWD -e DB_PASS_YAML \"$c\" sh -c \"$1\"; }\n")
    }
}

fn is_database(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 63
        && !name.starts_with(['-', '.'])
        // PostgreSQL reads a name with these characters as a whole connection string.
        && !name.contains(['=', '/', '$', '`', '"', '\\'])
        && !name.chars().any(char::is_control)
}

/// libSQL has no dump command, so its folder is copied. Pausing the server keeps the files in one
/// state, which SQLite can always recover from.
fn libsql_dump() -> String {
    format!(
        "docker image inspect {TAR_IMAGE} >/dev/null 2>&1 || docker pull -q {TAR_IMAGE} >/dev/null
volume=$(docker inspect --format {MOUNT} \"$c\")
{GUARD}trap 'docker unpause \"$c\" >/dev/null 2>&1 || true; rm -rf \"$work\"' EXIT
docker pause \"$c\" >/dev/null
docker run --rm -e DB_NAME -v \"$volume\":/data:ro {TAR_IMAGE} sh -c 'tar --numeric-owner -cf - -C /data \"$DB_NAME\"' </dev/null >\"$work/raw\" || touch \"$work/failed\"
docker unpause \"$c\" >/dev/null
"
    )
}

/// Replacing the files below a running server would damage them, so it is stopped meanwhile.
fn libsql_restore(name: &str) -> String {
    format!(
        "docker image inspect {TAR_IMAGE} >/dev/null 2>&1 || docker pull -q {TAR_IMAGE} >/dev/null
tar -tzf \"$work/backup.gz\" >\"$work/list\"
if [ -z \"$(grep -F -- \"$DB_NAME/\" \"$work/list\" | head -n 1)\" ]; then
  echo \"The backup file does not contain the folder $DB_NAME. Nothing was changed.\" >&2; exit 1
fi
volume=$(docker inspect --format {MOUNT} \"$c\")
{}docker run --rm -i -e DB_NAME -v \"$volume\":/data {TAR_IMAGE} sh -c 'rm -rf \"/data/$DB_NAME\" && tar --numeric-owner -xpzf - -C /data' <\"$work/backup.gz\"
",
        Runner::Swarm(name.into()).pause()
    )
}

/// The volume or server folder with the data of a libSQL container.
const MOUNT: &str = r#"'{{range .Mounts}}{{if eq .Destination "/var/lib/sqld"}}{{if .Name}}{{.Name}}{{else}}{{.Source}}{{end}}{{end}}{{end}}'"#;

fn backup_script(row: &Value, source: &Source, storage: &Storage) -> AppResult<String> {
    let database = row["database"].as_str().unwrap_or("");
    let folder = folder_of(&source.folder, row["prefix"].as_str().unwrap_or(""));
    let extension = source.engine.extension();
    let time = chrono::Utc::now().format("%Y-%m-%dT%H-%M-%S-%3fZ");
    let name = match row["customName"].as_str().unwrap_or("") {
        "" => format!("{time}.{extension}"),
        custom => format!("{custom}-{time}.{extension}"),
    };
    if !is_key(&format!("{folder}{name}")) {
        return bad("The folder or file name of this backup is not valid.");
    }
    let file = quote(&storage.path(&format!("{folder}{name}")));
    let (prepare, dump) = match source.engine {
        Engine::Libsql => (libsql_dump(), "cat \"$work/raw\"".into()),
        engine => {
            let dump = quote(&engine.dump(source.user == "root"));
            (String::new(), format!("in_container {dump}"))
        }
    };
    Ok(format!(
        "set -e
{}{}work=$(mktemp -d /var/tmp/opendeploy-backup-XXXXXX); trap 'rm -rf \"$work\"' EXIT
echo {}
{}{{ {} </dev/null || touch \"$work/failed\"; }} | gzip | rclone rcat {file} || touch \"$work/failed\"
if [ -e \"$work/failed\" ]; then
  rclone deletefile {file} >/dev/null 2>&1 </dev/null || true
  echo 'The backup failed, so the incomplete file was removed.' >&2
  exit 1
fi
echo \"Saved $(rclone lsf --format s {file} </dev/null) bytes.\"
{}",
        storage.script()?,
        source.connect(database)?,
        quote(&format!("Backing up {database} to {folder}{name}.")),
        prepare,
        dump,
        retention(
            storage,
            &folder,
            &format!("*.{extension}"),
            row["keepLatestCount"].as_i64()
        ),
    ))
}

fn restore_script(
    source: &Source,
    storage: &Storage,
    key: &str,
    database: &str,
) -> AppResult<String> {
    // Older dumps name their database, which would send the data there instead of the chosen one.
    let filter = match source.engine {
        Engine::Mysql | Engine::Mariadb => " | LC_ALL=C sed '/^USE `/d; /^CREATE DATABASE /d'",
        _ => "",
    };
    let restore = match source.engine {
        Engine::Libsql => libsql_restore(source.service.app_name()?),
        engine => format!(
            "gunzip -c \"$work/backup.gz\"{filter} | in_container {}",
            quote(&engine.restore())
        ),
    };
    Ok(format!(
        "set -e
{}{}work=$(mktemp -d /var/tmp/opendeploy-restore-XXXXXX); trap 'rm -rf \"$work\"' EXIT
{}gzip -t \"$work/backup.gz\" || {{ echo 'The backup file is damaged. Nothing was changed.' >&2; exit 1; }}
echo {}
{restore}
echo 'The backup was restored.'",
        storage.script()?,
        source.connect(database)?,
        download(storage, key, "$work/backup.gz"),
        quote(&format!("Restoring into {database}.")),
    ))
}

pub async fn load(app: &App, actor: &Actor, id: &str) -> AppResult<(Value, Service, &'static str)> {
    let row: Value =
        sqlx::query_scalar(r#"select to_jsonb(b) from backup b where "backupId" = $1"#)
            .bind(id)
            .fetch_one(&app.pool)
            .await?;
    let (table, owner) = runs::owner(&row)?;
    let service = swarm::load(app, actor, table, &owner).await?;
    Ok((row, service, table))
}

async fn open(app: &App, actor: &Actor, id: &str) -> AppResult<(Value, Source, Storage)> {
    let (row, service, table) = load(app, actor, id).await?;
    let source = Source::new(&row, service, table)?;
    let storage = storage::load(app, actor, row["destinationId"].as_str().unwrap_or("")).await?;
    Ok((row, source, storage))
}

pub async fn list(State(app): State<App>, actor: Actor) -> AppResult<Html> {
    let rows = sqlx::query(AssertSqlSafe(format!(
        r#"with svc as ({SERVICES})
           select '/backups/' || b."backupId", svc.name || coalesce(' / ' || b."serviceName", ''), b."databaseType"::text || ' ' || b.database,
                  b.schedule, coalesce(b.enabled, false), d.name,
                  coalesce((select status::text from deployment r where r."backupId" = b."backupId" order by r."createdAt" desc limit 1), '') as last
             from backup b join destination d on d."destinationId" = b."destinationId"
             join svc on svc.id = coalesce(b."composeId", b."postgresId", b."mysqlId", b."mariadbId", b."mongoId", b."libsqlId")
             where svc."organizationId" = $1 and ($2::text[] is null or svc.id = any($2))
           union all
           select '/volume-backups/' || v."volumeBackupId", svc.name, 'volume ' || v."volumeName", v."cronExpression", coalesce(v.enabled, false), d.name,
                  coalesce((select status::text from deployment r where r."volumeBackupId" = v."volumeBackupId" order by r."createdAt" desc limit 1), '')
             from volume_backup v join destination d on d."destinationId" = v."destinationId"
             join svc on svc.id = coalesce(v."applicationId", v."composeId", v."postgresId", v."mysqlId", v."mariadbId", v."mongoId", v."redisId", v."libsqlId")
             where svc."organizationId" = $1 and ($2::text[] is null or svc.id = any($2))
           order by 2, 3"#
    )))
    .bind(&actor.org_id)
    .bind(actor.services())
    .fetch_all(&app.pool)
    .await?;
    let storages = storage::options(&app, &actor).await?;
    let databases = runs::services(
        &app,
        &actor,
        &["postgres", "mysql", "mariadb", "mongo", "libsql"],
    )
    .await?;
    let composes = runs::services(&app, &actor, &["compose"]).await?;
    let any = runs::services(
        &app,
        &actor,
        &[
            "application",
            "compose",
            "postgres",
            "mysql",
            "mariadb",
            "mongo",
            "redis",
            "libsql",
        ],
    )
    .await?;
    Ok(ui::page(
        &actor,
        "Backups",
        html! {
            @if actor.is_admin() { p { a href="/storage" { "Backup storage" } } }
            @if actor.local && actor.is_admin() { p { a href="/opendeploy-backup" { "Backup of OpenDeploy itself" } } }
            @if rows.is_empty() { p.muted { "No backups yet." } } @else {
                (ui::table(&["Service", "What", "Next run", "Last run", "Storage"], html! {
                    @for r in &rows {
                        tr {
                            td { a href=(r.get::<String, _>(0)) { (r.get::<String, _>(1)) } }
                            td { (r.get::<String, _>(2)) }
                            td { (next_run(r.get(3), "UTC", r.get(4))) }
                            td { @let last: String = r.get(6); @if last.is_empty() { "-" } @else { (ui::badge(&last)) } }
                            td { (r.get::<String, _>(5)) }
                        }
                    }
                }))
            }
            @if storages.is_empty() && !actor.is_admin() {
                p { "To create a backup, ask an admin of the organization to add a storage." }
            } @else if storages.is_empty() {
                p { "To create a backup, first " a href="/storage" { "add a storage" } "." }
            } @else {
                h2 { "New backup" }
                @if !databases.is_empty() {
                    details {
                        summary { "Of a database" }
                        form method="post" action="/backups" {
                            label { "Database" select name="target" { @for (v, n) in &databases { option value=(v) { (n) } } } }
                            (fields(None, &storages))
                            button { "Create backup" }
                        }
                    }
                }
                @if !composes.is_empty() {
                    details {
                        summary { "Of a database inside a Compose service" }
                        form method="post" action="/backups" {
                            label { "Compose service" select name="target" { @for (v, n) in &composes { option value=(v) { (n) } } } }
                            label { "Service name in the Compose file" input name="service" required autocapitalize="off"; }
                            label { "Database type" select name="engine" { @for (v, n, _) in Engine::ALL.iter().filter(|(.., e)| *e != Engine::Libsql) { option value=(v) { (n) } } } }
                            label { "Database user (MySQL always uses root)" input name="user" autocomplete="off" autocapitalize="off"; }
                            label { "Password (not needed for PostgreSQL)" input name="password" type="password" autocomplete="new-password"; }
                            (fields(None, &storages))
                            button { "Create backup" }
                        }
                    }
                }
                @if !any.is_empty() { (volumes::create_form(&any, &storages)) }
            }
        },
    ))
}

pub fn storage_select(storages: &[(String, String)], current: &str) -> Html {
    html! { label { "Storage" select name="storage" { @for (id, name) in storages { option value=(id) selected[id == current] { (name) } } } } }
}

fn fields(row: Option<&Value>, storages: &[(String, String)]) -> Html {
    let get = |key: &str| row.and_then(|r| r[key].as_str()).unwrap_or("");
    html! {
        label { "Database name, exactly as it exists (iku.db for libSQL)" input name="database" required maxlength="63" value=(get("database")) autocapitalize="off"; }
        (storage_select(storages, get("destinationId")))
        (cron_field("schedule", row.map_or("0 3 * * *", |_| get("schedule"))))
        p.muted { "Times are in UTC." }
        label { "Keep only the newest files (empty keeps all)" input name="keep" type="number" min="1" max="10000" value=[row.and_then(|r| r["keepLatestCount"].as_i64()).filter(|k| *k > 0)]; }
        details {
            summary { "File name" }
            label { "Folder in the bucket" input name="prefix" value=(row.map_or("/", |_| get("prefix"))) autocapitalize="off"; }
            label { "Start of the file name" input name="name" value=(get("customName")) autocapitalize="off"; }
        }
        (check("enabled", row.is_none_or(|r| r["enabled"] == true), "Run on this timetable"))
    }
}

#[derive(Deserialize)]
pub struct BackupInput {
    #[serde(default)]
    target: String,
    #[serde(default)]
    service: String,
    #[serde(default)]
    engine: String,
    #[serde(default)]
    user: String,
    #[serde(default)]
    password: String,
    database: String,
    storage: String,
    schedule: String,
    keep: String,
    prefix: String,
    name: String,
    enabled: Option<String>,
}

pub fn keep_count(text: &str) -> AppResult<Option<i32>> {
    match text.trim() {
        "" => Ok(None),
        t => match t.parse() {
            Ok(n) if (1..=10000).contains(&n) => Ok(Some(n)),
            _ => bad("The number of files to keep must be from 1 to 10000."),
        },
    }
}

/// Folder names that need no thought in any S3 service.
pub fn check_prefix(prefix: &str) -> AppResult<&str> {
    let prefix = prefix.trim();
    let ok = prefix
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || "/._-".contains(c));
    if !ok || prefix.split('/').any(|p| p == "..") {
        return bad(
            "Use only letters, digits, slashes, dots, dashes and underscores in the folder.",
        );
    }
    Ok(if prefix.is_empty() { "/" } else { prefix })
}

impl BackupInput {
    fn check(&self) -> AppResult<()> {
        if !is_database(self.database.trim()) {
            return bad("Enter a valid database name.");
        }
        if !self.name.trim().is_empty() && !is_docker_name(self.name.trim()) {
            return bad("Use only letters, digits, dots, dashes and underscores in the file name.");
        }
        check_prefix(&self.prefix)?;
        keep_count(&self.keep)?;
        runs::check_cron(self.schedule.trim(), "UTC")
    }
}

pub async fn create(
    State(app): State<App>,
    actor: Actor,
    Form(i): Form<BackupInput>,
) -> AppResult<Redirect> {
    i.check()?;
    storage::load(&app, &actor, &i.storage).await?;
    let (kind, target) = i.target.split_once(':').unwrap_or(("", ""));
    let table = runs::table(kind)?;
    let service = swarm::load(&app, &actor, table, target).await?;
    servers::open(&app, &actor, service.server_id()).await?;
    let compose = table == "compose";
    let engine = if compose { i.engine.as_str() } else { table };
    let parsed = Engine::parse(engine)?;
    if compose && parsed == Engine::Libsql {
        return bad("For libSQL inside a Compose service, back up its volume.");
    }
    let mut metadata = None;
    if compose {
        if !is_docker_name(i.service.trim()) {
            return bad("Enter the service name from the Compose file.");
        }
        let user = i.user.trim();
        if parsed != Engine::Mysql && user.is_empty() {
            return bad("Enter the database user.");
        }
        let login = match parsed {
            Engine::Postgres => json!({"databaseUser": user}),
            Engine::Mysql => json!({"databaseRootPassword": i.password}),
            _ => json!({"databaseUser": user, "databasePassword": i.password}),
        };
        metadata = Some(json!({ engine: login }));
    }
    let id = random(21);
    sqlx::query(AssertSqlSafe(format!(
        r#"insert into backup ("backupId", "appName", schedule, enabled, database, prefix, "customName", "destinationId", "keepLatestCount",
             "databaseType", "backupType", "{table}Id", "serviceName", metadata)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::"databaseType", $11::"backupType", $12, $13, $14)"#
    )))
    .bind(&id)
    .bind(app_name("backup"))
    .bind(i.schedule.trim())
    .bind(i.enabled.is_some())
    .bind(i.database.trim())
    .bind(check_prefix(&i.prefix)?)
    .bind(optional(&i.name))
    .bind(&i.storage)
    .bind(keep_count(&i.keep)?)
    .bind(engine)
    .bind(if compose { "compose" } else { "database" })
    .bind(target)
    .bind(compose.then(|| i.service.trim()))
    .bind(metadata)
    .execute(&app.pool)
    .await?;
    Ok(Redirect::to(&format!("/backups/{id}")))
}

pub async fn show(State(app): State<App>, actor: Actor, Path(id): Path<String>) -> AppResult<Html> {
    let (row, service, _) = load(&app, &actor, &id).await?;
    let storages = storage::options(&app, &actor).await?;
    let base = format!("/backups/{id}");
    let text = |key: &str| row[key].as_str().unwrap_or("");
    Ok(ui::page(
        &actor,
        &format!("Backup of {}", service.name()),
        html! {
            p { a href="/backups" { "All backups" } }
            p { (text("databaseType")) " database " (text("database")) @if !text("serviceName").is_empty() { " in " (text("serviceName")) } ". Next run: " (next_run(text("schedule"), "UTC", row["enabled"] == true)) "." }
            (ui::action(&format!("{base}/run"), "Back up now", None, &[]))
            (ui::action(&format!("{base}/delete"), "Delete", Some("Delete this backup plan? Files already in the bucket are kept."), &[]))
            a href=(format!("{base}/restore")) { "Restore" }
            (runs::history(&app, "backupId", &id).await?)
            h2 { "Settings" }
            form method="post" action=(base) { (fields(Some(&row), &storages)) button { "Save backup" } }
        },
    ))
}

pub async fn update(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(i): Form<BackupInput>,
) -> AppResult<Redirect> {
    i.check()?;
    let (_, service, _) = load(&app, &actor, &id).await?;
    servers::open(&app, &actor, service.server_id()).await?;
    storage::load(&app, &actor, &i.storage).await?;
    sqlx::query(
        r#"update backup set schedule = $1, enabled = $2, database = $3, prefix = $4, "customName" = $5, "destinationId" = $6,
             "keepLatestCount" = $7 where "backupId" = $8"#,
    )
    .bind(i.schedule.trim())
    .bind(i.enabled.is_some())
    .bind(i.database.trim())
    .bind(check_prefix(&i.prefix)?)
    .bind(optional(&i.name))
    .bind(&i.storage)
    .bind(keep_count(&i.keep)?)
    .bind(&id)
    .execute(&app.pool)
    .await?;
    Ok(Redirect::to(&format!("/backups/{id}")))
}

pub async fn delete(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
) -> AppResult<Redirect> {
    load(&app, &actor, &id).await?;
    sqlx::query(r#"delete from backup where "backupId" = $1"#)
        .bind(&id)
        .execute(&app.pool)
        .await?;
    Ok(Redirect::to("/backups"))
}

pub async fn run(app: &App, actor: &Actor, id: &str) -> AppResult<String> {
    let (row, source, storage) = open(app, actor, id).await?;
    let script = backup_script(&row, &source, &storage)?;
    start(app, actor, id, source, "Back up", script).await
}

async fn start(
    app: &App,
    actor: &Actor,
    id: &str,
    source: Source,
    verb: &'static str,
    script: String,
) -> AppResult<String> {
    let (_, target) = servers::open(app, actor, source.service.server_id()).await?;
    let lock = swarm::lock(app, &format!("backup:{}", source.service.id))?;
    let title = format!("{verb} {}", source.service.name());
    let (notifier, org) = (app.clone(), actor.org_id.clone());
    let (service, name) = (source.service.id.clone(), source.service.name().to_string());
    tracked(
        app,
        actor,
        title,
        "backupId",
        id,
        move |job: Arc<Job>| async move {
            let _lock = lock;
            let result = target.root_secret_job(&script, &job).await;
            if verb == "Back up" {
                let failure = result.as_ref().err().map(|e| {
                    format!("{}\n{}", job.tail(), jobs::reason(e))
                        .trim()
                        .to_string()
                });
                let state = if failure.is_some() {
                    "failed"
                } else {
                    "finished"
                };
                let title = format!("Backup of {} {state}", name);
                notify::finished(
                    &notifier,
                    &org,
                    Event::DatabaseBackup,
                    &service,
                    title,
                    format!("/jobs/{}", job.id),
                    failure,
                )
                .await;
            }
            result
        },
    )
    .await
}

pub async fn run_now(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
) -> AppResult<Redirect> {
    Ok(Redirect::to(&run(&app, &actor, &id).await?))
}

pub fn restore_form(
    action: &str,
    files: &[(String, String, String)],
    extra: Html,
    warning: &str,
) -> Html {
    html! {
        form method="post" action=(action) data-confirm=(warning) {
            @if files.is_empty() { p.muted { "No backup files were found in this service's folder." } } @else {
                label { "Backup (times in UTC)" select name="file" {
                    @for (time, size, name) in files { option value=(name) { (time) ", " (size) ", " (name) } }
                } }
            }
            details open[files.is_empty()] {
                summary { "Another file in the bucket" }
                label { "Full path" input name="other" autocapitalize="off" placeholder="old-service/2026-01-01.sql.gz"; }
            }
            (extra)
            p.error { (warning) }
            button.danger { "Restore" }
        }
        @if !files.is_empty() {
            h2 { "Download a file" }
            form method="post" action=(action.replace("/restore", "/download")) {
                label { "Backup" select name="file" {
                    @for (time, size, name) in files { option value=(name) { (time) ", " (size) ", " (name) } }
                } }
                button.quiet { "Get a link" }
            }
        }
    }
}

/// The key to restore: one typed in full, or one picked from the service's folder.
pub fn chosen_file(folder: &str, file: &str, other: &str) -> AppResult<String> {
    let key = match other.trim().trim_start_matches('/') {
        "" if file.is_empty() => return bad("Choose a backup file."),
        "" => format!("{folder}/{file}"),
        other => other.to_string(),
    };
    if !is_key(&key) {
        return bad("The file path is not valid.");
    }
    Ok(key)
}

type Files = Vec<(String, String, String)>;

async fn in_folder(target: &Target, source: &Source, storage: &Storage) -> AppResult<Files> {
    let include = format!("*.{}", source.engine.extension());
    storage::files(target, storage, &format!("{}/", source.folder), &include).await
}

/// The files that a backup has written: time, size and name.
pub async fn stored(app: &App, actor: &Actor, id: &str) -> AppResult<Files> {
    let (_, source, storage) = open(app, actor, id).await?;
    let (_, target) = servers::open(app, actor, source.service.server_id()).await?;
    in_folder(&target, &source, &storage).await
}

pub async fn files(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
) -> AppResult<Html> {
    let (row, source, storage) = open(&app, &actor, &id).await?;
    let (_, target) = servers::open(&app, &actor, source.service.server_id()).await?;
    let files = in_folder(&target, &source, &storage).await?;
    let base = format!("/backups/{id}");
    Ok(ui::page(
        &actor,
        &format!("Restore {}", source.service.name()),
        html! {
            p { a href=(base) { "Back to the backup" } }
            (restore_form(&format!("{base}/restore"), &files, html! {
                label { "Restore into the database, which must exist" input name="database" required value=(row["database"].as_str().unwrap_or("")) autocapitalize="off"; }
            }, "Tables and collections that are in the backup replace the current ones. Changes made since then are lost."))
        },
    ))
}

#[derive(Deserialize)]
pub struct RestoreInput {
    #[serde(default)]
    file: String,
    #[serde(default)]
    other: String,
    database: String,
}

pub async fn restore(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(i): Form<RestoreInput>,
) -> AppResult<Redirect> {
    let (_, source, storage) = open(&app, &actor, &id).await?;
    let key = chosen_file(&source.folder, &i.file, &i.other)?;
    let script = restore_script(&source, &storage, &key, i.database.trim())?;
    Ok(Redirect::to(
        &start(&app, &actor, &id, source, "Restore", script).await?,
    ))
}

/// Only files in the service's own folder, because the bucket may hold those of others.
pub async fn link(app: &App, actor: &Actor, id: &str, file: &str) -> AppResult<String> {
    let (_, source, storage) = open(app, actor, id).await?;
    let (_, target) = servers::open(app, actor, source.service.server_id()).await?;
    storage::link(&target, &storage, &chosen_file(&source.folder, file, "")?).await
}

#[derive(Deserialize)]
pub struct DownloadInput {
    #[serde(default)]
    pub file: String,
}

pub async fn download_link(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(i): Form<DownloadInput>,
) -> AppResult<Html> {
    let url = link(&app, &actor, &id, &i.file).await?;
    Ok(link_page(&actor, &url, &format!("/backups/{id}/restore")))
}

/// A page and not a redirect, because the policy of the forms page allows only this server.
pub fn link_page(actor: &Actor, url: &str, back: &str) -> Html {
    ui::page(
        actor,
        "Download a backup",
        html! {
            p { a href=(url) rel="noreferrer" { "Download the file" } }
            p.muted { "The link works for 15 minutes, for everyone who has it." }
            p { a href=(back) { "Back" } }
        },
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn database_names_cannot_become_options_or_connection_strings() {
        assert!(is_database("my-app_1"));
        for bad in ["", "-x", "host=evil", "postgres://x", "a\nb"] {
            assert!(!is_database(bad), "{bad:?}");
        }
    }

    #[test]
    fn restore_paths_stay_inside_the_bucket() {
        assert_eq!(chosen_file("db", "a/b.gz", "").unwrap(), "db/a/b.gz");
        assert_eq!(chosen_file("db", "x", "/other/b.gz").unwrap(), "other/b.gz");
        assert!(chosen_file("db", "../x", "").is_err());
        assert!(chosen_file("db", "", " ").is_err());
    }
}
