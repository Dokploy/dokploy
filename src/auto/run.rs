//! The parts of an automatic deployment that touch the server and the database of OpenDeploy.

use std::time::Duration;

use serde_json::{Value, json};
use sqlx::Row;

use super::{
    Choices, Database, Files, Found, Link, PORT, Recipe, Wants, detect, facts_script, fill,
};
use crate::access::Actor;
use crate::build::Build;
use crate::databases::{self, CreateInput};
use crate::error::{AppResult, bad};
use crate::exec::{Input, Target, as_root};
use crate::jobs::{self, Job};
use crate::swarm::{self, Service};
use crate::util::quote;
use crate::{App, crypto, domains};

/// What was found at the last deployment.
#[derive(Default)]
pub struct Known {
    pub name: String,
    pub port: i32,
    /// Whether to make the databases that the code asks for.
    pub services: bool,
}

pub async fn known(app: &App, id: &str) -> AppResult<Known> {
    let row = sqlx::query(
        "select name, port, services from opendeploy.automatic where application_id = $1",
    )
    .bind(id)
    .fetch_optional(&app.pool)
    .await?;
    Ok(match row {
        Some(r) => Known {
            name: r.get(0),
            port: r.get(1),
            services: r.get(2),
        },
        None => Known {
            name: String::new(),
            port: PORT.into(),
            services: true,
        },
    })
}

pub async fn set_services(app: &App, id: &str, services: bool) -> AppResult<()> {
    sqlx::query(
        "insert into opendeploy.automatic (application_id, services) values ($1, $2)
         on conflict (application_id) do update set services = excluded.services",
    )
    .bind(id)
    .bind(services)
    .execute(&app.pool)
    .await?;
    Ok(())
}

/// The repository, as applications that share a database have it in common.
fn origin(s: &Service) -> String {
    let columns = match s.text("sourceType") {
        "git" => ["customGitUrl", ""],
        "github" => ["owner", "repository"],
        "gitlab" => ["gitlabOwner", "gitlabRepository"],
        "gitea" => ["giteaOwner", "giteaRepository"],
        "bitbucket" => ["bitbucketOwner", "bitbucketRepository"],
        _ => return format!("application:{}", s.id),
    };
    format!(
        "{}:{}/{}",
        s.text("sourceType"),
        s.text(columns[0]),
        s.text(columns[1])
    )
}

/// The address that people open, a domain of one's own before a free one.
pub async fn address(app: &App, s: &Service) -> AppResult<Option<String>> {
    Ok(sqlx::query_scalar(
        r#"select case when https then 'https://' else 'http://' end || host from domain
           where "applicationId" = $1 and enabled order by host ~ '\.(sslip\.io|localhost)$', "createdAt" limit 1"#,
    )
    .bind(&s.id)
    .fetch_optional(&app.pool)
    .await?)
}

struct Work<'a> {
    app: &'a App,
    actor: &'a Actor,
    job: &'a Job,
}

/// The settings of a build that has to wait for the code.
pub struct Later {
    image: String,
    folder: String,
    build_args: String,
    build_secrets: String,
}

impl Later {
    pub fn of(build: &Build) -> Self {
        Self {
            image: build.image.into(),
            folder: build.folder.into(),
            build_args: build.build_args.clone(),
            build_secrets: build.build_secrets.clone(),
        }
    }

    fn build<'a>(&'a self, app: &'a Service) -> Build<'a> {
        Build {
            app,
            image: &self.image,
            source: None,
            folder: &self.folder,
            build_args: self.build_args.clone(),
            build_secrets: self.build_secrets.clone(),
            patches: String::new(),
        }
    }

