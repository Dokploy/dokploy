//! Backup and restore of OpenDeploy itself: its database and the files in /etc/dokploy.

use std::os::unix::process::CommandExt;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use axum::Form;
use axum::extract::{Path, Query, State};
use axum::response::Redirect;
use maud::{Html, html};
use reqwest::Url;
use serde::Deserialize;
use serde_json::Value;
use sqlx::postgres::{PgConnectOptions, PgPoolOptions};
use sqlx::{AssertSqlSafe, ConnectOptions, Connection, PgConnection};

use crate::access::Actor;
use crate::apps::{check, optional};
use crate::archive::{BEFORE, DATABASE, FILES, KEYS, STAGE};
use crate::backups::{check_prefix, keep_count, storage_select};
use crate::error::{AppError, AppResult, bad};
use crate::jobs::{self, Job};
use crate::notify::{self, Event};
use crate::runs::{self, cron_field, next_run, tracked};
use crate::storage::{self, Storage, download, folder_of, is_key, retention};
use crate::swarm;
use crate::util::{app_name, is_docker_name, quote, random};
use crate::{App, crypto, migrate, servers, ui};

const BASE: &str = "/etc/dokploy";
const PAGE: &str = "/opendeploy-backup";
/// Encrypted columns, to find out whether the keys fit.
const ENCRYPTED: [(&str, &str); 4] = [
    ("project", "env"),
    ("environment", "env"),
    ("application", "env"),
    ("compose", "env"),
];

pub fn owner_only(actor: &Actor) -> AppResult<()> {
    if actor.local && actor.is_admin() {
        return Ok(());
    }
    Err(AppError::Forbidden(
        "This concerns OpenDeploy as a whole, with every organization in it, so only its owner can do it.",
    ))
}

