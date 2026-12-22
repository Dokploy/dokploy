//! Renaming, moving and copying services, environments and projects.

use axum::Form;
use axum::extract::{Path, State};
use axum::response::Redirect;
use maud::{Html, html};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::{AssertSqlSafe, Row};

use crate::access::{Actor, Created};
use crate::error::{AppError, AppResult, bad};
use crate::orgs::clean_name;
use crate::projects::service_url;
use crate::runs::SERVICES;
use crate::swarm::{self, Service, decrypt};
use crate::util::{app_name, now_iso, random};
use crate::{App, crypto, databases, transfer};

type Tx = sqlx::Transaction<'static, sqlx::Postgres>;

/// The table of a service, from the first part of its address and the kind of a database.
pub fn table(kind: &str) -> AppResult<&'static str> {
    Ok(match kind {
        "application" => "application",
        "compose" => "compose",
        "postgres" => "postgres",
        "mysql" => "mysql",
        "mariadb" => "mariadb",
        "mongo" => "mongo",
        "redis" => "redis",
        "libsql" => "libsql",
        _ => return Err(AppError::NotFound),
    })
}

pub async fn section(app: &App, actor: &Actor, s: &Service, base: &str) -> AppResult<Html> {
    let environments = databases::environments(app, actor).await?;
    let places = |label: &str| {
        html! {
            label { (label) select name="environment" {
                @for (id, name) in &environments { option value=(id) selected[*id == s.environment.id] { (name) } }
            } }
        }
    };
    let transfer = transfer::section(app, actor, s, base).await?;
    Ok(html! {
        h2 { "Name and place" }
        form method="post" action=(format!("{base}/rename")) {
            label { "Name" input name="name" required maxlength="100" value=(s.name()); }
            label { "Description" input name="description" maxlength="500" value=(s.text("description")); }
            (places("Project"))
            button { "Save" }
        }
        @if actor.may("create_services") {
            details {
                summary { "Copy" }
                p.muted { "The copy has the same settings and variables, but none of the stored data. Domains, published ports and backup timetables stay with the original. The copy starts when you deploy it." }
                form method="post" action=(format!("{base}/copy")) {
                    label { "Name of the copy" input name="name" required maxlength="100" value=(format!("{} (copy)", s.name())); }
                    (places("Project of the copy"))
                    button { "Copy" }
                }
            }
        }
        (transfer)
    })
}

#[derive(Deserialize)]
pub struct PlaceInput {
    name: String,
    #[serde(default)]
    description: String,
    environment: String,
}

async fn check_environment(app: &App, actor: &Actor, id: &str) -> AppResult<()> {
    let known = databases::environments(app, actor).await?;
    if !known.iter().any(|(e, _)| e == id) {
        return bad("Choose one of this organization's projects.");
    }
    Ok(())
}

async fn rename(
    app: App,
    actor: Actor,
    kind: &str,
    id: String,
    i: PlaceInput,
) -> AppResult<Redirect> {
    let table = table(kind)?;
    let s = swarm::load(&app, &actor, table, &id).await?;
    if i.environment != s.environment.id {
        check_environment(&app, &actor, &i.environment).await?;
    }
    let row = json!({
        "name": clean_name(&i.name)?, "description": i.description.trim(), "environmentId": i.environment,
    });
    swarm::update(&app, table, &id, &row).await?;
    Ok(Redirect::to(&service_url(kind, id)))
}

async fn copy(
    app: App,
    actor: Actor,
    kind: &str,
    id: String,
    i: PlaceInput,
) -> AppResult<Redirect> {
    let table = table(kind)?;
    let service = swarm::load(&app, &actor, table, &id).await?;
    check_environment(&app, &actor, &i.environment).await?;
    let copy = Copied::new(table, service, clean_name(&i.name)?, &i.environment);
    let names = vec![copy.names()];
    let mut tx = app.pool.begin().await?;
    copy.insert(&mut tx, &names).await?;
    tx.commit().await?;
    actor.created(&app, Created::Service, &copy.id).await?;
    Ok(Redirect::to(&service_url(kind, copy.id)))
}

