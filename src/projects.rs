use axum::Form;
use axum::extract::{Path, Query, State};
use axum::response::Redirect;
use maud::{Html, html};
use serde::Deserialize;
use sqlx::{AssertSqlSafe, Row};

use crate::access::{Actor, Created};
use crate::error::{AppError, AppResult, bad};
use crate::orgs::clean_name;
use crate::overview::STATUSES;
use crate::runs::SERVICES;
use crate::util::{now_iso, random};
use crate::{App, bulk, copies, crypto, envs, swarm, tags, ui};

#[derive(Deserialize)]
pub struct Filter {
    #[serde(default)]
    tag: String,
}

pub async fn list(
    State(app): State<App>,
    actor: Actor,
    Query(filter): Query<Filter>,
) -> AppResult<Html> {
    let tags = tags::all(&app, &actor.org_id).await?;
    let rows = sqlx::query(AssertSqlSafe(format!(
        r#"with svc as ({SERVICES}) select p."projectId", p.name, coalesce(p.description, ''),
             (select string_agg(e.name, ', ' order by e."createdAt") from environment e where e."projectId" = p."projectId"),
             array(select t."tagId" from project_tag t where t."projectId" = p."projectId"),
             (select count(*) from svc join environment e on e."environmentId" = svc."environmentId"
              where e."projectId" = p."projectId" and ($4::text[] is null or svc.id = any($4)))
           from project p where p."organizationId" = $1 and ($2::text[] is null or p."projectId" = any($2))
             and ($3 = '' or exists (select 1 from project_tag t where t."projectId" = p."projectId" and t."tagId" = $3)) order by p."createdAt" desc"#
    )))
    .bind(&actor.org_id)
    .bind(actor.projects())
    .bind(&filter.tag)
    .bind(actor.services())
    .fetch_all(&app.pool)
    .await?;
    Ok(ui::page(
        &actor,
        "Projects",
        html! {
            @if !tags.is_empty() {
                nav.tabs {
                    a href="/projects" aria-current=[filter.tag.is_empty().then_some("page")] { "All" }
                    @for t in &tags { a href=(format!("/projects?tag={}", t.id)) aria-current=[(t.id == filter.tag).then_some("page")] { (t.label()) } }
                }
            }
            @if rows.is_empty() { p.muted { "No projects yet." } } @else {
                div.grid {
                    @for r in &rows {
                        @let (id, name): (String, String) = (r.get(0), r.get(1));
                        @let services: i64 = r.get(5);
                        div.tile {
                            div.tile-head { a href=(format!("/projects/{id}")) { (name) } (ui::icon("folder")) }
                            p.muted { (r.get::<String, _>(2)) }
                            @let own: Vec<String> = r.get(4);
                            @if !own.is_empty() { p { @for t in tags.iter().filter(|t| own.contains(&t.id)) { (t.label()) } } }
                            div.tile-foot {
                                span.muted { (services) @if services == 1 { " service in " } @else { " services in " } (r.get::<Option<String>, _>(3).unwrap_or_default()) }
                                @if actor.may("delete_projects") { (ui::action(&format!("/projects/{id}/delete"), "Delete", Some(&format!("Delete the project {name}?")), &[])) }
                            }
                        }
                    }
                }
            }
            @if actor.is_admin() { p { a href="/tags" { "Manage tags" } } }
            @if actor.may("create_projects") {
                h2 { "New project" }
                form method="post" action="/projects" {
                    label { "Name" input name="name" required maxlength="100"; }
                    label { "Description" input name="description" maxlength="500"; }
                    button { "Create project" }
                }
            }
        },
    ))
}

#[derive(Deserialize)]
pub struct ProjectInput {
    name: String,
    description: String,
}

pub async fn create(
    State(app): State<App>,
    actor: Actor,
    Form(input): Form<ProjectInput>,
) -> AppResult<Redirect> {
    let (id, _) = insert(&app, &actor, &input.name, &input.description).await?;
    Ok(Redirect::to(&format!("/projects/{id}")))
}

/// Creates a project with its first environment and returns the IDs of both.
pub async fn insert(
    app: &App,
    actor: &Actor,
    name: &str,
    description: &str,
) -> AppResult<(String, String)> {
    let (id, environment, now) = (random(21), random(21), now_iso());
    let mut tx = app.pool.begin().await?;
    sqlx::query(
        r#"insert into project ("projectId", name, description, "createdAt", "organizationId")
           values ($1, $2, $3, $4, $5)"#,
    )
    .bind(&id)
    .bind(clean_name(name)?)
    .bind(description.trim())
    .bind(&now)
    .bind(&actor.org_id)
    .execute(&mut *tx)
    .await?;
    sqlx::query(
        r#"insert into environment ("environmentId", name, "createdAt", "projectId", "isDefault")
           values ($1, 'production', $2, $3, true)"#,
    )
    .bind(&environment)
    .bind(&now)
    .bind(&id)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    actor.created(app, Created::Project, &id).await?;
    actor
        .created(app, Created::Environment, &environment)
        .await?;
    Ok((id, environment))
}