    /// Looks at the fetched code, sets up what it needs and returns the script that builds it.
    pub async fn prepare(
        &self,
        app: &App,
        actor: &Actor,
        s: &mut Service,
        builder: &Target,
        preview: bool,
        job: &Job,
    ) -> AppResult<String> {
        let code = self.build(s).code_dir()?;
        let folder = self.folder.trim_matches(['/', '.']).to_string();
        let facts = builder
            .run(
                &as_root(&facts_script(&code)),
                Input::None,
                None,
                Duration::from_secs(180),
            )
            .await?
            .ok()?;
        let files = Files::read(&facts);
        let paths = |kind: &str| -> Vec<String> {
            let of_kind = s.mounts.iter().filter(|m| m["type"] == kind);
            of_kind
                .filter_map(|m| m["mountPath"].as_str().map(str::to_string))
                .collect()
        };
        let choices = Choices {
            folder,
            publish: s.text("publishDirectory").into(),
            spa: s.flag("isStaticSpa"),
            volumes: paths("volume"),
            as_root: !paths("bind").is_empty(),
        };
        let recipe = match detect(&files, &choices) {
            Found::Recipe(recipe) => recipe,
            Found::Problem(problem) => return bad(problem),
            Found::Unknown => {
                job.line("No known framework was found, so Nixpacks looks at the code.");
                if !s.resolve(&s.env)?.iter().any(|(k, _)| k == "PORT") {
                    s.env += &format!("\nPORT={PORT}\n");
                }
                return self.build(s).automatic_script(None);
            }
        };
        job.line(&format!("Found: {}.", recipe.name));
        for note in &recipe.notes {
            job.line(&format!("Note: {note}"));
        }
        let work = Work { app, actor, job };
        if !preview {
            work.set_up(s, &files, &recipe).await?;
        }
        self.build(s).automatic_script(Some(&recipe))
    }
}

