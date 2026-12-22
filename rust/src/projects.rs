use axum::Form;
use axum::extract::{Path, State};
use axum::response::Redirect;
use maud::{Html, html};
use serde::Deserialize;
use sqlx::Row;

use crate::auth::Admin;
use crate::error::{AppError, AppResult, bad};
use crate::orgs::clean_name;
use crate::util::{now_iso, random};
use crate::{App, crypto, envs, swarm, ui};

pub async fn list(State(app): State<App>, admin: Admin) -> AppResult<Html> {
    let rows = sqlx::query(
        r#"select p."projectId", p.name, coalesce(p.description, ''),
             (select string_agg(e.name, ', ' order by e."createdAt") from environment e where e."projectId" = p."projectId")
           from project p where p."organizationId" = $1 order by p."createdAt" desc"#,
    )
    .bind(&admin.org_id)
    .fetch_all(&app.pool)
    .await?;
    Ok(ui::page(
        &admin,
        "Projects",
        html! {
            @if rows.is_empty() { p.muted { "No projects yet." } } @else {
                (ui::table(&["Name", "Description", "Environments", ""], html! {
                    @for r in &rows {
                        @let name: String = r.get(1);
                        tr {
                            td { a href=(format!("/projects/{}", r.get::<String, _>(0))) { (name) } }
                            td { (r.get::<String, _>(2)) }
                            td { (r.get::<Option<String>, _>(3).unwrap_or_default()) }
                            td { (ui::action(&format!("/projects/{}/delete", r.get::<String, _>(0)), "Delete",
                                Some(&format!("Delete the project {name}?")), &[])) }
                        }
                    }
                }))
            }
            h2 { "New project" }
            form method="post" action="/projects" {
                label { "Name" input name="name" required maxlength="100"; }
                label { "Description" input name="description" maxlength="500"; }
                button { "Create project" }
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
    admin: Admin,
    Form(input): Form<ProjectInput>,
) -> AppResult<Redirect> {
    let (id, now) = (random(21), now_iso());
    let mut tx = app.pool.begin().await?;
    sqlx::query(
        r#"insert into project ("projectId", name, description, "createdAt", "organizationId")
           values ($1, $2, $3, $4, $5)"#,
    )
    .bind(&id)
    .bind(clean_name(&input.name)?)
    .bind(input.description.trim())
    .bind(&now)
    .bind(&admin.org_id)
    .execute(&mut *tx)
    .await?;
    sqlx::query(
        r#"insert into environment ("environmentId", name, "createdAt", "projectId", "isDefault")
           values ($1, 'production', $2, $3, true)"#,
    )
    .bind(random(21))
    .bind(&now)
    .bind(&id)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Redirect::to("/projects"))
}

pub async fn delete(
    State(app): State<App>,
    admin: Admin,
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
    .bind(&admin.org_id)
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

pub async fn show(State(app): State<App>, admin: Admin, Path(id): Path<String>) -> AppResult<Html> {
    let project = sqlx::query(
        r#"select name, env from project where "projectId" = $1 and "organizationId" = $2"#,
    )
    .bind(&id)
    .bind(&admin.org_id)
    .fetch_one(&app.pool)
    .await?;
    let environments = sqlx::query(
        r#"select "environmentId", name, env from environment where "projectId" = $1 order by "createdAt""#,
    )
    .bind(&id)
    .fetch_all(&app.pool)
    .await?;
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
        &admin,
        project.get(0),
        html! {
            p.muted { "Services use these as ${{project.NAME}} and ${{environment.NAME}}. Changes take effect when a service is deployed again." }
            @for (scope, title, env) in &scopes {
                h2 { (title) }
                form method="post" action=(format!("/projects/{id}/env")) {
                    input type="hidden" name="environment" value=(scope);
                    label { "One NAME=value per line" textarea name="env" spellcheck="false" autocomplete="off" { "\n" (env) } }
                    button { "Save variables" }
                }
            }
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
    admin: Admin,
    Path(id): Path<String>,
    Form(input): Form<EnvInput>,
) -> AppResult<Redirect> {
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
        .bind(&admin.org_id);
    if !input.environment.is_empty() {
        query = query.bind(&input.environment);
    }
    if query.execute(&app.pool).await?.rows_affected() == 0 {
        return Err(AppError::NotFound);
    }
    Ok(Redirect::to(&format!("/projects/{id}")))
}