pub async fn delete(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
) -> AppResult<Redirect> {
    let in_use: Option<bool> = sqlx::query_scalar(
        r#"select bool_or(
               exists(select 1 from application x where x."environmentId" = e."environmentId")
               or exists(select 1 from compose x where x."environmentId" = e."environmentId")
               or exists(select 1 from postgres x where x."environmentId" = e."environmentId")
               or exists(select 1 from mysql x where x."environmentId" = e."environmentId")
               or exists(select 1 from mariadb x where x."environmentId" = e."environmentId")
               or exists(select 1 from mongo x where x."environmentId" = e."environmentId")
               or exists(select 1 from redis x where x."environmentId" = e."environmentId")
               or exists(select 1 from libsql x where x."environmentId" = e."environmentId"))
           from project p left join environment e on e."projectId" = p."projectId"
           where p."projectId" = $1 and p."organizationId" = $2 group by p."projectId""#,
    )
    .bind(&id)
    .bind(&actor.org_id)
    .fetch_one(&app.pool)
    .await?;
    if in_use.unwrap_or(false) {
        return bad("This project still has applications or databases. Delete them first.");
    }
    sqlx::query(r#"delete from project where "projectId" = $1"#)
        .bind(&id)
        .execute(&app.pool)
        .await?;
    Ok(Redirect::to("/projects"))
}

pub async fn show(State(app): State<App>, actor: Actor, Path(id): Path<String>) -> AppResult<Html> {
    let project = sqlx::query(
        r#"select name, env, coalesce(description, '') from project where "projectId" = $1 and "organizationId" = $2"#,
    )
    .bind(&id)
    .bind(&actor.org_id)
    .fetch_one(&app.pool)
    .await?;
    let environments = sqlx::query(
        r#"select "environmentId", name, env, "isDefault" from environment
           where "projectId" = $1 and ($2::text[] is null or "environmentId" = any($2)) order by "createdAt""#,
    )
    .bind(&id)
    .bind(actor.environments())
    .fetch_all(&app.pool)
    .await?;
    let services = sqlx::query(AssertSqlSafe(format!(
        r#"with svc as ({SERVICES}), statuses as ({STATUSES})
           select svc.kind, svc.id, svc.name, svc."environmentId", coalesce(t.status, ''),
             svc.id in (select "applicationId" from application where icon <> '' union all select "composeId" from compose where icon <> '')
           from svc
           left join statuses t on t.id = svc.id
           join environment e on e."environmentId" = svc."environmentId"
           where e."projectId" = $1 and ($2::text[] is null or svc.id = any($2)) order by svc.name"#
    )))
    .bind(&id)
    .bind(actor.services())
    .fetch_all(&app.pool)
    .await?;
    let of_environment = |id: &str| -> Vec<bulk::Row> {
        let own = services.iter().filter(|s| s.get::<&str, _>(3) == id);
        own.map(|s| bulk::Row {
            kind: s.get(0),
            id: s.get(1),
            name: s.get(2),
            status: s.get(4),
            icon: s.get(5),
        })
        .collect()
    };
    let tags = tags::all(&app, &actor.org_id).await?;
    let own_tags = tags::of_project(&app, &id).await?;
    let mut scopes = vec![(
        String::new(),
        "Shared by the whole project".to_string(),
        swarm::decrypt(project.get(1))?,
    )];
    for e in &environments {
        let name: String = e.get(1);
        scopes.push((
            e.get(0),
            format!("Shared in {name}"),
            swarm::decrypt(e.get(2))?,
        ));
    }
    Ok(ui::page(
        &actor,
        project.get(0),
        html! {
            @for e in &environments {
                @let (eid, name): (String, String) = (e.get(0), e.get(1));
                h2 { (name) }
                @let rows = of_environment(&eid);
                @if actor.may("create_services") {
                    div.actions {
                        @for (url, label) in [("applications", "New application"), ("compose", "New Compose service"), ("databases", "New database")] {
                            a.button.quiet href=(format!("/{url}?environment={eid}#new")) { (ui::icon("plus")) (label) }
                        }
                    }
                }
                @if !rows.is_empty() { (bulk::list(&actor, &id, &rows)) } @else {
                    p.muted { "Nothing here yet." }
                    @if !e.get::<bool, _>(3) && actor.may("delete_environments") {
                        (ui::action(&format!("/projects/{id}/environments/delete"), "Delete environment", Some(&format!("Delete the environment {name}?")), &[("id", &eid)]))
                    }
                }
            }
            @for e in &environments { @if !e.get::<bool, _>(3) || actor.may("create_environments") { (copies::environment_forms(&actor, &id, e.get(0), e.get(1), e.get(3))) } }
            @if actor.may("create_environments") {
                details {
                    summary { "New environment" }
                    form method="post" action=(format!("/projects/{id}/environments")) {
                        label { "Name" input name="name" required maxlength="100" placeholder="staging"; }
                        button { "Create environment" }
                    }
                }
            }
            @if !tags.is_empty() {
                h2 { "Tags" }
                form method="post" action=(format!("/projects/{id}/tags")) {
                    @for t in &tags { label.check { input type="checkbox" name="tag" value=(t.id) checked[own_tags.contains(&t.id)]; (t.label()) } }
                    button { "Save tags" }
                }
            }
            h2 { "Variables" }
            p.muted { "Services use these as ${{project.NAME}} and ${{environment.NAME}}. Changes take effect when a service is deployed again." }
            @for (scope, title, env) in &scopes {
                h3 { (title) }
                form method="post" action=(format!("/projects/{id}/env")) {
                    input type="hidden" name="environment" value=(scope);
                    label { "One NAME=value per line" textarea name="env" spellcheck="false" autocomplete="off" { "\n" (env) } }
                    button { "Save variables" }
                }
            }
            (copies::project_forms(&actor, &id, project.get(0), project.get(2)))
        },
    ))
}