pub async fn rename_application(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(i): Form<PlaceInput>,
) -> AppResult<Redirect> {
    rename(app, actor, "application", id, i).await
}

pub async fn rename_compose(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(i): Form<PlaceInput>,
) -> AppResult<Redirect> {
    rename(app, actor, "compose", id, i).await
}

pub async fn rename_database(
    State(app): State<App>,
    actor: Actor,
    Path((kind, id)): Path<(String, String)>,
    Form(i): Form<PlaceInput>,
) -> AppResult<Redirect> {
    rename(app, actor, &kind, id, i).await
}

pub async fn copy_application(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(i): Form<PlaceInput>,
) -> AppResult<Redirect> {
    copy(app, actor, "application", id, i).await
}

pub async fn copy_compose(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(i): Form<PlaceInput>,
) -> AppResult<Redirect> {
    copy(app, actor, "compose", id, i).await
}

pub async fn copy_database(
    State(app): State<App>,
    actor: Actor,
    Path((kind, id)): Path<(String, String)>,
    Form(i): Form<PlaceInput>,
) -> AppResult<Redirect> {
    copy(app, actor, &kind, id, i).await
}

struct Copied {
    table: &'static str,
    source: Service,
    id: String,
    name: String,
    app_name: String,
    environment: String,
}

/// Services reach each other by their app names. Where both ends are copied, the copy of one must
/// talk to the copy of the other and not to the original.
fn rewrite(text: &str, names: &[(String, String)]) -> String {
    let mut text = text.to_string();
    for (old, new) in names.iter().filter(|(old, _)| !old.is_empty()) {
        text = text.replace(old, new);
    }
    text
}

fn rewrite_secret(value: &Value, names: &[(String, String)]) -> AppResult<Value> {
    let text = decrypt(value.as_str())?;
    if text.is_empty() {
        return Ok(value.clone());
    }
    Ok(crypto::encrypt(&rewrite(&text, names)).into())
}

impl Copied {
    fn new(table: &'static str, source: Service, name: &str, environment: &str) -> Self {
        Self {
            table,
            id: random(21),
            name: name.into(),
            app_name: app_name(name),
            environment: environment.into(),
            source,
        }
    }

    fn names(&self) -> (String, String) {
        (self.source.text("appName").into(), self.app_name.clone())
    }

    async fn insert(&self, tx: &mut Tx, names: &[(String, String)]) -> AppResult<()> {
        let row = self.row(names)?;
        insert(tx, self.table, &row).await?;
        for mount in &self.source.mounts {
            let mount = self.mount(mount, names)?;
            insert(tx, "mount", &mount).await?;
        }
        let related: &[(&str, &str)] = match self.table {
            "application" => &[
                ("redirect", "redirectId"),
                ("security", "securityId"),
                ("patch", "patchId"),
            ],
            "compose" => &[("patch", "patchId")],
            _ => &[],
        };
        let owner = format!("{}Id", self.table);
        for (table, key) in related {
            let rows: Vec<Value> = sqlx::query_scalar(AssertSqlSafe(format!(
                r#"select to_jsonb(t) from "{table}" t where "{owner}" = $1"#
            )))
            .bind(&self.source.id)
            .fetch_all(&mut **tx)
            .await?;
            for mut row in rows {
                row[*key] = random(21).into();
                row[&owner] = self.id.as_str().into();
                insert(tx, table, &row).await?;
            }
        }
        Ok(())
    }

