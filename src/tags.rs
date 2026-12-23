//! Tags of an organization, for sorting projects.

use axum::Form;
use axum::extract::{Path, State};
use axum::response::Redirect;
use maud::{Html, html};
use serde::Deserialize;
use sqlx::Row;

use crate::access::Actor;
use crate::error::{AppError, AppResult, bad};
use crate::orgs::clean_name;
use crate::util::{now_iso, random};
use crate::{App, ui};

pub struct Tag {
    pub id: String,
    pub name: String,
    pub color: String,
}

pub fn is_color(text: &str) -> bool {
    text.strip_prefix('#')
        .is_some_and(|c| c.len() == 6 && c.bytes().all(|b| b.is_ascii_hexdigit()))
}

impl Tag {
    pub fn label(&self) -> Html {
        html! {
            span.tag {
                @if is_color(&self.color) {
                    svg viewBox="0 0 10 10" width="10" height="10" aria-hidden="true" { circle cx="5" cy="5" r="5" fill=(self.color) {} }
                    " "
                }
                (self.name)
            }
            " "
        }
    }
}

pub async fn all(app: &App, organization: &str) -> AppResult<Vec<Tag>> {
    let rows = sqlx::query(
        r#"select "tagId", name, coalesce(color, '') from tag where "organizationId" = $1 order by lower(name)"#,
    )
    .bind(organization)
    .fetch_all(&app.pool)
    .await?;
    Ok(rows
        .iter()
        .map(|r| Tag {
            id: r.get(0),
            name: r.get(1),
            color: r.get(2),
        })
        .collect())
}

/// The ids of a project's tags.
pub async fn of_project(app: &App, project: &str) -> AppResult<Vec<String>> {
    Ok(
        sqlx::query_scalar(r#"select "tagId" from project_tag where "projectId" = $1"#)
            .bind(project)
            .fetch_all(&app.pool)
            .await?,
    )
}

fn fields(name: &str, color: &str) -> Html {
    html! {
        label { "Name" input name="name" required maxlength="100" value=(name); }
        label { "Color" input name="color" type="color" value=(if is_color(color) { color } else { "#3b82f6" }); }
    }
}

pub async fn list(State(app): State<App>, actor: Actor) -> AppResult<Html> {
    let tags = all(&app, &actor.org_id).await?;
    Ok(ui::page(
        &actor,
        "Tags",
        html! {
            p { "Tags sort projects. Give them to a project on its own page. " a href="/projects" { "Projects" } }
            @for tag in &tags {
                details {
                    summary { (tag.label()) }
                    form method="post" action=(format!("/tags/{}", tag.id)) { (fields(&tag.name, &tag.color)) button { "Save" } }
                    (ui::action(&format!("/tags/{}/delete", tag.id), "Delete", Some(&format!("Delete the tag {}? The projects stay.", tag.name)), &[]))
                }
            }
            h2 { "New tag" }
            form method="post" action="/tags" { (fields("", "")) button { "Create tag" } }
        },
    ))
}

#[derive(Deserialize)]
pub struct TagInput {
    name: String,
    color: String,
}

async fn save(app: &App, actor: &Actor, id: Option<&str>, i: TagInput) -> AppResult<Redirect> {
    if !is_color(&i.color) {
        return bad("Choose a color.");
    }
    let sql = match id {
        None => {
            r#"insert into tag ("tagId", name, color, "createdAt", "organizationId") values ($1, $2, $3, $5, $4)"#
        }
        Some(_) => {
            r#"update tag set name = $2, color = $3 where "tagId" = $1 and "organizationId" = $4 and $5 <> ''"#
        }
    };
    let result = sqlx::query(sql)
        .bind(id.map_or_else(|| random(21), str::to_string))
        .bind(clean_name(&i.name)?)
        .bind(&i.color)
        .bind(&actor.org_id)
        .bind(now_iso())
        .execute(&app.pool)
        .await;
    match result {
        Ok(done) if done.rows_affected() == 0 => Err(AppError::NotFound),
        Ok(_) => Ok(Redirect::to("/tags")),
        Err(sqlx::Error::Database(e)) if e.is_unique_violation() => {
            bad("There is already a tag with this name.")
        }
        Err(e) => Err(e.into()),
    }
}

pub async fn create(
    State(app): State<App>,
    actor: Actor,
    Form(i): Form<TagInput>,
) -> AppResult<Redirect> {
    save(&app, &actor, None, i).await
}

pub async fn update(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(i): Form<TagInput>,
) -> AppResult<Redirect> {
    save(&app, &actor, Some(&id), i).await
}

pub async fn delete(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
) -> AppResult<Redirect> {
    sqlx::query(r#"delete from tag where "tagId" = $1 and "organizationId" = $2"#)
        .bind(&id)
        .bind(&actor.org_id)
        .execute(&app.pool)
        .await?;
    Ok(Redirect::to("/tags"))
}

pub async fn choose(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(i): Form<Vec<(String, String)>>,
) -> AppResult<Redirect> {
    let chosen: Vec<String> = i
        .into_iter()
        .filter(|(name, _)| name == "tag")
        .map(|(_, tag)| tag)
        .collect();
    let mut tx = app.pool.begin().await?;
    sqlx::query_scalar::<_, String>(
        r#"select "projectId" from project where "projectId" = $1 and "organizationId" = $2 for update"#,
    )
    .bind(&id)
    .bind(&actor.org_id)
    .fetch_one(&mut *tx)
    .await?;
    sqlx::query(r#"delete from project_tag where "projectId" = $1"#)
        .bind(&id)
        .execute(&mut *tx)
        .await?;
    // md5 is only a way to make an id for each of several rows.
    sqlx::query(
        r#"insert into project_tag (id, "projectId", "tagId")
           select left(md5($1 || "tagId"), 21), $1, "tagId" from tag where "organizationId" = $2 and "tagId" = any($3)"#,
    )
    .bind(&id)
    .bind(&actor.org_id)
    .bind(&chosen)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Redirect::to(&format!("/projects/{id}")))
}
