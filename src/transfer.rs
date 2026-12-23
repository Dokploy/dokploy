//! Moves a service and its data to another server.

use std::collections::BTreeSet;
use std::sync::Arc;
use std::time::Duration;

use axum::Form;
use axum::extract::{Path, State};
use axum::response::Redirect;
use maud::{Html, html};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::access::Actor;
use crate::apps::{self, check};
use crate::copies::table;
use crate::error::{AppError, AppResult, bad};
use crate::exec::{Event, Feed, Target, as_root};
use crate::jobs::{self, Job};
use crate::storage::human_size;
use crate::swarm::{self, Service, api};
use crate::util::{is_docker_name, quote};
use crate::volumes::TAR_IMAGE;
use crate::{App, compose, databases, domains, networks, previews, servers};

pub async fn section(app: &App, actor: &Actor, s: &Service, base: &str) -> AppResult<Html> {
    let servers = servers::for_services(app, actor).await?;
    let others: Vec<_> = servers
        .iter()
        .filter(|(id, _)| id != s.server_id())
        .collect();
    if others.is_empty() || !actor.may("create_services") {
        return Ok(html! {});
    }
    Ok(html! {
        details {
            summary { "Move to another server" }
            p.muted { "Stops the service, copies its volumes, folders and files, and deploys it on the other server. It is offline until that is done. If copying fails, it starts again here." }
            p.muted { "Other services reach it by its internal name only on the same server. Domains must point to the new server's address." }
            form method="post" action=(format!("{base}/move")) data-confirm=(format!("Stop {} and move it to the other server?", s.name())) {
                label { "New server" select name="server" { @for (id, name) in &others { option value=(id) { (name) } } } }
                (check("keep", false, "Use volumes and folders that already exist there as they are, instead of refusing"))
                (check("remove", false, "Delete the volumes and files on the old server when the service runs on the new one"))
                button { "Move" }
            }
        }
    })
}

#[derive(Deserialize)]
pub struct MoveInput {
    server: String,
    keep: Option<String>,
    remove: Option<String>,
}

pub async fn move_application(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(i): Form<MoveInput>,
) -> AppResult<Redirect> {
    start(app, actor, "application", &id, i).await
}

pub async fn move_compose(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(i): Form<MoveInput>,
) -> AppResult<Redirect> {
    start(app, actor, "compose", &id, i).await
}

pub async fn move_database(
    State(app): State<App>,
    actor: Actor,
    Path((kind, id)): Path<(String, String)>,
    Form(i): Form<MoveInput>,
) -> AppResult<Redirect> {
    start(app, actor, databases::Kind::parse(&kind)?.slug(), &id, i).await
}

/// Passes the output of one command to another one, usually on another server.
async fn pipe(from: &Target, read: &str, to: &Target, write: &str, job: &Job) -> AppResult<u64> {
    const STEP: u64 = 256 << 20;
    let mut source = from.start(&as_root(read), None).await?;
    let mut sink = to.start(&as_root(write), None).await?;
    let input = sink.input;
    let send = async {
        let (mut bytes, mut shown, mut errors) = (0, 0, String::new());
        while let Some(event) = source.output.recv().await {
            match event {
                Event::Data(data) => {
                    bytes += data.len() as u64;
                    if input.send(Feed::Data(data)).await.is_err() {
                        break;
                    }
                    if bytes - shown >= STEP {
                        shown = bytes;
                        job.line(&format!("  {} so far", human_size(bytes)));
                    }
                }
                Event::Error(text) => errors += &String::from_utf8_lossy(&text),
                Event::Exit(0) => {
                    let _ = input.send(Feed::End).await;
                    return Ok(bytes);
                }
                Event::Exit(_) => break,
            }
        }
        Err(errors)
    };
    let receive = async {
        let mut errors = String::new();
        while let Some(event) = sink.output.recv().await {
            match event {
                Event::Data(text) | Event::Error(text) => {
                    errors += &String::from_utf8_lossy(&text);
                }
                Event::Exit(0) => return Ok(()),
                Event::Exit(_) => break,
            }
        }
        Err(errors)
    };
    let failed = |side: &str, text: String| {
        AppError::Remote(format!("{side} the data failed. {}", text.trim()))
    };
    tokio::pin!(send, receive);
    // Neither side may wait for the other one after it has failed.
    tokio::select! {
        sent = &mut send => {
            let bytes = sent.map_err(|e| failed("Reading", e))?;
            receive.await.map_err(|e| failed("Writing", e))?;
            Ok(bytes)
        }
        received = &mut receive => match received {
            Ok(()) => Err(failed("Writing", "It ended too early.".into())),
            Err(e) => Err(failed("Writing", e)),
        }
    }
}