fn unescape(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        let code = (bytes[i] == b'%')
            .then(|| text.get(i + 1..i + 3))
            .flatten()
            .and_then(|h| u8::from_str_radix(h, 16).ok());
        out.push(code.unwrap_or(bytes[i]));
        i += if code.is_some() { 3 } else { 1 };
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// How to reach the database of OpenDeploy.
pub struct Database {
    options: PgConnectOptions,
    pub name: String,
    password: String,
    /// The client tools must not be older than the server.
    major: i32,
}

impl Database {
    pub async fn new(app: &App) -> AppResult<Self> {
        let url = std::env::var("DATABASE_URL").map_err(anyhow::Error::from)?;
        let options: PgConnectOptions = url.parse()?;
        let version: i32 =
            sqlx::query_scalar("select current_setting('server_version_num')::int / 10000")
                .fetch_one(&app.pool)
                .await?;
        let name = sqlx::query_scalar("select current_database()::text")
            .fetch_one(&app.pool)
            .await?;
        let parsed = Url::parse(&url).map_err(anyhow::Error::from)?;
        let in_query = parsed.query_pairs().find(|(k, _)| k == "password");
        let password = match parsed.password() {
            Some(password) => unescape(password),
            None => in_query.map(|(_, v)| v.into_owned()).unwrap_or_default(),
        };
        Ok(Self {
            options,
            name,
            password,
            major: version,
        })
    }

    /// Shell lines that define `pg`, which runs a PostgreSQL client with this login.
    pub fn client(&self) -> String {
        let host = self.options.get_host();
        let image = format!("postgres:{}-alpine", self.major);
        let mut script = String::new();
        for (name, value) in [
            ("PGHOST", host),
            ("PGPORT", &self.options.get_port().to_string()),
            ("PGUSER", self.options.get_username()),
            ("PGPASSWORD", &self.password),
        ] {
            script += &format!("export {name}={}\n", quote(value));
        }
        let mount = match self.options.get_socket() {
            Some(folder) => {
                let folder = folder.display().to_string();
                script += &format!("export PGHOST={}\n", quote(&folder));
                format!(" -v {}", quote(&format!("{folder}:{folder}")))
            }
            None => String::new(),
        };
        script
            + &format!(
                "docker image inspect {image} >/dev/null 2>&1 || docker pull -q {image} >/dev/null
pg() {{ docker run --rm -i --network host{mount} -e PGHOST -e PGPORT -e PGUSER -e PGPASSWORD {image} \"$@\"; }}
"
            )
    }

    async fn connect(&self, database: &str) -> AppResult<PgConnection> {
        let options = self.options.clone().database(database);
        Ok(options.connect().await?)
    }
}

fn identifier(name: &str) -> String {
    format!("\"{}\"", name.replace('"', "\"\""))
}

async fn execute(db: &mut PgConnection, sql: String) -> AppResult<()> {
    match sqlx::raw_sql(AssertSqlSafe(sql)).execute(db).await {
        Ok(_) => Ok(()),
        Err(e) => bad(format!("PostgreSQL refused: {e}")),
    }
}

/// This program under a path that stays valid when an update replaces the file.
fn program() -> String {
    format!("/proc/{}/exe", std::process::id())
}

fn backup_script(row: &Value, db: &Database, storage: &Storage) -> AppResult<String> {
    let text = |key: &str| row[key].as_str().unwrap_or("");
    let folder = folder_of(text("appName"), text("prefix"));
    let time = chrono::Utc::now().format("%Y-%m-%dT%H-%M-%S-%3fZ");
    let name = match text("customName") {
        "" => format!("webserver-backup-{time}.zip"),
        custom => format!("webserver-backup-{custom}-{time}.zip"),
    };
    if !is_key(&format!("{folder}{name}")) {
        return bad("The folder or file name of this backup is not valid.");
    }
    let file = quote(&storage.path(&format!("{folder}{name}")));
    let keys = if row["includeEncryptionKey"] == true {
        crypto::export()
    } else {
        String::new()
    };
    Ok(format!(
        "set -e
{}{}export BACKUP_KEYS={}
work=$(mktemp -d /var/tmp/opendeploy-backup-XXXXXX); trap 'rm -rf \"$work\"' EXIT
echo 'Backing up the database.'
pg pg_dump -Fc --no-password {} </dev/null >\"$work/{DATABASE}\"
echo {}
{{ {} pack {BASE} \"$work/{DATABASE}\" </dev/null || touch \"$work/failed\"; }} | rclone rcat {file} || touch \"$work/failed\"
if [ -e \"$work/failed\" ]; then
  rclone deletefile {file} >/dev/null 2>&1 </dev/null || true
  echo 'The backup failed, so the incomplete file was removed.' >&2
  exit 1
fi
echo \"Saved $(rclone lsf --format s {file} </dev/null) bytes.\"
{}",
        storage.script()?,
        db.client(),
        quote(&keys),
        quote(&db.name),
        quote(&format!("Saving the database and {BASE} to {folder}{name}.")),
        program(),
        retention(
            storage,
            &folder,
            "webserver-backup-*.zip",
            row["keepLatestCount"].as_i64()
        ),
    ))
}

/// A plan of this organization. Whoever runs it must be the owner of this install.
async fn load(app: &App, actor: &Actor, id: &str) -> AppResult<Value> {
    owner_only(actor)?;
    Ok(sqlx::query_scalar(
        r#"select to_jsonb(b) from backup b join destination d on d."destinationId" = b."destinationId"
           where b."backupId" = $1 and b."databaseType" = 'web-server' and d."organizationId" = $2"#,
    )
    .bind(id)
    .bind(&actor.org_id)
    .fetch_one(&app.pool)
    .await?)
}

pub async fn run(app: &App, actor: &Actor, id: &str) -> AppResult<String> {
    let row = load(app, actor, id).await?;
    let storage = storage::load(app, actor, row["destinationId"].as_str().unwrap_or("")).await?;
    let script = backup_script(&row, &Database::new(app).await?, &storage)?;
    let (_, target) = servers::open(app, actor, "local").await?;
    let lock = swarm::lock(app, "backup:dokploy")?;
    let (notifier, org) = (app.clone(), actor.org_id.clone());
    let title = "Back up OpenDeploy".to_string();
    tracked(
        app,
        actor,
        title,
        "backupId",
        id,
        move |job: Arc<Job>| async move {
            let _lock = lock;
            let result = target.root_secret_job(&script, &job).await;
            let failure = result.as_ref().err().map(|e| {
                let text = format!("{}\n{}", job.tail(), jobs::reason(e));
                text.trim().to_string()
            });
            let state = if failure.is_some() {
                "failed"
            } else {
                "finished"
            };
            notify::finished(
                &notifier,
                &org,
                Event::SelfBackup,
                "",
                format!("Backup of OpenDeploy {state}"),
                format!("/jobs/{}", job.id),
                failure,
            )
            .await;
            result
        },
    )
    .await
}

fn fields(row: Option<&Value>, storages: &[(String, String)]) -> Html {
    let get = |key: &str| row.and_then(|r| r[key].as_str()).unwrap_or("");
    html! {
        (storage_select(storages, get("destinationId")))
        (cron_field("schedule", row.map_or("0 3 * * *", |_| get("schedule"))))
        p.muted { "Times are in UTC." }
        label { "Keep only the newest files (empty keeps all)" input name="keep" type="number" min="1" max="10000" value=[row.and_then(|r| r["keepLatestCount"].as_i64()).filter(|k| *k > 0)]; }
        details {
            summary { "File name" }
            label { "Folder in the bucket" input name="prefix" value=(row.map_or("/", |_| get("prefix"))) autocapitalize="off"; }
            label { "Start of the file name" input name="name" value=(get("customName")) autocapitalize="off"; }
        }
        (check("keys", row.is_none_or(|r| r["includeEncryptionKey"] == true), "Include the key of the saved variables"))
        p.muted { "With the key, the file alone is enough to move to a new server, but whoever gets the file can read every saved variable. Without it, the new server needs the same BETTER_AUTH_SECRET or ENCRYPTION_KEY." }
        (check("enabled", row.is_none_or(|r| r["enabled"] == true), "Run on this timetable"))
    }
}

#[derive(Deserialize)]
pub struct Chosen {
    #[serde(default)]
    storage: String,
}

pub async fn page(
    State(app): State<App>,
    actor: Actor,
    Query(q): Query<Chosen>,
) -> AppResult<Html> {
    owner_only(&actor)?;
    let plans: Vec<Value> = sqlx::query_scalar(
        r#"select to_jsonb(b) from backup b join destination d on d."destinationId" = b."destinationId"
           where b."databaseType" = 'web-server' and d."organizationId" = $1 order by b."backupId""#,
    )
    .bind(&actor.org_id)
    .fetch_all(&app.pool)
    .await?;
    let storages = storage::options(&app, &actor).await?;
    let mut histories = vec![];
    for plan in &plans {
        let id = plan["backupId"].as_str().unwrap_or("");
        histories.push(runs::history(&app, "backupId", id).await?);
    }
    let files = if q.storage.is_empty() {
        None
    } else {
        let storage = storage::load(&app, &actor, &q.storage).await?;
        let (_, target) = servers::open(&app, &actor, "local").await?;
        Some(storage::files(&target, &storage, "", "webserver-backup-*.zip").await?)
    };
    let warning = "Everything in OpenDeploy goes back to the state of the backup: accounts, organizations, projects, settings and files. Later changes are lost.";
    Ok(ui::page(
        &actor,
        "Backup of OpenDeploy",
        html! {
            p { a href="/backups" { "All backups" } }
            p { "Holds the database of OpenDeploy and the files in " code { (BASE) } ". The data of your own databases and volumes is not in it: they need backups of their own." }
            @for (plan, history) in plans.iter().zip(&histories) {
                @let base = format!("{PAGE}/{}", plan["backupId"].as_str().unwrap_or(""));
                @let name = storages.iter().find(|(id, _)| plan["destinationId"] == id.as_str());
                section {
                    h2 { "To " (name.map_or("", |(_, name)| name)) }
                    p { "Next run: " (next_run(plan["schedule"].as_str().unwrap_or(""), "UTC", plan["enabled"] == true)) "." }
                    (ui::action(&format!("{base}/run"), "Back up now", None, &[]))
                    (ui::action(&format!("{base}/delete"), "Delete", Some("Delete this backup plan? Files already in the bucket are kept."), &[]))
                    details { summary { "Edit" } form method="post" action=(base) { (fields(Some(plan), &storages)) button { "Save backup" } } }
                    (history)
                }
            }
            @if storages.is_empty() {
                p { "To create or restore a backup, first " a href="/storage" { "add a storage" } "." }
            } @else {
                details open[plans.is_empty()] {
                    summary { "New backup" }
                    form method="post" action=(PAGE) { (fields(None, &storages)) button { "Create backup" } }
                }
                h2 { "Restore" }
                form method="get" action=(PAGE) {
                    (storage_select(&storages, &q.storage))
                    button.quiet { "Show its files" }
                }
                @if let Some(files) = &files {
                    form method="post" action=(format!("{PAGE}/restore")) data-confirm=(warning) {
                        input type="hidden" name="storage" value=(q.storage);
                        @if files.is_empty() { p.muted { "No backup files of OpenDeploy were found in this storage." } } @else {
                            label { "Backup (times in UTC)" select name="file" {
                                @for (time, size, name) in files { option value=(name) { (time) ", " (size) ", " (name) } }
                            } }
                        }
                        details open[files.is_empty()] {
                            summary { "Another file in the bucket" }
                            label { "Full path" input name="other" autocapitalize="off"; }
                        }
                        (check("force", false, "Restore even if the saved variables cannot be read"))
                        p.error { (warning) }
                        p { "At the end OpenDeploy starts again, and you sign in with an account from the backup. Then deploy the services of this server again, so that they run with the restored settings and files. The state from before stays in the database " code { "…_before_restore" } " and in " code { (BASE) "/" (BEFORE) } " until the next restore." }
                        button.danger { "Restore" }
                    }
                }
            }
        },
    ))
}

#[derive(Deserialize)]
pub struct PlanInput {
    storage: String,
    schedule: String,
    keep: String,
    prefix: String,
    name: String,
    keys: Option<String>,
    enabled: Option<String>,
}

async fn save(app: &App, actor: &Actor, id: Option<&str>, i: PlanInput) -> AppResult<Redirect> {
    owner_only(actor)?;
    let name = i.name.trim();
    if !name.is_empty() && !is_docker_name(name) {
        return bad("Use only letters, digits, dots, dashes and underscores in the file name.");
    }
    runs::check_cron(i.schedule.trim(), "UTC")?;
    storage::load(app, actor, &i.storage).await?;
    let id = match id {
        Some(id) => {
            load(app, actor, id).await?;
            id.to_string()
        }
        None => random(21),
    };
    sqlx::query(
        r#"insert into backup ("backupId", "appName", schedule, enabled, database, prefix, "customName", "destinationId", "keepLatestCount",
             "includeEncryptionKey", "databaseType", "backupType", "userId")
           values ($1, $2, $3, $4, 'dokploy', $5, $6, $7, $8, $9, 'web-server', 'database', $10)
           on conflict ("backupId") do update set schedule = $3, enabled = $4, prefix = $5, "customName" = $6,
             "destinationId" = $7, "keepLatestCount" = $8, "includeEncryptionKey" = $9"#,
    )
    .bind(&id)
    .bind(app_name("backup"))
    .bind(i.schedule.trim())
    .bind(i.enabled.is_some())
    .bind(check_prefix(&i.prefix)?)
    .bind(optional(&i.name))
    .bind(&i.storage)
    .bind(keep_count(&i.keep)?)
    .bind(i.keys.is_some())
    .bind(&actor.id)
    .execute(&app.pool)
    .await?;
    Ok(Redirect::to(PAGE))
}

pub async fn create(
    State(app): State<App>,
    actor: Actor,
    Form(i): Form<PlanInput>,
) -> AppResult<Redirect> {
    save(&app, &actor, None, i).await
}

pub async fn update(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(i): Form<PlanInput>,
) -> AppResult<Redirect> {
    save(&app, &actor, Some(&id), i).await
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
    Ok(Redirect::to(PAGE))
}

pub async fn run_now(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
) -> AppResult<Redirect> {
    Ok(Redirect::to(&run(&app, &actor, &id).await?))
}

#[derive(Deserialize)]
pub struct RestoreInput {
    storage: String,
    #[serde(default)]
    file: String,
    #[serde(default)]
    other: String,
    force: Option<String>,
}

/// Whether the variables of the restored database can be read with these additional keys.
async fn readable(db: &mut PgConnection, keys: &str) -> AppResult<bool> {
    for (table, column) in ENCRYPTED {
        let saved: Vec<String> = sqlx::query_scalar(AssertSqlSafe(format!(
            r#"select "{column}" from "{table}" where "{column}" like 'enc:%'"#
        )))
        .fetch_all(&mut *db)
        .await?;
        if !saved.iter().all(|s| crypto::readable(s, keys)) {
            return Ok(false);
        }
    }
    Ok(true)
}

/// Moves everything in `$from` to `$to`, except the folders that restoring itself uses.
const MOVE: &str = r#"move() {
  for entry in "$1"/* "$1"/.[!.]*; do
    [ -e "$entry" ] || [ -L "$entry" ] || continue
    case "${entry##*/}" in .restore-*|.before-restore) continue;; esac
    mv "$entry" "$2"/
  done
}
"#;

/// Undoes itself when a file cannot be moved.
fn swap_files(stage: &str) -> String {
    let user = unsafe { libc::getuid() };
    format!(
        "set -e
{MOVE}cd {BASE}
[ ! -e {KEYS} ] || {{ umask 077; echo >>{stage}/{FILES}/{KEYS}; cat {KEYS} >>{stage}/{FILES}/{KEYS}; }}
[ ! -e {stage}/{FILES}/{KEYS} ] || {{ chmod 600 {stage}/{FILES}/{KEYS}; chown {user} {stage}/{FILES}/{KEYS}; }}
rm -rf {BEFORE}; mkdir -m 700 {BEFORE}
trap 'status=$?; [ $status = 0 ] || {{ move {BEFORE} .; echo \"The files could not be replaced.\" >&2; }}' EXIT
move . {BEFORE}
move {stage}/{FILES} ."
    )
}

fn swap_files_back(stage: &str) -> String {
    format!("{MOVE}cd {BASE} && move . {stage}/{FILES} && move {BEFORE} .")
}

/// Replaces the database `name` by `name_restoring` and keeps the old one.
async fn swap_databases(db: &mut PgConnection, name: &str) -> AppResult<()> {
    let old = identifier(&format!("{name}_before_restore"));
    let new = identifier(&format!("{name}_restoring"));
    let current = identifier(name);
    execute(db, format!("drop database if exists {old}")).await?;
    execute(
        db,
        format!("alter database {current} allow_connections false"),
    )
    .await?;
    let result = async {
        sqlx::query("select pg_terminate_backend(pid) from pg_stat_activity where datname = $1 and pid <> pg_backend_pid()")
            .bind(name)
            .execute(&mut *db)
            .await?;
        execute(db, format!("alter database {current} rename to {old}")).await
    }
    .await;
    if let Err(e) = result {
        execute(
            db,
            format!("alter database {current} allow_connections true"),
        )
        .await?;
        return Err(e);
    }
    execute(db, format!("alter database {old} allow_connections true")).await?;
    if let Err(e) = execute(db, format!("alter database {new} rename to {current}")).await {
        execute(db, format!("alter database {old} rename to {current}")).await?;
        return Err(e);
    }
    Ok(())
}

pub async fn restore(
    State(app): State<App>,
    actor: Actor,
    Form(i): Form<RestoreInput>,
) -> AppResult<Redirect> {
    owner_only(&actor)?;
    let key = match i.other.trim().trim_start_matches('/') {
        "" => i.file.as_str(),
        other => other,
    }
    .to_string();
    if !is_key(&key) {
        return bad("Choose a backup file.");
    }
    let storage = storage::load(&app, &actor, &i.storage).await?;
    let (_, target) = servers::open(&app, &actor, "local").await?;
    let db = Database::new(&app).await?;
    // PostgreSQL cuts longer names off without an error.
    if db.name.len() > 45 || db.name == "postgres" {
        return bad("A database with this name cannot be replaced. Restore it by hand.");
    }
    if !app.jobs.lock().unwrap().is_empty() {
        return bad(
            "Something is still running. Wait until it has finished, because OpenDeploy starts again after the restore.",
        );
    }
    let lock = swarm::lock(&app, "backup:dokploy")?;
    let force = i.force.is_some();
    let stage = format!("{STAGE}{}", random(8).to_lowercase());
    let restoring = format!("{}_restoring", db.name);
    let prepare = format!(
        "set -e
{}mkdir -p {BASE}/{stage}; chmod 700 {BASE}/{stage}; cd {BASE}/{stage}
{}{} unpack backup.zip .
rm backup.zip",
        storage.script()?,
        download(&storage, &key, "backup.zip"),
        program(),
    );
    let load = format!(
        "set -e
{}echo 'Loading the database.'
pg pg_restore --no-password --no-owner --no-acl --exit-on-error -d {} <{BASE}/{stage}/{DATABASE}",
        db.client(),
        quote(&restoring),
    );
    let jobs = app.jobs.clone();
    let url = jobs::spawn(&app, &actor, "Restore OpenDeploy".into(), move |job: Arc<Job>| async move {
        let _lock = lock;
        let result = async {
            target.root_secret_job(&prepare, &job).await?;
            let mut admin = db.connect("postgres").await?;
            execute(&mut admin, format!("drop database if exists {}", identifier(&restoring))).await?;
            execute(&mut admin, format!("create database {} template template0", identifier(&restoring))).await?;
            target.root_secret_job(&load, &job).await?;

            job.line("Checking the restored data.");
            let pool = PgPoolOptions::new()
                .max_connections(1)
                .connect_with(db.options.clone().database(&restoring))
                .await?;
            if let Err(e) = migrate::run(&pool).await {
                tracing::error!("the restored database: {e:#}");
                return bad("This is not a database of OpenDeploy, or a newer version made it.");
            }
            let accounts: i64 = sqlx::query_scalar(r#"select count(*) from "user""#)
                .fetch_one(&pool)
                .await?;
            if accounts == 0 {
                return bad("The backup holds no account, so nobody could sign in.");
            }
            let keys = target
                .root(&format!("cat {BASE}/{stage}/{FILES}/{KEYS} 2>/dev/null || true"))
                .await?
                .ok()?;
            let mut connection = pool.acquire().await?;
            let ssh_keys: Vec<String> = sqlx::query_scalar(
                r#"select "privateKey" from "ssh-key" where "privateKey" like 'ssh:v1:%'"#
            ).fetch_all(&mut *connection).await?;
            if ssh_keys.iter().any(|k| crypto::decrypt_ssh(k).is_err()) {
                if !force {
                    return bad("The SSH keys in this backup need the BETTER_AUTH_SECRET of the old server. Start OpenDeploy with it, or choose to restore without them.");
                }
                job.line("The SSH keys in this backup cannot be read, so the servers have to be connected again.");
            }
            if !force && !readable(&mut connection, &keys).await? {
                return bad("The saved variables in this backup were encrypted with another key. Start OpenDeploy with the BETTER_AUTH_SECRET or ENCRYPTION_KEY of the old server, or choose to restore without them.");
            }
            drop(connection);
            pool.close().await;

            if jobs.lock().unwrap().len() > 1 {
                return bad("Something else was started meanwhile, so nothing was replaced. Try again when it has finished.");
            }
            job.line("\nThe backup is complete. OpenDeploy starts again now. Sign in with an account from the backup.");
            // Leaves the page that shows this log the time to fetch the last line.
            tokio::time::sleep(Duration::from_secs(4)).await;
            target.root(&swap_files(&stage)).await?.ok()?;
            if let Err(e) = swap_databases(&mut admin, &db.name).await {
                target.root(&swap_files_back(&stage)).await?.ok()?;
                return Err(e);
            }
            admin.close().await?;
            Ok(())
        }
        .await;
        let clean = format!("rm -rf {BASE}/{stage}");
        if let Err(e) = result {
            job.line("\nNothing was changed.");
            let _ = target.root(&clean).await;
            if let Ok(mut admin) = db.connect("postgres").await {
                let drop = format!("drop database if exists {} with (force)", identifier(&restoring));
                let _ = execute(&mut admin, drop).await;
            }
            return Err(e);
        }
        // Traefik still has the replaced files open. If its settings are missing in the backup, Docker
        // would put a folder in their place, and Traefik could not start any more.
        let traefik = &format!(
            "cd {BASE}
old={BEFORE}/traefik/traefik.yml
[ -e traefik/traefik.yml ] || [ ! -f $old ] || {{ mkdir -p traefik/dynamic; cp -p $old traefik/; }}
docker restart dokploy-traefik >/dev/null 2>&1 || true"
        );
        for script in [&*clean, traefik] {
            let _ = target.root(script).await;
        }
        Err(start_again(None).into())
    })
    .await?;
    Ok(Redirect::to(&url))
}

/// Replaces this process by a new one, which reads the restored database and files. Returns only
/// if that fails.
pub fn start_again(path: Option<PathBuf>) -> anyhow::Error {
    let path = path.or_else(|| std::env::current_exe().ok());
    let path = path.filter(|p| p.exists());
    let error = std::process::Command::new(path.unwrap_or_else(|| program().into()))
        .args(std::env::args_os().skip(1))
        .exec();
    anyhow::Error::from(error).context("OpenDeploy could not start again")
}

/// The plans that are due, for the scheduler: id, cron expression, organization.
pub const PLANS: &str = r#"
    select 'dokploy', b."backupId", b.schedule, 'UTC', d."organizationId", '' from backup b
    join destination d on d."destinationId" = b."destinationId"
    where b.enabled and b."databaseType" = 'web-server'"#;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn passwords_are_taken_from_the_address() {
        assert_eq!(unescape("p%40ss%2Fw%C3%A9+%"), "p@ss/wé+%");
        assert_eq!(identifier("a\"b"), "\"a\"\"b\"");
    }

    #[test]
    fn files_are_replaced_and_brought_back() {
        let root = std::env::temp_dir().join(format!("opendeploy-swap-{}", random(8)));
        for (file, text) in [
            ("a", "old"),
            (".hidden", "old"),
            ("encryption.key", "k0"),
            (".restore-x/filesystem/a", "new"),
            (".restore-x/filesystem/encryption.key", "k1"),
        ] {
            let path = root.join(file);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, text).unwrap();
        }
        let sh = |script: String| {
            let script = script.replace(BASE, root.to_str().unwrap());
            let out = std::process::Command::new("sh")
                .arg("-c")
                .arg(script)
                .output()
                .unwrap();
            assert!(out.status.success(), "{out:?}");
        };
        let read = |p: &str| std::fs::read_to_string(root.join(p)).ok();
        sh(swap_files(".restore-x"));
        assert_eq!(read("a").as_deref(), Some("new"));
        assert_eq!(read("encryption.key").as_deref(), Some("k1\nk0"));
        assert_eq!(read(".before-restore/.hidden").as_deref(), Some("old"));
        assert!(read(".hidden").is_none());
        sh(swap_files_back(".restore-x"));
        assert_eq!(read("a").as_deref(), Some("old"));
        assert_eq!(read(".hidden").as_deref(), Some("old"));
        std::fs::remove_dir_all(root).unwrap();
    }
}
