use std::sync::Arc;

use axum::Form;
use axum::extract::{Path, State};
use axum::response::Redirect;
use maud::{Html, html};
use serde::Deserialize;
use serde_json::Value;
use sqlx::AssertSqlSafe;

use crate::access::Actor;
use crate::apps::{check, optional};
use crate::backups::{
    DownloadInput, check_prefix, chosen_file, keep_count, link_page, restore_form, storage_select,
};
use crate::error::{AppResult, bad};
use crate::jobs::{self, Job};
use crate::notify::{self, Event};
use crate::orgs::clean_name;
use crate::runs::{self, cron_field, next_run, tracked};
use crate::storage::{self, Storage, download, folder_of, is_key, retention};
use crate::swarm::{self, Service};
use crate::util::{app_name, is_docker_name, now_iso, quote, random};
use crate::{App, servers, ui};

pub const TAR_IMAGE: &str = "ubuntu:24.04";

/// Without this, a lost connection would kill the script before its EXIT trap starts the service.
pub const GUARD: &str = "trap '' PIPE; trap 'exit 1' HUP INT TERM\n";

pub struct Plan {
    row: Value,
    service: Service,
    storage: Storage,
    volume: String,
    folder: String,
    /// The Swarm service, or the project and service of a Compose container.
    runner: Runner,
}

pub enum Runner {
    Swarm(String),
    Compose(String, String),
}