struct Volume {
    name: String,
    /// Belongs to this service alone, so it can be deleted with it.
    own: bool,
}

struct Data {
    volumes: Vec<Volume>,
    paths: Vec<String>,
}

/// The containers and volumes of a service carry this label.
fn label(table: &str, s: &Service) -> AppResult<String> {
    let label = match table {
        "compose" if compose::is_stack(s) => "com.docker.stack.namespace",
        "compose" => "com.docker.compose.project",
        _ => "com.docker.swarm.service.name",
    };
    Ok(quote(&format!("label={label}={}", s.app_name()?)))
}

/// Docker makes up such names for volumes that a new container does not find again.
fn is_anonymous(volume: &str) -> bool {
    volume.len() == 64 && volume.bytes().all(|b| b.is_ascii_hexdigit())
}

impl Data {
    async fn find(table: &str, s: &Service, source: &Target) -> AppResult<Self> {
        let filter = label(table, s)?;
        let mut script = format!(
            "for c in $(docker ps -aq --filter {filter}); do docker inspect --format '{{{{range .Mounts}}}}{{{{if eq .Type \"volume\"}}}}{{{{println \"used\" .Name}}}}{{{{else if eq .Type \"bind\"}}}}{{{{println \"path\" .Source}}}}{{{{end}}}}{{{{end}}}}' \"$c\"; done\n"
        );
        if table == "compose" {
            script += &format!(
                "docker volume ls -q --filter {filter} | while read -r v; do echo \"own $v\"; done\n"
            );
        }
        let mut text = source.root(&script).await?.ok()?;
        for m in &s.mounts {
            text += &match m["type"].as_str() {
                Some("volume") => format!("own {}\n", m["volumeName"].as_str().unwrap_or("")),
                Some("bind") => format!("path {}\n", m["hostPath"].as_str().unwrap_or("")),
                _ => continue,
            };
        }
        Ok(Self::parse(&text, &s.dir()?))
    }

    /// `dir` is the folder of the service in OpenDeploy, which always goes along.
    fn parse(text: &str, dir: &str) -> Self {
        let (mut own, mut used, mut found) = (BTreeSet::new(), BTreeSet::new(), BTreeSet::new());
        for line in text.lines() {
            match line.split_once(' ') {
                Some(("own", v)) => own.insert(v.trim()),
                Some(("used", v)) => used.insert(v.trim()),
                Some(("path", p)) => found.insert(p.trim().trim_end_matches('/')),
                _ => false,
            };
        }
        let volumes = own
            .union(&used)
            .filter(|v| is_docker_name(v) && !is_anonymous(v))
            .map(|v| Volume {
                name: (*v).into(),
                own: own.contains(v),
            })
            .collect();
        let mut paths = vec![dir.to_string()];
        // Sorted, so a folder comes before everything in it.
        for path in found.into_iter().filter(|p| p.starts_with('/')) {
            if !paths
                .iter()
                .any(|p| path == p || path.starts_with(&format!("{p}/")))
            {
                paths.push(path.into());
            }
        }
        Self { volumes, paths }
    }

    /// Leaves out what is not there and what is no file or folder, such as Docker's socket.
    async fn drop_missing(&mut self, source: &Target, job: &Job) -> AppResult<()> {
        let mut script = String::new();
        for path in &self.paths {
            let p = quote(path);
            script += &format!("[ -d {p} ] || [ -f {p} ] && echo y || echo n\n");
        }
        let answers = source.root(&script).await?.ok()?;
        let mut answers = answers.lines();
        let mut first = true;
        self.paths.retain(|path| {
            let there = answers.next() == Some("y");
            if !there && !first {
                job.line(&format!(
                    "Not copied, because it is no file or folder: {path}"
                ));
            }
            first = false;
            there
        });
        Ok(())
    }

