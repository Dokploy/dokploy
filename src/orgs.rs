use axum::Form;
use axum::extract::{Path, State};
use axum::response::Redirect;
use maud::{Html, html};
use serde::Deserialize;
use sqlx::{PgConnection, Row};

use crate::access::Actor;
use crate::auth::Session;
use crate::error::{AppError, AppResult, bad};
use crate::util::random;
use crate::{App, icons, ui};

pub async fn insert(
    conn: &mut PgConnection,
    id: &str,
    name: &str,
    owner: &str,
    is_default: bool,
) -> AppResult<()> {
    sqlx::query(
        "insert into organization (id, name, slug, owner_id, created_at)
         values ($1, $2, $3, $4, now() at time zone 'utc')",
    )
    .bind(id)
    .bind(name)
    .bind(random(21))
    .bind(owner)
    .execute(&mut *conn)
    .await?;
    sqlx::query(
        "insert into member (id, organization_id, user_id, role, created_at, is_default)
         values ($1, $2, $3, 'owner', now() at time zone 'utc', $4)",
    )
    .bind(random(21))
    .bind(id)
    .bind(owner)
    .bind(is_default)
    .execute(conn)
    .await?;
    Ok(())
}

pub async fn list(State(app): State<App>, actor: Actor) -> AppResult<Html> {
    let rows = sqlx::query(
        r#"select o.id, o.name, m.role,
             (select count(*) from server s where s."organizationId" = o.id),
             (select count(*) from project p where p."organizationId" = o.id), m.is_default, coalesce(o.logo, '') <> ''
           from organization o join member m on m.organization_id = o.id
           where m.user_id = $1 order by o.created_at"#,
    )
    .bind(&actor.id)
    .fetch_all(&app.pool)
    .await?;
    let invitations: Vec<(String, String)> = sqlx::query_as(
        "select i.id, o.name from invitation i join organization o on o.id = i.organization_id
         where i.email = $1 and i.status = 'pending' and i.expires_at > now() at time zone 'utc'",
    )
    .bind(actor.email.to_lowercase())
    .fetch_all(&app.pool)
    .await?;
    Ok(ui::page(
        &actor,
        "Organizations",
        html! {
            p.muted { "Each organization has its own servers, SSH keys, projects and databases." }
            (ui::table(&["Name", "Your role", "Servers", "Projects", ""], html! {
                @for r in &rows {
                    @let id: String = r.get(0);
                    @let name: String = r.get(1);
                    @let role: String = r.get(2);
                    tr {
                        td { @if r.get(6) { (icons::image(&format!("/organizations/{id}"))) " " } (name) @if id == actor.org_id { " " (ui::badge("active")) } @if rows.len() > 1 && r.get(5) { " " span class="badge plain" { "Opens first" } } }
                        td { (role) }
                        td { (r.get::<i64, _>(3)) }
                        td { (r.get::<i64, _>(4)) }
                        td {
                            @if !r.get::<bool, _>(5) { (ui::action("/organizations/default", "Open first after signing in", None, &[("id", &id)])) }
                            @if role == "owner" {
                                form.inline method="post" action=(format!("/organizations/{id}/rename")) {
                                    input name="name" value=(name) required maxlength="100" aria-label="New name";
                                    button.quiet { "Rename" }
                                }
                                details {
                                    summary { "Logo" }
                                    form method="post" enctype="multipart/form-data" action=(format!("/organizations/{id}/icon/upload")) {
                                        label { "PNG, JPEG, WebP or SVG, up to 1 MB" input type="file" name="file" accept=".png,.jpg,.jpeg,.webp,.svg" required; }
                                        button { "Upload" }
                                    }
                                    @if r.get(6) { (ui::action(&format!("/organizations/{id}/icon/remove"), "Remove logo", None, &[])) }
                                }
                                (ui::action(&format!("/organizations/{id}/delete"), "Delete",
                                    Some(&format!("Delete the organization {name}?")), &[]))
                            }
                        }
                    }
                }
            }))
            @if !invitations.is_empty() {
                h2 { "Invitations" }
                @for (token, name) in &invitations {
                    p { a href=(format!("/invitation?token={token}")) { "Join " (name) } }
                }
            }
            @if actor.is_admin() {
                h2 { "New organization" }
                form method="post" action="/organizations" {
                    label { "Name" input name="name" required maxlength="100"; }
                    button { "Create organization" }
                }
            }
        },
    ))
}