impl Runner {
    /// Shell lines that stop the containers, with a trap that always starts them again.
    pub fn pause(&self) -> String {
        match self {
            Self::Swarm(name) => {
                let q = quote(name);
                format!(
                    "replicas=$(docker service inspect --format '{{{{.Spec.Mode.Replicated.Replicas}}}}' {q})
resume() {{ [ -z \"$replicas\" ] || {{ docker service scale --detach {q}=\"$replicas\" >/dev/null; replicas=; echo 'Starting the service again.'; }}; }}
{GUARD}trap 'resume; rm -rf \"$work\"' EXIT
echo 'Stopping the service.'
docker service scale --detach {q}=0 >/dev/null
i=0
while [ -n \"$(docker ps -q --filter {})\" ]; do i=$((i+1)); [ $i -le 90 ] || {{ echo 'The service did not stop in time.' >&2; exit 1; }}; sleep 1; done
",
                    quote(&format!("label=com.docker.swarm.service.name={name}"))
                )
            }
            Self::Compose(project, service) => format!(
                "running=$(docker ps -q --filter {} --filter {})
resume() {{ [ -z \"$running\" ] || {{ docker start $running >/dev/null; running=; echo 'Starting the service again.'; }}; }}
{GUARD}trap 'resume; rm -rf \"$work\"' EXIT
[ -z \"$running\" ] || {{ echo 'Stopping the service.'; docker stop $running >/dev/null; }}
",
                quote(&format!("label=com.docker.compose.project={project}")),
                quote(&format!("label=com.docker.compose.service={service}"))
            ),
        }
    }
}

/// `docker volume inspect` keeps a misspelt name from creating and saving an empty volume.
fn check_volume(volume: &str) -> String {
    format!(
        "docker volume inspect {} >/dev/null 2>&1 || {{ echo {} >&2; exit 1; }}\n",
        quote(volume),
        quote(&format!(
            "There is no volume named {volume} on this server."
        ))
    )
}

impl Plan {
    fn backup_script(&self) -> AppResult<String> {
        let folder = folder_of(&self.folder, self.row["prefix"].as_str().unwrap_or(""));
        let time = chrono::Utc::now().format("%Y-%m-%dT%H-%M-%S-%3fZ");
        let key = format!("{folder}{}-{time}.tar", self.volume);
        if !is_key(&key) {
            return bad("The folder of this backup is not valid.");
        }
        let file = quote(&self.storage.path(&key));
        // tar ends with 1 if a file changed while it was read, which is normal on a live volume.
        let tar = format!(
            "{{ docker run --rm -v {}:/volume:ro {TAR_IMAGE} tar --numeric-owner -cf - -C /volume . </dev/null || [ $? -eq 1 ]; }}",
            quote(&self.volume)
        );
        let transfer = if self.row["turnOff"] == true {
            format!(
                "{}{tar} >\"$work/volume.tar\"\nresume\nrclone rcat {file} <\"$work/volume.tar\" || touch \"$work/failed\"\n",
                self.runner.pause()
            )
        } else {
            format!(
                "{{ {tar} || touch \"$work/failed\"; }} | rclone rcat {file} || touch \"$work/failed\"\n"
            )
        };
        Ok(format!(
            "set -e
{}{}docker image inspect {TAR_IMAGE} >/dev/null 2>&1 || docker pull -q {TAR_IMAGE} >/dev/null
work=$(mktemp -d /var/tmp/opendeploy-volume-XXXXXX); trap 'rm -rf \"$work\"' EXIT
echo {}
{transfer}if [ -e \"$work/failed\" ]; then
  rclone deletefile {file} >/dev/null 2>&1 </dev/null || true
  echo 'The backup failed, so the incomplete file was removed.' >&2
  exit 1
fi
echo \"Saved $(rclone lsf --format s {file} </dev/null) bytes.\"
{}",
            self.storage.script()?,
            check_volume(&self.volume),
            quote(&format!("Saving the volume {} to {key}.", self.volume)),
            retention(
                &self.storage,
                &folder,
                &format!("{}-*.tar", self.volume),
                self.row["keepLatestCount"].as_i64()
            ),
        ))
    }

    fn restore_script(&self, key: &str) -> AppResult<String> {
        let volume = quote(&self.volume);
        Ok(format!(
            "set -e
{}docker image inspect {TAR_IMAGE} >/dev/null 2>&1 || docker pull -q {TAR_IMAGE} >/dev/null
in_use() {{ [ -z \"$(docker ps -q --filter volume={volume})\" ] || {{ echo 'The volume is in use. Stop the service first. Nothing was changed.' >&2; exit 1; }}; }}
in_use
work=$(mktemp -d /var/tmp/opendeploy-volume-XXXXXX); trap 'rm -rf \"$work\"' EXIT
{}docker run --rm -i {TAR_IMAGE} tar -tf - <\"$work/volume.tar\" >/dev/null || {{ echo 'The backup file is damaged. Nothing was changed.' >&2; exit 1; }}
in_use
echo 'Replacing the contents of the volume.'
docker run --rm -i -v {volume}:/volume {TAR_IMAGE} sh -c 'find /volume -mindepth 1 -delete && tar --numeric-owner -xpf - -C /volume' <\"$work/volume.tar\"
echo 'The volume was restored. Start the service again.'",
            self.storage.script()?,
            download(&self.storage, key, "$work/volume.tar"),
        ))
    }
}

pub async fn load(app: &App, actor: &Actor, id: &str) -> AppResult<Plan> {
    let row: Value = sqlx::query_scalar(
        r#"select to_jsonb(v) from volume_backup v where "volumeBackupId" = $1"#,
    )
    .bind(id)
    .fetch_one(&app.pool)
    .await?;
    let (table, owner) = runs::owner(&row)?;
    let service = swarm::load(app, actor, table, &owner).await?;
    let storage = storage::load(app, actor, row["destinationId"].as_str().unwrap_or("")).await?;
    let volume = row["volumeName"].as_str().unwrap_or("").to_string();
    if !is_docker_name(&volume) {
        return bad("The volume name of this backup is not valid.");
    }
    let name = service.app_name()?.to_string();
    let part = row["serviceName"].as_str().unwrap_or("");
    let (folder, runner) = if table == "compose" {
        if !is_docker_name(part) {
            return bad("This backup has no valid service name.");
        }
        let joined = format!("{name}_{part}");
        let runner = if service.text("composeType") == "stack" {
            Runner::Swarm(joined.clone())
        } else {
            Runner::Compose(name, part.into())
        };
        (joined, runner)
    } else {
        (name.clone(), Runner::Swarm(name))
    };
    Ok(Plan {
        row,
        service,
        storage,
        volume,
        folder,
        runner,
    })
}

fn fields(row: Option<&Value>, storages: &[(String, String)]) -> Html {
    let get = |key: &str| row.and_then(|r| r[key].as_str()).unwrap_or("");
    html! {
        label { "Name" input name="name" required maxlength="100" value=(get("name")); }
        label { "Docker volume name" input name="volume" required value=(get("volumeName")) autocapitalize="off"; }
        label { "Service name, only for Compose" input name="service" value=(get("serviceName")) autocapitalize="off"; }
        (storage_select(storages, get("destinationId")))
        (cron_field("schedule", row.map_or("0 3 * * *", |_| get("cronExpression"))))
        p.muted { "Times are in UTC." }
        label { "Keep only the newest files (empty keeps all)" input name="keep" type="number" min="1" max="10000" value=[row.and_then(|r| r["keepLatestCount"].as_i64()).filter(|k| *k > 0)]; }
        label { "Folder in the bucket" input name="prefix" value=(row.map_or("/", |_| get("prefix"))) autocapitalize="off"; }
        (check("stop", row.is_some_and(|r| r["turnOff"] == true), "Stop the service while its files are copied, so that they fit together"))
        (check("enabled", row.is_none_or(|r| r["enabled"] == true), "Run on this timetable"))
    }
}

pub fn create_form(services: &[(String, String)], storages: &[(String, String)]) -> Html {
    html! {
        details {
            summary { "Of a Docker volume" }
            p.muted { "For a running database, a database backup is safer than a copy of its files." }
            form method="post" action="/volume-backups" {
                label { "Belongs to" select name="target" { @for (v, n) in services { option value=(v) { (n) } } } }
                (fields(None, storages))
                button { "Create volume backup" }
            }
        }
    }
}

#[derive(Deserialize)]
pub struct VolumeInput {
    #[serde(default)]
    target: String,
    name: String,
    volume: String,
    service: String,
    storage: String,
    schedule: String,
    keep: String,
    prefix: String,
    stop: Option<String>,
    enabled: Option<String>,
}

impl VolumeInput {
    async fn check(
        &self,
        app: &App,
        actor: &Actor,
        service: &Service,
        compose: bool,
    ) -> AppResult<()> {
        clean_name(&self.name)?;
        if !is_docker_name(self.volume.trim()) {
            return bad("Enter the name of a Docker volume, as shown on the server's Docker tab.");
        }
        if compose && !is_docker_name(self.service.trim()) {
            return bad("Enter the service name from the Compose file.");
        }
        check_prefix(&self.prefix)?;
        keep_count(&self.keep)?;
        runs::check_cron(self.schedule.trim(), "UTC")?;
        servers::open(app, actor, service.server_id()).await?;
        storage::load(app, actor, &self.storage).await?;
        Ok(())
    }
}

pub async fn create(
    State(app): State<App>,
    actor: Actor,
    Form(i): Form<VolumeInput>,
) -> AppResult<Redirect> {
    let (kind, target) = i.target.split_once(':').unwrap_or(("", ""));
    let table = runs::table(kind)?;
    let service = swarm::load(&app, &actor, table, target).await?;
    i.check(&app, &actor, &service, table == "compose").await?;
    let id = random(21);
    sqlx::query(AssertSqlSafe(format!(
        r#"insert into volume_backup ("volumeBackupId", name, "volumeName", "serviceName", "destinationId", "cronExpression", "keepLatestCount",
             prefix, "turnOff", enabled, "appName", "createdAt", "serviceType", "{table}Id")
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, '{table}', $13)"#
    )))
    .bind(&id)
    .bind(i.name.trim())
    .bind(i.volume.trim())
    .bind(optional(&i.service))
    .bind(&i.storage)
    .bind(i.schedule.trim())
    .bind(keep_count(&i.keep)?)
    .bind(check_prefix(&i.prefix)?)
    .bind(i.stop.is_some())
    .bind(i.enabled.is_some())
    .bind(app_name("volume"))
    .bind(now_iso())
    .bind(target)
    .execute(&app.pool)
    .await?;
    Ok(Redirect::to(&format!("/volume-backups/{id}")))
}

pub async fn show(State(app): State<App>, actor: Actor, Path(id): Path<String>) -> AppResult<Html> {
    let plan = load(&app, &actor, &id).await?;
    let storages = storage::options(&app, &actor).await?;
    let base = format!("/volume-backups/{id}");
    let text = |key: &str| plan.row[key].as_str().unwrap_or("");
    Ok(ui::page(
        &actor,
        text("name"),
        html! {
            p { a href="/backups" { "All backups" } }
            p { "Volume " (plan.volume) " of " (plan.service.name()) ". Next run: " (next_run(text("cronExpression"), "UTC", plan.row["enabled"] == true)) "." }
            (ui::action(&format!("{base}/run"), "Back up now", (plan.row["turnOff"] == true).then_some("The service is offline while its files are copied. Continue?"), &[]))
            (ui::action(&format!("{base}/delete"), "Delete", Some("Delete this backup plan? Files already in the bucket are kept."), &[]))
            a href=(format!("{base}/restore")) { "Restore" }
            (runs::history(&app, "volumeBackupId", &id).await?)
            h2 { "Settings" }
            form method="post" action=(base) { (fields(Some(&plan.row), &storages)) button { "Save backup" } }
        },
    ))
}

pub async fn update(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(i): Form<VolumeInput>,
) -> AppResult<Redirect> {
    let plan = load(&app, &actor, &id).await?;
    i.check(
        &app,
        &actor,
        &plan.service,
        plan.row["composeId"].is_string(),
    )
    .await?;
    sqlx::query(
        r#"update volume_backup set name = $1, "volumeName" = $2, "serviceName" = $3, "destinationId" = $4, "cronExpression" = $5,
             "keepLatestCount" = $6, prefix = $7, "turnOff" = $8, enabled = $9 where "volumeBackupId" = $10"#,
    )
    .bind(i.name.trim())
    .bind(i.volume.trim())
    .bind(optional(&i.service))
    .bind(&i.storage)
    .bind(i.schedule.trim())
    .bind(keep_count(&i.keep)?)
    .bind(check_prefix(&i.prefix)?)
    .bind(i.stop.is_some())
    .bind(i.enabled.is_some())
    .bind(&id)
    .execute(&app.pool)
    .await?;
    Ok(Redirect::to(&format!("/volume-backups/{id}")))
}

pub async fn delete(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
) -> AppResult<Redirect> {
    load(&app, &actor, &id).await?;
    sqlx::query(r#"delete from volume_backup where "volumeBackupId" = $1"#)
        .bind(&id)
        .execute(&app.pool)
        .await?;
    Ok(Redirect::to("/backups"))
}

async fn start(
    app: &App,
    actor: &Actor,
    id: &str,
    plan: Plan,
    verb: &'static str,
    script: String,
) -> AppResult<String> {
    let (_, target) = servers::open(app, actor, plan.service.server_id()).await?;
    // The same lock as a deployment, because both stop and start the service.
    let lock = swarm::lock(app, &plan.service.id)?;
    let title = format!("{verb} volume {}", plan.volume);
    let (notifier, org) = (app.clone(), actor.org_id.clone());
    let (service, volume) = (plan.service.id.clone(), plan.volume.clone());
    tracked(
        app,
        actor,
        title,
        "volumeBackupId",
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
                let title = format!("Backup of volume {} {state}", volume);
                notify::finished(
                    &notifier,
                    &org,
                    Event::VolumeBackup,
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

pub async fn run(app: &App, actor: &Actor, id: &str) -> AppResult<String> {
    let plan = load(app, actor, id).await?;
    let script = plan.backup_script()?;
    start(app, actor, id, plan, "Back up", script).await
}

pub async fn run_now(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
) -> AppResult<Redirect> {
    Ok(Redirect::to(&run(&app, &actor, &id).await?))
}

pub async fn files(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
) -> AppResult<Html> {
    let plan = load(&app, &actor, &id).await?;
    let (_, target) = servers::open(&app, &actor, plan.service.server_id()).await?;
    let include = format!("{}-*.tar", plan.volume);
    let files = storage::files(
        &target,
        &plan.storage,
        &format!("{}/", plan.folder),
        &include,
    )
    .await?;
    let base = format!("/volume-backups/{id}");
    Ok(ui::page(
        &actor,
        &format!("Restore volume {}", plan.volume),
        html! {
            p { a href=(base) { "Back to the backup" } }
            p { "Stop the service first." }
            (restore_form(&format!("{base}/restore"), &files, html! {}, "Everything in the volume is deleted and replaced by the backup."))
        },
    ))
}

#[derive(Deserialize)]
pub struct RestoreInput {
    #[serde(default)]
    file: String,
    #[serde(default)]
    other: String,
}

pub async fn link(app: &App, actor: &Actor, id: &str, file: &str) -> AppResult<String> {
    let plan = load(app, actor, id).await?;
    let (_, target) = servers::open(app, actor, plan.service.server_id()).await?;
    storage::link(
        &target,
        &plan.storage,
        &chosen_file(&plan.folder, file, "")?,
    )
    .await
}

pub async fn download_link(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(i): Form<DownloadInput>,
) -> AppResult<Html> {
    let url = link(&app, &actor, &id, &i.file).await?;
    Ok(link_page(
        &actor,
        &url,
        &format!("/volume-backups/{id}/restore"),
    ))
}

pub async fn restore(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(i): Form<RestoreInput>,
) -> AppResult<Redirect> {
    let plan = load(&app, &actor, &id).await?;
    let key = chosen_file(&plan.folder, &i.file, &i.other)?;
    let script = plan.restore_script(&key)?;
    Ok(Redirect::to(
        &start(&app, &actor, &id, plan, "Restore", script).await?,
    ))
}