#[derive(Deserialize)]
pub struct EnvInput {
    environment: String,
    env: String,
}

pub async fn save_env(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(input): Form<EnvInput>,
) -> AppResult<Redirect> {
    if !input.environment.is_empty()
        && actor
            .environments()
            .is_some_and(|e| !e.contains(&input.environment))
    {
        return Err(AppError::NotFound);
    }
    let text = input.env.replace('\r', "");
    if !text.trim().is_empty() && envs::parse(&text).is_empty() {
        return bad("Write each variable as NAME=value.");
    }
    let changed = if input.environment.is_empty() {
        sqlx::query(
            r#"update project set env = $1 where "projectId" = $2 and "organizationId" = $3"#,
        )
    } else {
        sqlx::query(
            r#"update environment e set env = $1 from project p
               where p."projectId" = e."projectId" and p."projectId" = $2 and p."organizationId" = $3
                 and e."environmentId" = $4"#,
        )
    };
    let mut query = changed
        .bind(crypto::encrypt(&text))
        .bind(&id)
        .bind(&actor.org_id);
    if !input.environment.is_empty() {
        query = query.bind(&input.environment);
    }
    if query.execute(&app.pool).await?.rows_affected() == 0 {
        return Err(AppError::NotFound);
    }
    Ok(Redirect::to(&format!("/projects/{id}")))
}

pub fn service_url(kind: &str, id: String) -> String {
    match kind {
        "application" => format!("/applications/{id}"),
        "compose" => format!("/compose/{id}"),
        _ => format!("/databases/{kind}/{id}"),
    }
}

#[derive(Deserialize)]
pub struct EnvironmentInput {
    name: String,
}

pub async fn create_environment(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(input): Form<EnvironmentInput>,
) -> AppResult<Redirect> {
    let environment = random(21);
    let created = sqlx::query(
        r#"insert into environment ("environmentId", name, "createdAt", "projectId", "isDefault")
           select $1, $2, $3, "projectId", false from project where "projectId" = $4 and "organizationId" = $5"#,
    )
    .bind(&environment)
    .bind(clean_name(&input.name)?)
    .bind(now_iso())
    .bind(&id)
    .bind(&actor.org_id)
    .execute(&app.pool)
    .await?;
    if created.rows_affected() == 0 {
        return Err(AppError::NotFound);
    }
    actor
        .created(&app, Created::Environment, &environment)
        .await?;
    Ok(Redirect::to(&format!("/projects/{id}")))
}

#[derive(Deserialize)]
pub struct EnvironmentId {
    id: String,
}

pub async fn delete_environment(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(input): Form<EnvironmentId>,
) -> AppResult<Redirect> {
    if actor.environments().is_some_and(|e| !e.contains(&input.id)) {
        return Err(AppError::NotFound);
    }
    let deleted = sqlx::query(AssertSqlSafe(format!(
        r#"with svc as ({SERVICES}) delete from environment e using project p
           where p."projectId" = e."projectId" and p."projectId" = $1 and p."organizationId" = $2 and e."environmentId" = $3
             and not e."isDefault" and not exists (select 1 from svc where svc."environmentId" = e."environmentId")"#
    )))
    .bind(&id)
    .bind(&actor.org_id)
    .bind(&input.id)
    .execute(&app.pool)
    .await?;
    if deleted.rows_affected() == 0 {
        return bad(
            "Only an empty environment that is not the project's first one can be deleted.",
        );
    }
    Ok(Redirect::to(&format!("/projects/{id}")))
}