impl Work<'_> {
    async fn set_up(&self, s: &mut Service, files: &Files, recipe: &Recipe) -> AppResult<()> {
        let (app, job) = (self.app, self.job);
        let before = known(app, &s.id).await?;
        sqlx::query(
            "insert into opendeploy.automatic (application_id, name) values ($1, $2)
             on conflict (application_id) do update set name = excluded.name",
        )
        .bind(&s.id)
        .bind(&recipe.name)
        .execute(&app.pool)
        .await?;

        let set = s.resolve(&s.env)?;
        let wants = Wants::read(files, recipe, &set);
        let mut lines: Vec<(String, String)> = wants.secrets;
        for (name, _) in &lines {
            job.line(&format!("Made a value for {name}."));
        }
        let go = recipe.name == "Go";
        for (kind, parts) in &wants.databases {
            let names: Vec<_> = parts.iter().map(|(n, _)| n.as_str()).collect();
            let names = names.join(", ");
            if !before.services || !self.actor.may("create_services") {
                job.line(&format!(
                    "Note: The code expects {} in {names}, which is not set.",
                    kind.label()
                ));
                continue;
            }
            let link = self.database(s, *kind).await?;
            job.line(&format!("Connected {} through {names}.", kind.label()));
            lines.extend(fill(*kind, parts, &link, go));
        }
        for note in &wants.notes {
            job.line(&format!("Note: {note}"));
        }
        if !wants.open.is_empty() {
            job.line(&format!(
                "Note: These variables are used and not set: {}.",
                wants.open.join(", ")
            ));
        }

        let mut env = s.env.clone();
        if let Some(address) = address(app, s).await? {
            lines.extend(wants.addresses.iter().map(|n| (n.clone(), address.clone())));
            // A free address that the application no longer has was filled in here earlier.
            for (name, value) in &set {
                let free = value.ends_with(".sslip.io") || value.ends_with(".localhost");
                let old = value.starts_with("http") && free && *value != address;
                if old && value.contains(&s.name().to_lowercase().replace([' ', '_', '.'], "-")) {
                    env = env.replace(&format!("{name}={value}"), &format!("{name}={address}"));
                }
            }
        }
        for (name, value) in lines {
            if !env.is_empty() && !env.ends_with('\n') {
                env.push('\n');
            }
            env += &format!("{name}={value}\n");
        }
        if env != s.env {
            swarm::update(
                app,
                "application",
                &s.id,
                &json!({"env": crypto::encrypt(&env)}),
            )
            .await?;
            s.env = env;
        }
        Ok(())
    }

    /// The database that an application of the same repository has already, or a new one.
    async fn database(&self, s: &Service, kind: Database) -> AppResult<Link> {
        let (app, job) = (self.app, self.job);
        let table = kind.slug();
        let found: Option<String> = sqlx::query_scalar(sqlx::AssertSqlSafe(format!(
            r#"select m.database_id from opendeploy.made_for m join "{table}" d on d."{table}Id" = m.database_id
               where m.kind = $1 and m.origin = $2 and d."environmentId" = $3 and d."serverId" is not distinct from $4 limit 1"#
        )))
        .bind(table)
        .bind(origin(s))
        .bind(&s.environment.id)
        .bind(s.row["serverId"].as_str())
        .fetch_optional(&app.pool)
        .await?;
        let id = match found {
            Some(id) => id,
            None => {
                job.line(&format!("Setting up {}.", kind.label()));
                let name = format!("{} {}", s.name(), kind.label());
                let input = CreateInput::simple(
                    table,
                    &name,
                    s.server_id(),
                    &s.environment.id,
                    kind.image(),
                );
                let (id, page) = databases::insert(app, self.actor, input).await?;
                sqlx::query("insert into opendeploy.made_for (database_id, kind, origin) values ($1, $2, $3)")
                    .bind(&id)
                    .bind(table)
                    .bind(origin(s))
                    .execute(&app.pool)
                    .await?;
                jobs::wait(app, page.trim_start_matches("/jobs/"), job).await?;
                id
            }
        };
        let row: Value = sqlx::query_scalar(sqlx::AssertSqlSafe(format!(
            r#"select to_jsonb(d) from "{table}" d where "{table}Id" = $1"#
        )))
        .bind(&id)
        .fetch_one(&app.pool)
        .await?;
        let text = |key: &str| row[key].as_str().unwrap_or("").to_string();
        let link = Link {
            host: text("appName"),
            user: text("databaseUser"),
            password: text(if kind == Database::Redis {
                "password"
            } else {
                "databasePassword"
            }),
            name: match text("databaseName") {
                name if name.is_empty() => "app".into(),
                name => name,
            },
        };
        self.answers(s, kind, &link).await?;
        Ok(link)
    }

    /// Waits until the database takes connections, because many applications give up otherwise.
    async fn answers(&self, s: &Service, kind: Database, link: &Link) -> AppResult<()> {
        let check = match kind {
            Database::Postgres => format!("pg_isready -q -h 127.0.0.1 -U {}", link.user),
            Database::Mysql => "healthcheck.sh --connect --innodb_initialized".into(),
            Database::Mongo => "mongosh --quiet --host 127.0.0.1 --eval 'db.version()'".into(),
            Database::Redis => "redis-cli ping".into(),
        };
        let script = format!(
            "id=$(docker ps -q --filter label=com.docker.swarm.service.name={} | head -n 1)\n[ -n \"$id\" ] && timeout 10 docker exec \"$id\" {check} >/dev/null 2>&1",
            quote(&link.host)
        );
        let (_, target) = crate::servers::open(self.app, self.actor, s.server_id()).await?;
        for _ in 0..60 {
            if target.root(&script).await?.code == 0 {
                return Ok(());
            }
            self.job.pause(Duration::from_secs(2)).await?;
        }
        bad(format!(
            "{} did not start within two minutes. Look at its log under Databases.",
            kind.label()
        ))
    }
}