    fn row(&self, names: &[(String, String)]) -> AppResult<Value> {
        let mut row = self.source.row.clone();
        row[format!("{}Id", self.table)] = self.id.as_str().into();
        row["name"] = self.name.as_str().into();
        row["appName"] = self.app_name.as_str().into();
        row["environmentId"] = self.environment.as_str().into();
        row["createdAt"] = now_iso().into();
        let columns = row.as_object_mut().expect("a table row is an object");
        for (column, value) in columns.iter_mut() {
            match column.as_str() {
                "applicationStatus" | "composeStatus" => *value = "idle".into(),
                "refreshToken" => *value = random(21).into(),
                "externalPort" | "externalGRPCPort" | "externalAdminPort" => *value = Value::Null,
                "isPreviewDeploymentsActive" => *value = false.into(),
                "env" | "buildArgs" | "buildSecrets" => *value = rewrite_secret(value, names)?,
                "composeFile" => *value = rewrite(value.as_str().unwrap_or(""), names).into(),
                _ => {}
            }
        }
        Ok(row)
    }

    /// Two databases that write to the same folder destroy it, so volumes get names of their own.
    fn mount(&self, mount: &Value, names: &[(String, String)]) -> AppResult<Value> {
        let mut mount = mount.clone();
        mount["mountId"] = random(21).into();
        mount[format!("{}Id", self.table)] = self.id.as_str().into();
        match mount["type"].as_str() {
            Some("volume") => {
                let old = mount["volumeName"].as_str().unwrap_or("").to_string();
                let (from, to) = self.names();
                mount["volumeName"] = if !from.is_empty() && old.contains(&from) {
                    old.replace(&from, &to)
                } else {
                    format!("{to}-{old}")
                }
                .into();
            }
            Some("bind") if !matches!(self.table, "application" | "compose") => {
                return bad(format!(
                    "The database {} keeps its data in a folder of the server, which a copy cannot share. Create a new database instead.",
                    self.source.name()
                ));
            }
            _ => {
                if let Some(content) = mount["content"].as_str() {
                    mount["content"] = rewrite(content, names).into();
                }
            }
        }
        Ok(mount)
    }
}