    /// Whatever has a copy on the new server already is taken out and returned.
    async fn split_existing(&mut self, target: &Target) -> AppResult<Vec<String>> {
        let mut existing = Vec::new();
        let mut volumes = Vec::new();
        for v in std::mem::take(&mut self.volumes) {
            match api(target, "GET", &format!("/volumes/{}", v.name), None, None)
                .await?
                .0
            {
                404 => volumes.push(v),
                200 => existing.push(format!("volume {}", v.name)),
                _ => return bad("Docker on the new server did not say which volumes it has."),
            }
        }
        self.volumes = volumes;
        let mut script = String::new();
        for path in &self.paths {
            let p = quote(path);
            script += &format!(
                "if [ -d {p} ]; then [ -z \"$(ls -A {p})\" ]; else [ ! -e {p} ] && [ ! -L {p} ]; fi && echo free || echo used\n"
            );
        }
        let answers = target.root(&script).await?.ok()?;
        let mut answers = answers.lines();
        self.paths.retain(|path| {
            let free = answers.next() == Some("free");
            if !free {
                existing.push(path.clone());
            }
            free
        });
        Ok(existing)
    }
}

/// What starts the service again on the old server.
enum Before {
    Stopped,
    Script(String),
    Deployed,
}

async fn stop(table: &str, s: &Service, source: &Target, job: &Job) -> AppResult<Before> {
    let name = s.app_name()?;
    let q = quote(name);
    if table == "compose" {
        let filter = label(table, s)?;
        let running = source
            .root(&format!("docker ps -q --filter {filter}"))
            .await?
            .ok()?;
        let running: Vec<&str> = running.lines().collect();
        if running.is_empty() {
            return Ok(Before::Stopped);
        }
        return Ok(if compose::is_stack(s) {
            source
                .root_job(&compose::remove_stack(name), None, job)
                .await?;
            Before::Deployed
        } else {
            source
                .root_job(&format!("docker compose -p {q} stop"), None, job)
                .await?;
            Before::Script(format!("docker start {} >/dev/null", running.join(" ")))
        });
    }
    let (status, service) = api(source, "GET", &format!("/services/{name}"), None, None).await?;
    let copies = service["Spec"]["Mode"]["Replicated"]["Replicas"].as_i64();
    let filter = quote(&format!("label=com.docker.swarm.service.name={name}"));
    let ended = format!(
        "i=0
while [ -n \"$(docker ps -q --filter {filter})\" ]; do i=$((i+1)); [ $i -le 90 ] || {{ echo 'The service did not stop in time.' >&2; exit 1; }}; sleep 1; done"
    );
    if status == 404 || copies == Some(0) {
        // It may have been stopped a moment ago, and a database still writes while it ends.
        source.root_job(&ended, None, job).await?;
        return Ok(Before::Stopped);
    }
    let script = format!("{}\n{ended}", swarm::scale_script(name, 0));
    let before = match copies {
        Some(copies) => Before::Script(swarm::scale_script(name, copies)),
        None => Before::Deployed,
    };
    if let Err(e) = source.root_job(&script, None, job).await {
        if let Before::Script(script) = &before {
            source.root_job(script, None, job).await?;
        }
        return Err(e);
    }
    Ok(before)
}

async fn copy_volume(source: &Target, target: &Target, volume: &str, job: &Job) -> AppResult<()> {
    let (status, info) = api(source, "GET", &format!("/volumes/{volume}"), None, None).await?;
    if status == 404 {
        job.line(&format!("The volume {volume} does not exist yet."));
        return Ok(());
    }
    let body = json!({
        "Name": volume, "Driver": info["Driver"], "DriverOpts": info["Options"], "Labels": info["Labels"],
    });
    let (status, reply) = api(target, "POST", "/volumes/create", None, Some(&body)).await?;
    if status >= 300 {
        return Err(AppError::Remote(format!(
            "The volume {volume} could not be created. {}",
            reply["message"].as_str().unwrap_or("")
        )));
    }
    let elsewhere = info["Options"].as_object().is_some_and(|o| !o.is_empty());
    if info["Driver"] != "local" || elsewhere {
        job.line(&format!(
            "The volume {volume} has its own storage settings. They were copied, but not its data."
        ));
        return Ok(());
    }
    job.line(&format!("Copying the volume {volume}."));
    let v = quote(volume);
    let read = format!(
        "docker run --rm -v {v}:/volume:ro {TAR_IMAGE} tar --numeric-owner -czf - -C /volume ."
    );
    let write = format!(
        "docker run --rm -i -v {v}:/volume {TAR_IMAGE} tar --numeric-owner -xpzf - -C /volume"
    );
    let bytes = pipe(source, &read, target, &write, job).await?;
    job.line(&format!("  {} transferred", human_size(bytes)));
    Ok(())
}

async fn copy_path(
    source: &Target,
    target: &Target,
    path: &str,
    leave_code: bool,
    job: &Job,
) -> AppResult<()> {
    let (folder, name) = path.rsplit_once('/').unwrap_or(("", path));
    let folder = quote(if folder.is_empty() { "/" } else { folder });
    let name = quote(&format!("./{name}"));
    let exclude = if leave_code {
        format!(" --exclude={name}/code")
    } else {
        String::new()
    };
    job.line(&format!("Copying {path}."));
    // tar ends with 1 if a file changed meanwhile, which other programs may do in a shared folder.
    let read = format!("tar --numeric-owner{exclude} -czf - -C {folder} {name} || [ $? -eq 1 ]");
    let write = format!("mkdir -p {folder} && tar --numeric-owner -xpzf - -C {folder}");
    let bytes = pipe(source, &read, target, &write, job).await?;
    job.line(&format!("  {} transferred", human_size(bytes)));
    Ok(())
}

/// Networks belong to one server. The ones with the same names there take their place.
async fn new_networks(
    app: &App,
    s: &Service,
    table: &str,
    to: &str,
    job: &Job,
) -> AppResult<Value> {
    let here = networks::of_server(app, &s.organization_id, s.server_id()).await?;
    let there = networks::of_server(app, &s.organization_id, to).await?;
    let replace = |ids: &Value| -> Value {
        let mut new = Vec::new();
        for id in networks::strings(ids) {
            let Some(old) = here.iter().find(|n| n.id == id) else {
                continue;
            };
            match there
                .iter()
                .find(|n| n.name == old.name && n.overlay == old.overlay)
            {
                Some(network) => new.push(network.id.clone()),
                None => job.line(&format!(
                    "The new server has no network {}, so the service leaves it.",
                    old.name
                )),
            }
        }
        json!(new)
    };
    if table != "compose" {
        return Ok(json!({"networkIds": replace(&s.row["networkIds"])}));
    }
    let mut list = s.row["serviceNetworks"].clone();
    for entry in list.as_array_mut().into_iter().flatten() {
        entry["networkIds"] = replace(&entry["networkIds"]);
    }
    Ok(json!({"serviceNetworks": list}))
}

/// Shell lines that take the service, but not its data, off the old server.
fn clean_script(table: &str, s: &Service, builds_here: bool) -> AppResult<String> {
    if table == "compose" {
        return compose::remove_script(s, false);
    }
    let name = s.app_name()?;
    let mut script = format!("set -e\n{}", swarm::remove_script(name));
    if table == "application" {
        script += &format!(
            "rm -f {}\n",
            quote(&format!("/etc/dokploy/traefik/dynamic/{name}.yml"))
        );
        if !builds_here {
            script += &format!(
                "images=$(docker images -q {} | sort -u); [ -z \"$images\" ] || docker rmi -f $images >/dev/null\n",
                quote(name)
            );
        }
    }
    Ok(script)
}

async fn deploy(app: &App, actor: &Actor, table: &str, id: &str) -> AppResult<()> {
    let title = Some("Moved to another server");
    let url = match table {
        "application" => apps::start_deploy(app, actor, id, title).await?,
        "compose" => compose::start_deploy(app, actor, id, title).await?,
        kind => databases::redeploy(app, actor, kind, id).await?,
    };
    let job = url.trim_start_matches("/jobs/");
    loop {
        tokio::time::sleep(Duration::from_secs(2)).await;
        let status: String = sqlx::query_scalar("select status from opendeploy.job where id = $1")
            .bind(job)
            .fetch_one(&app.pool)
            .await?;
        match status.as_str() {
            "running" => {}
            "done" => return Ok(()),
            _ => return bad(format!("The deployment failed. Its log is at {url}")),
        }
    }
}

struct Move {
    app: App,
    actor: Actor,
    table: &'static str,
    s: Service,
    source: Target,
    target: Target,
    to: String,
    to_name: String,
    keep: bool,
    remove: bool,
    clean: String,
    builds_here: bool,
}

impl Move {
    async fn run(mut self, locks: (swarm::Lock, swarm::Lock), job: Arc<Job>) -> AppResult<()> {
        let id = self.s.id.clone();
        let mut data = Data::find(self.table, &self.s, &self.source).await?;
        data.drop_missing(&self.source, &job).await?;
        let own: Vec<String> = data
            .volumes
            .iter()
            .filter(|v| v.own)
            .map(|v| v.name.clone())
            .collect();
        let existing = data.split_existing(&self.target).await?;
        if !existing.is_empty() {
            let list = existing.join("\n  ");
            if !self.keep {
                return bad(format!(
                    "Nothing was changed, because these already exist on the new server:\n  {list}\nDelete them there, or choose to use them as they are."
                ));
            }
            job.line(&format!("Used as they are on the new server:\n  {list}"));
        }
        let image = format!(
            "docker image inspect {TAR_IMAGE} >/dev/null 2>&1 || docker pull -q {TAR_IMAGE} >/dev/null"
        );
        if !data.volumes.is_empty() {
            self.source.root_job(&image, None, &job).await?;
            self.target.root_job(&image, None, &job).await?;
        }

        job.line("Stopping the service.");
        let before = stop(self.table, &self.s, &self.source, &job).await?;
        if let Err(e) = self.copy(&data, &job).await {
            job.line("The service stays on the old server.");
            self.undo(&data, &job).await;
            drop(locks);
            match before {
                Before::Stopped => {}
                Before::Script(script) => self.source.root_job(&script, None, &job).await?,
                Before::Deployed => deploy(&self.app, &self.actor, self.table, &id).await?,
            }
            return Err(e);
        }
        job.line(&format!("The service now belongs to {}.", self.to_name));
        if let Err(e) = self.source.root_job(&self.clean, None, &job).await {
            job.line(&format!(
                "Something was left on the old server: {}",
                jobs::reason(&e)
            ));
        }
        drop(locks);
        if matches!(before, Before::Stopped) {
            job.line("It was not running before, so it was not started.");
        } else {
            job.line("Deploying it on the new server.");
            if let Err(e) = deploy(&self.app, &self.actor, self.table, &id).await {
                job.line("The data was copied. Correct the problem and deploy the service again. The data on the old server was kept.");
                return Err(e);
            }
        }
        if self.remove {
            self.remove_data(&own, &job).await?;
        } else {
            job.line("The data on the old server was kept.");
        }
        job.line("The service was moved.");
        Ok(())
    }

    async fn copy(&mut self, data: &Data, job: &Job) -> AppResult<()> {
        for v in &data.volumes {
            copy_volume(&self.source, &self.target, &v.name, job).await?;
        }
        let dir = self.s.dir()?;
        // Uploaded code exists only here. Everything else comes from Git again.
        let from_git = self.table == "application" && self.s.text("sourceType") != "drop";
        for path in &data.paths {
            copy_path(
                &self.source,
                &self.target,
                path,
                from_git && *path == dir,
                job,
            )
            .await?;
        }
        let mut columns = new_networks(&self.app, &self.s, self.table, &self.to, job).await?;
        columns["serverId"] = match self.to.as_str() {
            "local" => Value::Null,
            id => id.into(),
        };
        let old = json!({
            "serverId": self.s.row["serverId"], "networkIds": self.s.row["networkIds"],
        });
        if self.table == "application" {
            self.s.row["serverId"] = columns["serverId"].clone();
            let result = async {
                swarm::update(&self.app, self.table, &self.s.id, &columns).await?;
                let tx = self.app.pool.begin().await?;
                domains::publish(&self.app, &self.actor, &self.s, tx).await
            }
            .await;
            if result.is_err() {
                self.s.row["serverId"] = old["serverId"].clone();
                swarm::update(&self.app, self.table, &self.s.id, &old).await?;
            }
            return result;
        }
        swarm::update(&self.app, self.table, &self.s.id, &columns).await
    }

    /// Everything in `data` did not exist on the new server before.
    async fn undo(&self, data: &Data, job: &Job) {
        let mut script = String::new();
        for v in &data.volumes {
            // The container that was writing to it needs a moment to end.
            script += &format!(
                "for i in 1 2 3 4 5 6 7 8 9 10; do ! docker volume inspect {0} >/dev/null 2>&1 || docker volume rm {0} >/dev/null 2>&1 && break; sleep 1; done\n",
                quote(&v.name)
            );
        }
        for path in &data.paths {
            script += &format!("rm -rf {}\n", quote(path));
        }
        if self.target.root_job(&script, None, job).await.is_err() {
            job.line("Some copied data may be left on the new server.");
        }
    }

    async fn remove_data(&self, volumes: &[String], job: &Job) -> AppResult<()> {
        job.line("Deleting the data on the old server.");
        let mut script = String::from("set -e\n");
        for v in volumes {
            let v = quote(v);
            script += &format!(
                "if docker volume inspect {v} >/dev/null 2>&1; then docker volume rm {v}; fi\n"
            );
        }
        if !self.builds_here {
            script += &format!("rm -rf {}\n", quote(&self.s.dir()?));
        }
        self.source.root_job(&script, None, job).await
    }
}

async fn start(app: App, actor: Actor, kind: &str, id: &str, i: MoveInput) -> AppResult<Redirect> {
    let table = table(kind)?;
    let s = swarm::load(&app, &actor, table, id).await?;
    let from = s.server_id().to_string();
    if i.server == from {
        return bad("The service is already on this server.");
    }
    let servers = servers::for_services(&app, &actor).await?;
    let Some((to, to_name)) = servers.into_iter().find(|(id, _)| *id == i.server) else {
        return bad("Choose one of this organization's servers.");
    };
    if table == "application" && !previews::of_application(&app.pool, &s.id).await?.is_empty() {
        return bad("Delete the previews of this application first.");
    }
    let (_, source) = servers::open(&app, &actor, &from).await?;
    let (_, target) = servers::open(&app, &actor, &to).await?;
    let docker = "docker info --format '{{.ID}} {{.Swarm.LocalNodeState}}'";
    let here = source.root(docker).await?.ok()?;
    let there = target.root(docker).await?.ok()?;
    if here.split(' ').next() == there.split(' ').next() {
        return bad("Both servers use the same Docker, so there is nothing to move.");
    }
    if there.split_whitespace().nth(1) != Some("active") {
        return bad("The new server is not ready. Use Prepare server on its Overview tab first.");
    }
    let builds_here = table == "application" && s.text("buildServerId") == from;
    let locks = (
        swarm::lock(&app, &s.id)?,
        swarm::lock(&app, &format!("routes:{}", s.id))?,
    );
    let title = format!("Move {} to {to_name}", s.name());
    let work = Move {
        clean: clean_script(table, &s, builds_here)?,
        app: app.clone(),
        actor: actor.clone(),
        table,
        s,
        source,
        target,
        to,
        to_name,
        keep: i.keep.is_some(),
        remove: i.remove.is_some(),
        builds_here,
    };
    let url = jobs::spawn(&app, &actor, title, |job| work.run(locks, job)).await?;
    Ok(Redirect::to(&url))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_what_belongs_to_a_service() {
        let hash = "a".repeat(64);
        let text = format!(
            "used shared\nused web_data\nused {hash}\nown web_data\npath /etc/dokploy/compose/web/files/x\npath /srv/a/b\npath /srv/a/\npath /srv/ab\npath /\n"
        );
        let d = Data::parse(&text, "/etc/dokploy/compose/web");
        let volumes: Vec<_> = d.volumes.iter().map(|v| (v.name.as_str(), v.own)).collect();
        assert_eq!(volumes, [("shared", false), ("web_data", true)]);
        assert_eq!(d.paths, ["/etc/dokploy/compose/web", "/srv/a", "/srv/ab"]);
    }
}