/// The ports on which a process and its children accept connections from outside, read from
/// `/proc/<pid>/net/tcp` and `tcp6`. The second list holds those that only it can reach itself.
fn listening(table: &str) -> (Vec<u16>, Vec<u16>) {
    let (mut open, mut own) = (Vec::new(), Vec::new());
    for line in table.lines() {
        let mut parts = line.split_whitespace().skip(1);
        let (Some(local), Some(_), Some("0A")) = (parts.next(), parts.next(), parts.next()) else {
            continue;
        };
        let Some((address, port)) = local.split_once(':') else {
            continue;
        };
        let Ok(port) = u16::from_str_radix(port, 16) else {
            continue;
        };
        let inside = address.len() == 8 && address.ends_with("7F")
            || address == "00000000000000000000000001000000"
            || address.starts_with("0000000000000000FFFF0000") && address.ends_with("7F");
        // The name server of Docker, on 127.0.0.11.
        if address == "0B00007F" {
            continue;
        }
        let list = if inside { &mut own } else { &mut open };
        if !list.contains(&port) {
            list.push(port);
        }
    }
    (open, own)
}

/// Sends the domains to the port on which the application really listens. Many choose one by
/// themselves, whatever their Dockerfile or `PORT` says.
pub async fn follow_port(
    app: &App,
    actor: &Actor,
    s: &Service,
    target: &Target,
    job: &Job,
) -> AppResult<()> {
    let script = format!(
        "id=$(docker ps -q --filter label=com.docker.swarm.service.name={} | head -n 1); [ -n \"$id\" ] || exit 0
pid=$(docker inspect -f '{{{{.State.Pid}}}}' \"$id\"); echo running; cat /proc/$pid/net/tcp /proc/$pid/net/tcp6 2>/dev/null; true",
        quote(s.app_name()?)
    );
    let before = known(app, &s.id).await?.port;
    let mut last = Default::default();
    for turn in 0..15 {
        let out = target.root(&script).await?.stdout;
        if out.is_empty() && turn > 2 {
            return Ok(());
        }
        last = listening(&out);
        let settled = u16::try_from(before).is_ok_and(|p| last.0.contains(&p));
        if settled || !last.0.is_empty() && turn > 2 {
            break;
        }
        job.pause(Duration::from_secs(2)).await?;
    }
    let (open, own) = last;
    if open.is_empty() {
        job.line(&match own.first() {
            Some(port) => format!("Note: The application listens only on 127.0.0.1:{port}, so no domain can reach it. Make it listen on 0.0.0.0."),
            None => "Note: The application does not listen on any port. That is fine for a worker or a bot; a website needs one.".into(),
        });
        return Ok(());
    }
    let port = match u16::try_from(before) {
        Ok(port) if open.contains(&port) => return Ok(()),
        _ if open.contains(&PORT) => PORT,
        _ => open[0],
    };
    sqlx::query(
        "insert into opendeploy.automatic (application_id, port) values ($1, $2)
         on conflict (application_id) do update set port = excluded.port",
    )
    .bind(&s.id)
    .bind(i32::from(port))
    .execute(&app.pool)
    .await?;
    let mut tx = app.pool.begin().await?;
    let changed =
        sqlx::query(r#"update domain set port = $1 where "applicationId" = $2 and port = $3"#)
            .bind(i32::from(port))
            .bind(&s.id)
            .bind(before)
            .execute(&mut *tx)
            .await?
            .rows_affected();
    job.line(&format!("The application listens on port {port}."));
    if changed > 0 {
        domains::publish(app, actor, s, tx).await?;
        job.line("Its domains lead there now.");
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_ports_of_a_container() {
        let table = "running
  sl  local_address rem_address   st tx_queue
   0: 0B00007F:9C41 00000000:0000 0A 0
   1: 00000000:1194 00000000:0000 0A 0
   2: 0100007F:1F90 00000000:0000 0A 0
   3: 0A000005:1194 0A000002:A000 01 0
   0: 00000000000000000000000000000000:0BB8 00000000000000000000000000000000:0000 0A 0
   1: 00000000000000000000000001000000:22B8 00000000000000000000000000000000:0000 0A 0
";
        assert_eq!(listening(table), (vec![4500, 3000], vec![8080, 8888]));
    }
}
