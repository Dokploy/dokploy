use axum::Form;
use axum::extract::{Path, State};
use axum::response::Redirect;
use maud::{Html, html};
use serde::Deserialize;
use sqlx::Row;

use crate::auth::Admin;
use crate::error::{AppResult, bad};
use crate::orgs::clean_name;
use crate::util::{now_iso, random};
use crate::{App, ui};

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
                            td { (name) }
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