async fn insert(tx: &mut Tx, table: &str, row: &Value) -> AppResult<()> {
    sqlx::query(AssertSqlSafe(format!(
        r#"insert into "{table}" select * from jsonb_populate_record(null::"{table}", $1)"#
    )))
    .bind(row)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

/// The services of an environment that this person can see, planned as copies.
async fn plan(app: &App, actor: &Actor, from: &str, to: &str) -> AppResult<Vec<Copied>> {
    let services = sqlx::query(AssertSqlSafe(format!(
        r#"with svc as ({SERVICES}) select kind, id, name from svc
           where "environmentId" = $1 and ($2::text[] is null or id = any($2)) order by name"#
    )))
    .bind(from)
    .bind(actor.services())
    .fetch_all(&app.pool)
    .await?;
    if !services.is_empty() && !actor.may("create_services") {
        return Err(AppError::Forbidden(
            "You may not create services, so you cannot copy them either.",
        ));
    }
    let mut copies = Vec::new();
    for r in services {
        let (kind, id, name): (String, String, String) = (r.get(0), r.get(1), r.get(2));
        let Ok(table) = table(&kind) else {
            return bad(format!(
                "{name} is a {kind} database, which this version cannot copy yet."
            ));
        };
        let service = swarm::load(app, actor, table, &id).await?;
        copies.push(Copied::new(table, service, &name, to));
    }
    Ok(copies)
}

async fn finish(
    app: &App,
    actor: &Actor,
    copies: &[Copied],
    environments: &[String],
) -> AppResult<()> {
    for id in environments {
        actor.created(app, Created::Environment, id).await?;
    }
    for copy in copies {
        actor.created(app, Created::Service, &copy.id).await?;
    }
    Ok(())
}

async fn insert_environment(
    tx: &mut Tx,
    old: &Value,
    id: &str,
    name: &str,
    project: &str,
    names: &[(String, String)],
) -> AppResult<()> {
    let mut row = old.clone();
    row["environmentId"] = id.into();
    row["name"] = name.into();
    row["projectId"] = project.into();
    row["createdAt"] = now_iso().into();
    row["env"] = rewrite_secret(&old["env"], names)?;
    insert(tx, "environment", &row).await
}

pub fn environment_forms(actor: &Actor, project: &str, id: &str, name: &str, first: bool) -> Html {
    html! {
        details {
            summary { @if first { "Copy " } @else { "Rename or copy " } (name) }
            @if !first {
                form method="post" action=(format!("/projects/{project}/environments/rename")) {
                    input type="hidden" name="id" value=(id);
                    label { "Name" input name="name" required maxlength="100" value=(name); }
                    button { "Rename" }
                }
            }
            @if actor.may("create_environments") {
                form method="post" action=(format!("/projects/{project}/environments/copy")) {
                    input type="hidden" name="id" value=(id);
                    label { "Name of the copy" input name="name" required maxlength="100" value=(format!("{name} copy")); }
                    button { "Copy with its services" }
                }
            }
        }
    }
}

pub fn project_forms(actor: &Actor, id: &str, name: &str, description: &str) -> Html {
    html! {
        h2 { "Project" }
        form method="post" action=(format!("/projects/{id}/rename")) {
            label { "Name" input name="name" required maxlength="100" value=(name); }
            label { "Description" input name="description" maxlength="500" value=(description); }
            button { "Save" }
        }
        @if actor.may("create_projects") {
            details {
                summary { "Copy the project" }
                form method="post" action=(format!("/projects/{id}/copy")) {
                    label { "Name of the copy" input name="name" required maxlength="100" value=(format!("{name} (copy)")); }
                    button { "Copy with all services" }
                }
            }
        }
        p.muted { "Copies have the same settings and variables, but none of the stored data. Where services of the original refer to each other, the copies refer to each other too. Domains, published ports and backup timetables stay with the original. Nothing starts until you deploy it." }
    }
}

#[derive(Deserialize)]
pub struct ProjectInput {
    name: String,
    #[serde(default)]
    description: String,
}

pub async fn rename_project(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(i): Form<ProjectInput>,
) -> AppResult<Redirect> {
    let changed = sqlx::query(
        r#"update project set name = $1, description = $2 where "projectId" = $3 and "organizationId" = $4"#,
    )
    .bind(clean_name(&i.name)?)
    .bind(i.description.trim())
    .bind(&id)
    .bind(&actor.org_id)
    .execute(&app.pool)
    .await?;
    if changed.rows_affected() == 0 {
        return Err(AppError::NotFound);
    }
    Ok(Redirect::to(&format!("/projects/{id}")))
}

#[derive(Deserialize)]
pub struct EnvironmentInput {
    id: String,
    name: String,
}

/// The environments of a project that this person can see, the first one first.
async fn environments(app: &App, actor: &Actor, project: &str) -> AppResult<Vec<Value>> {
    Ok(sqlx::query_scalar(
        r#"select to_jsonb(e) from environment e join project p on p."projectId" = e."projectId"
           where p."projectId" = $1 and p."organizationId" = $2 and ($3::text[] is null or e."environmentId" = any($3))
           order by e."isDefault" desc, e."createdAt""#,
    )
    .bind(project)
    .bind(&actor.org_id)
    .bind(actor.environments())
    .fetch_all(&app.pool)
    .await?)
}

pub async fn rename_environment(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(i): Form<EnvironmentInput>,
) -> AppResult<Redirect> {
    let known = environments(&app, &actor, &id).await?;
    let environment = known
        .iter()
        .find(|e| e["environmentId"] == i.id.as_str())
        .ok_or(AppError::NotFound)?;
    if environment["isDefault"] == true {
        return bad("The first environment of a project keeps its name.");
    }
    sqlx::query(r#"update environment set name = $1 where "environmentId" = $2"#)
        .bind(clean_name(&i.name)?)
        .bind(&i.id)
        .execute(&app.pool)
        .await?;
    Ok(Redirect::to(&format!("/projects/{id}")))
}

pub async fn copy_environment(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(i): Form<EnvironmentInput>,
) -> AppResult<Redirect> {
    let known = environments(&app, &actor, &id).await?;
    let mut old = known
        .into_iter()
        .find(|e| e["environmentId"] == i.id.as_str())
        .ok_or(AppError::NotFound)?;
    old["isDefault"] = false.into();
    let new = random(21);
    let copies = plan(&app, &actor, &i.id, &new).await?;
    let names: Vec<_> = copies.iter().map(Copied::names).collect();
    let mut tx = app.pool.begin().await?;
    insert_environment(&mut tx, &old, &new, clean_name(&i.name)?, &id, &names).await?;
    for copy in &copies {
        copy.insert(&mut tx, &names).await?;
    }
    tx.commit().await?;
    finish(&app, &actor, &copies, &[new]).await?;
    Ok(Redirect::to(&format!("/projects/{id}")))
}

pub async fn copy_project(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(i): Form<ProjectInput>,
) -> AppResult<Redirect> {
    let mut row: Value = sqlx::query_scalar(
        r#"select to_jsonb(p) from project p where "projectId" = $1 and "organizationId" = $2"#,
    )
    .bind(&id)
    .bind(&actor.org_id)
    .fetch_one(&app.pool)
    .await?;
    let mut old = environments(&app, &actor, &id).await?;
    let Some(first) = old.first_mut() else {
        return bad("You have access to no environment of this project.");
    };
    // A member may not see the first one of the original, but every project needs one.
    first["isDefault"] = true.into();
    let (mut copies, mut new) = (Vec::new(), Vec::new());
    for environment in &old {
        let to = random(21);
        let from = environment["environmentId"].as_str().unwrap_or("");
        copies.extend(plan(&app, &actor, from, &to).await?);
        new.push(to);
    }
    let names: Vec<_> = copies.iter().map(Copied::names).collect();
    let project = random(21);
    row["projectId"] = project.as_str().into();
    row["name"] = clean_name(&i.name)?.into();
    row["createdAt"] = now_iso().into();
    row["env"] = rewrite_secret(&row["env"], &names)?;
    let mut tx = app.pool.begin().await?;
    insert(&mut tx, "project", &row).await?;
    for (environment, to) in old.iter().zip(&new) {
        let name = environment["name"].as_str().unwrap_or("production");
        insert_environment(&mut tx, environment, to, name, &project, &names).await?;
    }
    for copy in &copies {
        copy.insert(&mut tx, &names).await?;
    }
    tx.commit().await?;
    actor.created(&app, Created::Project, &project).await?;
    finish(&app, &actor, &copies, &new).await?;
    Ok(Redirect::to(&format!("/projects/{project}")))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::swarm::tests::service;

    fn copied(table: &'static str) -> Copied {
        let row = json!({"name": "Db", "appName": "db-abc123", "env": "HOST=db-abc123\nCACHE=redis-x1",
            "externalPort": 5432, "applicationStatus": "done", "refreshToken": "old", "databasePassword": "p"});
        Copied::new(table, service(row), "Db", "env2")
    }

    #[test]
    fn copies_are_separate() {
        let c = copied("postgres");
        let names = [c.names(), ("redis-x1".into(), "redis-y2".into())];
        let row = c.row(&names).unwrap();
        let env = decrypt(row["env"].as_str()).unwrap();
        assert_eq!(env, format!("HOST={}\nCACHE=redis-y2", c.app_name));
        assert!(row["externalPort"].is_null() && row["applicationStatus"] == "idle");
        assert!(row["refreshToken"] != "old" && row["databasePassword"] == "p");
        assert!(row["postgresId"] == c.id.as_str() && row["appName"] == c.app_name.as_str());
    }

    #[test]
    fn volumes_are_never_shared() {
        let c = copied("postgres");
        let volume = |name: &str| {
            let mount = json!({"type": "volume", "volumeName": name});
            c.mount(&mount, &[]).unwrap()["volumeName"].clone()
        };
        assert_eq!(volume("db-abc123-data"), format!("{}-data", c.app_name));
        assert_eq!(volume("shared"), format!("{}-shared", c.app_name));
        let bind = json!({"type": "bind", "hostPath": "/data"});
        assert!(c.mount(&bind, &[]).is_err());
        assert!(copied("application").mount(&bind, &[]).is_ok());
    }
}