#[derive(Deserialize)]
pub struct NameInput {
    name: String,
}

pub fn clean_name(name: &str) -> AppResult<&str> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > 100 || name.chars().any(char::is_control) {
        return bad("Enter a name of up to 100 characters.");
    }
    Ok(name)
}

pub async fn create(
    State(app): State<App>,
    actor: Actor,
    Form(input): Form<NameInput>,
) -> AppResult<Redirect> {
    let id = make(&app, &actor, &input.name).await?;
    sqlx::query("update session set active_organization_id = $1 where token = $2")
        .bind(&id)
        .bind(&actor.token)
        .execute(&app.pool)
        .await?;
    Ok(Redirect::to("/organizations"))
}

pub async fn make(app: &App, actor: &Actor, name: &str) -> AppResult<String> {
    let id = random(21);
    let mut tx = app.pool.begin().await?;
    insert(&mut tx, &id, clean_name(name)?, &actor.id, false).await?;
    tx.commit().await?;
    Ok(id)
}

/// Takes a session, because every member may choose, whatever their rights are.
pub async fn default(
    State(app): State<App>,
    session: Session,
    Form(input): Form<SwitchInput>,
) -> AppResult<Redirect> {
    set_default(&app, &session.id, &input.id).await?;
    Ok(Redirect::to("/organizations"))
}

pub async fn set_default(app: &App, user: &str, id: &str) -> AppResult<()> {
    let changed = sqlx::query(
        "update member set is_default = (organization_id = $1) where user_id = $2
           and exists (select 1 from member where organization_id = $1 and user_id = $2)",
    )
    .bind(id)
    .bind(user)
    .execute(&app.pool)
    .await?;
    if changed.rows_affected() == 0 {
        return Err(AppError::NotFound);
    }
    Ok(())
}

#[derive(Deserialize)]
pub struct SwitchInput {
    id: String,
}

pub async fn switch(
    State(app): State<App>,
    actor: Session,
    Form(input): Form<SwitchInput>,
) -> AppResult<Redirect> {
    let switched = sqlx::query(
        "update session set active_organization_id = $1 where token = $2
           and exists (select 1 from member where organization_id = $1 and user_id = $3)",
    )
    .bind(&input.id)
    .bind(&actor.token)
    .bind(&actor.id)
    .execute(&app.pool)
    .await?;
    if switched.rows_affected() == 0 {
        return Err(AppError::NotFound);
    }
    Ok(Redirect::to("/"))
}

pub async fn rename(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(input): Form<NameInput>,
) -> AppResult<Redirect> {
    let changed = sqlx::query("update organization set name = $1 where id = $2 and owner_id = $3")
        .bind(clean_name(&input.name)?)
        .bind(&id)
        .bind(&actor.id)
        .execute(&app.pool)
        .await?;
    if changed.rows_affected() == 0 {
        return Err(AppError::NotFound);
    }
    Ok(Redirect::to("/organizations"))
}

pub async fn delete(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
) -> AppResult<Redirect> {
    if actor.orgs.len() < 2 {
        return bad("You cannot delete your only organization.");
    }
    let row = sqlx::query(
        r#"select exists(select 1 from server where "organizationId" = o.id)
               or exists(select 1 from project where "organizationId" = o.id),
             o.id = (select id from organization order by created_at, id limit 1)
           from organization o where o.id = $1 and o.owner_id = $2"#,
    )
    .bind(&id)
    .bind(&actor.id)
    .fetch_one(&app.pool)
    .await?;
    if row.get(0) {
        return bad("Delete this organization's servers and projects first.");
    }
    if row.get(1) {
        // Its owner controls the machine OpenDeploy runs on; deleting it would pass that to someone else.
        return bad("The first organization cannot be deleted.");
    }
    sqlx::query("delete from organization where id = $1")
        .bind(&id)
        .execute(&app.pool)
        .await?;
    Ok(Redirect::to("/organizations"))
}
