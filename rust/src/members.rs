use axum::Form;
use axum::extract::{Path, Query, State};
use axum::http::{HeaderMap, header};
use axum::response::{IntoResponse, Redirect, Response};
use maud::{Html, html};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::{AssertSqlSafe, PgConnection, Row};

use crate::access::{Actor, RIGHTS, limits};
use crate::account::clean_email;
use crate::auth::{self, Session};
use crate::error::{AppError, AppResult, bad};
use crate::orgs::clean_name;
use crate::runs::SERVICES;
use crate::util::random;
use crate::{App, notify, ui};

fn role_select(current: &str) -> Html {
    html! {
        select name="role" aria-label="Role" {
            option value="member" selected[current == "member"] { "Member" }
            option value="admin" selected[current == "admin"] { "Admin" }
        }
    }
}

fn check_role(role: &str) -> AppResult<&str> {
    match role {
        "member" | "admin" => Ok(role),
        _ => bad("Choose a role."),
    }
}

/// The address people use to reach this page, for links they pass on.
fn origin(headers: &HeaderMap) -> String {
    let text = |name: &str| headers.get(name).and_then(|v| v.to_str().ok());
    let scheme = match text("x-forwarded-proto") {
        Some("https") => "https",
        _ => "http",
    };
    let host = text(header::HOST.as_str()).unwrap_or("localhost");
    format!("{scheme}://{host}")
}

pub async fn list(State(app): State<App>, actor: Actor, headers: HeaderMap) -> AppResult<Html> {
    let members = sqlx::query(
        r#"select m.id, u.id, u."firstName", u.email, m.role, u.two_factor_enabled from member m join "user" u on u.id = m.user_id
           where m.organization_id = $1 order by m.role = 'owner' desc, m.created_at"#,
    )
    .bind(&actor.org_id)
    .fetch_all(&app.pool)
    .await?;
    let invitations = sqlx::query(
        "select id, email, coalesce(role, 'member'), expires_at <= now() at time zone 'utc' from invitation
         where organization_id = $1 and status = 'pending' order by created_at desc",
    )
    .bind(&actor.org_id)
    .fetch_all(&app.pool)
    .await?;
    let origin = origin(&headers);
    let mailers = notify::mailers(&app, &actor.org_id).await?;
    Ok(ui::page(
        &actor,
        "Members",
        html! {
            p.muted { "Admins can do everything in this organization. Members see only what you give them." }
            (ui::table(&["Name", "Email", "Role", "Two-factor", ""], html! {
                @for m in &members {
                    @let id: String = m.get(0);
                    @let email: String = m.get(3);
                    @let role: String = m.get(4);
                    tr {
                        td { @if role == "member" { a href=(format!("/members/{id}")) { (m.get::<String, _>(2)) } } @else { (m.get::<String, _>(2)) } }
                        td { (email) }
                        td {
                            @if may_change(&actor, &m.get::<String, _>(1), &role) {
                                form.inline method="post" action=(format!("/members/{id}/role")) {
                                    (role_select(&role)) button.quiet { "Change" }
                                }
                            } @else { (role) }
                        }
                        td { @if m.get(5) { "On" } @else { "Off" } }
                        td {
                            @if role == "member" { a href=(format!("/members/{id}")) { "Access" } " " }
                            @if may_change(&actor, &m.get::<String, _>(1), &role) {
                                (ui::action(&format!("/members/{id}/delete"), "Remove", Some(&format!("Remove {email} from this organization?")), &[]))
                            }
                        }
                    }
                }
            }))
            @if !invitations.is_empty() {
                h2 { "Open invitations" }
                p.muted { "Send the link to the person yourself. It works for 48 hours and only for that email address."
                    @if mailers.is_empty() { " To send it from here, " a href="/notifications" { "add an email channel" } "." } }
                (ui::table(&["Email", "Role", "Link", ""], html! {
                    @for i in &invitations {
                        @let id: String = i.get(0);
                        tr {
                            td { (i.get::<String, _>(1)) }
                            td { (i.get::<String, _>(2)) }
                            td { @if i.get(3) { "Expired" } @else { code { (origin) "/invitation?token=" (id) } } }
                            td {
                                @if !i.get::<bool, _>(3) { @for (channel, name) in &mailers {
                                    (ui::action("/members/invitations/send", &format!("Send with {name}"), None, &[("id", &id), ("channel", channel)]))
                                } }
                                (ui::action("/members/invitations/delete", "Cancel", Some("Cancel this invitation?"), &[("id", &id)]))
                            }
                        }
                    }
                }))
            }
            h2 { "Invite someone" }
            form method="post" action="/members" {
                label { "Email" input name="email" type="email" required autocomplete="off"; }
                label { "Role" (role_select("member")) }
                button { "Create invitation" }
            }
            details {
                summary { "Create an account with a password" }
                p.muted { "The person can sign in at once, without an invitation. Tell them the password and ask them to change it." }
                form method="post" action="/members/create" {
                    label { "Name" input name="name" required maxlength="100" autocomplete="off"; }
                    label { "Email" input name="email" type="email" required autocomplete="off"; }
                    label { "Password" input name="password" type="password" required minlength="8" autocomplete="new-password"; }
                    label { "Role" (role_select("member")) }
                    button { "Create account" }
                }
            }
        },
    ))
}

/// Nobody changes the owner or themselves, and only the owner changes admins.
fn may_change(actor: &Actor, user: &str, role: &str) -> bool {
    role != "owner" && user != actor.id && (actor.role == "owner" || role != "admin")
}

#[derive(Deserialize)]
pub struct InviteInput {
    email: String,
    role: String,
}

pub async fn invite(
    State(app): State<App>,
    actor: Actor,
    Form(input): Form<InviteInput>,
) -> AppResult<Redirect> {
    let email = clean_email(&input.email)?;
    let role = check_role(&input.role)?;
    let row = sqlx::query(
        r#"select exists (select 1 from member m join "user" u on u.id = m.user_id where m.organization_id = $1 and lower(u.email) = $2),
             exists (select 1 from invitation where organization_id = $1 and email = $2 and status = 'pending'
               and expires_at > now() at time zone 'utc')"#,
    )
    .bind(&actor.org_id)
    .bind(&email)
    .fetch_one(&app.pool)
    .await?;
    if row.get(0) {
        return bad("This person is already a member of the organization.");
    }
    if row.get(1) {
        return bad("There is already an open invitation for this email address.");
    }
    sqlx::query(
        "insert into invitation (id, organization_id, email, role, status, expires_at, inviter_id, created_at)
         values ($1, $2, $3, $4, 'pending', now() at time zone 'utc' + interval '48 hours', $5, now() at time zone 'utc')",
    )
    .bind(random(32))
    .bind(&actor.org_id)
    .bind(&email)
    .bind(role)
    .bind(&actor.id)
    .execute(&app.pool)
    .await?;
    Ok(Redirect::to("/members"))
}

#[derive(Deserialize)]
pub struct CreateInput {
    name: String,
    email: String,
    password: String,
    role: String,
}

pub async fn create(
    State(app): State<App>,
    actor: Actor,
    Form(input): Form<CreateInput>,
) -> AppResult<Redirect> {
    let email = clean_email(&input.email)?;
    let role = check_role(&input.role)?;
    let name = clean_name(&input.name)?;
    let taken: bool =
        sqlx::query_scalar(r#"select exists (select 1 from "user" where lower(email) = $1)"#)
            .bind(&email)
            .fetch_one(&app.pool)
            .await?;
    if taken {
        return bad(
            "There is already an account for this email address. Send an invitation instead.",
        );
    }
    let hash = auth::hash_password(input.password).await?;
    let mut tx = app.pool.begin().await?;
    let user = auth::insert_user(&mut tx, name, &email, hash).await?;
    sqlx::query(
        "insert into member (id, organization_id, user_id, role, created_at, is_default)
         values ($1, $2, $3, $4, now() at time zone 'utc', true)",
    )
    .bind(random(21))
    .bind(&actor.org_id)
    .bind(&user)
    .bind(role)
    .execute(&mut *tx)
    .await?;
    sqlx::query(
        "delete from invitation where organization_id = $1 and email = $2 and status = 'pending'",
    )
    .bind(&actor.org_id)
    .bind(&email)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Redirect::to("/members"))
}

#[derive(Deserialize)]
pub struct SendInput {
    id: String,
    channel: String,
}

pub async fn send_invitation(
    State(app): State<App>,
    actor: Actor,
    headers: HeaderMap,
    Form(input): Form<SendInput>,
) -> AppResult<Redirect> {
    mail_invitation(&app, &actor, &input.id, &input.channel, &origin(&headers)).await?;
    Ok(Redirect::to("/members"))
}

/// Returns the link that was sent.
pub async fn mail_invitation(
    app: &App,
    actor: &Actor,
    id: &str,
    channel: &str,
    origin: &str,
) -> AppResult<String> {
    let i = open_invitation(app, id).await?;
    if i.organization_id != actor.org_id {
        return Err(AppError::NotFound);
    }
    let link = format!("{origin}/invitation?token={id}");
    notify::invite(app, actor, channel, &i.email, &i.organization, link.clone()).await?;
    Ok(link)
}

#[derive(Deserialize)]
pub struct IdInput {
    id: String,
}

pub async fn uninvite(
    State(app): State<App>,
    actor: Actor,
    Form(input): Form<IdInput>,
) -> AppResult<Redirect> {
    sqlx::query("delete from invitation where id = $1 and organization_id = $2")
        .bind(&input.id)
        .bind(&actor.org_id)
        .execute(&app.pool)
        .await?;
    Ok(Redirect::to("/members"))
}

struct Member {
    user: String,
    email: String,
    role: String,
}

async fn load(app: &App, actor: &Actor, id: &str) -> AppResult<Member> {
    let row = sqlx::query(
        r#"select u.id, u.email, m.role from member m join "user" u on u.id = m.user_id where m.id = $1 and m.organization_id = $2"#,
    )
    .bind(id)
    .bind(&actor.org_id)
    .fetch_one(&app.pool)
    .await?;
    Ok(Member {
        user: row.get(0),
        email: row.get(1),
        role: row.get(2),
    })
}

async fn load_changeable(app: &App, actor: &Actor, id: &str) -> AppResult<Member> {
    let member = load(app, actor, id).await?;
    if !may_change(actor, &member.user, &member.role) {
        return Err(AppError::Forbidden(
            "Only the owner can change an admin, and nobody can change the owner or themselves.",
        ));
    }
    Ok(member)
}

#[derive(Deserialize)]
pub struct RoleInput {
    role: String,
}

pub async fn set_role(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(input): Form<RoleInput>,
) -> AppResult<Redirect> {
    let role = check_role(&input.role)?;
    load_changeable(&app, &actor, &id).await?;
    sqlx::query("update member set role = $1 where id = $2 and role <> 'owner'")
        .bind(role)
        .bind(&id)
        .execute(&app.pool)
        .await?;
    Ok(Redirect::to("/members"))
}

pub async fn remove(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
) -> AppResult<Redirect> {
    let member = load_changeable(&app, &actor, &id).await?;
    let mut tx = app.pool.begin().await?;
    sqlx::query("delete from member where id = $1 and role <> 'owner'")
        .bind(&id)
        .execute(&mut *tx)
        .await?;
    // Deleting an account also deletes the Git accounts it connected, which others may still use.
    sqlx::query(
        r#"delete from "user" u where u.id = $1
             and not exists (select 1 from member where user_id = u.id)
             and not exists (select 1 from organization where owner_id = u.id)
             and not exists (select 1 from git_provider where "userId" = u.id)
             and not exists (select 1 from backup where "userId" = u.id)"#,
    )
    .bind(&member.user)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Redirect::to("/members"))
}

struct Place {
    kind: String,
    id: String,
    name: String,
    /// The environment of a service, or the project of an environment.
    parent: String,
}

/// Everything in the organization that access can be given to.
async fn places(app: &App, actor: &Actor) -> AppResult<Vec<Place>> {
    let rows = sqlx::query(AssertSqlSafe(format!(
        r#"with svc as ({SERVICES})
           select 'project', "projectId", name, '' from project where "organizationId" = $1
           union all select 'environment', e."environmentId", e.name, e."projectId" from environment e
             join project p on p."projectId" = e."projectId" where p."organizationId" = $1
           union all select kind, id, name, "environmentId" from svc where "organizationId" = $1
           order by 3"#
    )))
    .bind(&actor.org_id)
    .fetch_all(&app.pool)
    .await?;
    Ok(rows
        .iter()
        .map(|r| Place {
            kind: r.get(0),
            id: r.get(1),
            name: r.get(2),
            parent: r.get(3),
        })
        .collect())
}

pub async fn places_json(app: &App, actor: &Actor) -> AppResult<Value> {
    let places = places(app, actor).await?;
    let inside = |kind: &str, parent: &str| -> Vec<&Place> {
        places
            .iter()
            .filter(|p| p.parent == parent && (p.kind == kind || kind.is_empty()))
            .collect()
    };
    Ok(inside("project", "")
        .into_iter()
        .map(|p| {
            let environments = inside("environment", &p.id).into_iter().map(|e| {
                let services = inside("", &e.id).into_iter();
                json!({
                    "environmentId": e.id, "name": e.name,
                    "services": services.map(|s| json!({"id": s.id, "name": s.name, "type": s.kind})).collect::<Vec<_>>(),
                })
            });
            json!({"projectId": p.id, "name": p.name, "environments": environments.collect::<Vec<_>>()})
        })
        .collect())
}

pub async fn show(State(app): State<App>, actor: Actor, Path(id): Path<String>) -> AppResult<Html> {
    let member = load(&app, &actor, &id).await?;
    let Some(limits) = limits(&app, &member.user, &actor.org_id, &member.role).await? else {
        return bad("Admins can already do everything.");
    };
    let places = places(&app, &actor).await?;
    let children = |parent: &str| {
        let parent = parent.to_string();
        places.iter().filter(move |p| p.parent == parent)
    };
    let pick = |p: &Place, on: bool| {
        html! {
            label.check { input type="checkbox" name="place" value=(p.id) checked[on]; (p.name)
                @if p.kind != "project" { " " span.muted { (p.kind) } } }
        }
    };
    Ok(ui::page(
        &actor,
        &member.email,
        html! {
            p { a href="/members" { "All members" } }
            form.wide method="post" action=(format!("/members/{id}")) {
                h2 { "May do" }
                @for (name, _, text) in RIGHTS {
                    label.check { input type="checkbox" name="right" value=(name) checked[limits.has(name)]; (text) }
                }
                h2 { "May use" }
                p.muted { "Choosing a service also opens its project and environment." }
                @if places.is_empty() { p.muted { "This organization has no projects yet." } }
                ul.tree {
                    @for project in places.iter().filter(|p| p.kind == "project") {
                        li { (pick(project, limits.projects.contains(&project.id)))
                            ul { @for environment in children(&project.id) {
                                li { (pick(environment, limits.environments.contains(&environment.id)))
                                    ul { @for service in children(&environment.id) {
                                        li { (pick(service, limits.services.contains(&service.id))) }
                                    } }
                                }
                            } }
                        }
                    }
                }
                p.error { "Give these rights only to people you trust with the server. Someone who can change a service, or use Docker, can also reach other data on the server it runs on." }
                button { "Save access" }
            }
        },
    ))
}

pub async fn set_rights(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(input): Form<Vec<(String, String)>>,
) -> AppResult<Redirect> {
    let member = load_changeable(&app, &actor, &id).await?;
    if member.role != "member" {
        return bad("Only members have rights to choose.");
    }
    let chosen = |field: &str, value: &str| input.iter().any(|(f, v)| f == field && v == value);
    let places = places(&app, &actor).await?;
    let ids = |list: Vec<&Place>| list.iter().map(|p| p.id.clone()).collect::<Vec<_>>();
    let is_service = |p: &Place| p.kind != "project" && p.kind != "environment";
    let services: Vec<&Place> = places
        .iter()
        .filter(|p| is_service(p) && chosen("place", &p.id))
        .collect();
    let environments: Vec<&Place> = places
        .iter()
        .filter(|p| p.kind == "environment")
        .filter(|p| chosen("place", &p.id) || services.iter().any(|s| s.parent == p.id))
        .collect();
    let projects: Vec<&Place> = places
        .iter()
        .filter(|p| p.kind == "project")
        .filter(|p| chosen("place", &p.id) || environments.iter().any(|e| e.parent == p.id))
        .collect();
    let columns: String = RIGHTS
        .iter()
        .enumerate()
        .map(|(i, (_, column, _))| format!(r#", "{column}" = ${}"#, i + 5))
        .collect();
    let mut query = sqlx::query(AssertSqlSafe(format!(
        r#"update member set "accesedProjects" = $2, "accessedEnvironments" = $3, "accesedServices" = $4{columns} where id = $1"#
    )))
    .bind(&id)
    .bind(ids(projects))
    .bind(ids(environments))
    .bind(ids(services));
    for (name, _, _) in RIGHTS {
        query = query.bind(chosen("right", name));
    }
    query.execute(&app.pool).await?;
    Ok(Redirect::to(&format!("/members/{id}")))
}

#[derive(Deserialize)]
pub struct TokenInput {
    token: String,
}

struct Invitation {
    email: String,
    organization: String,
    organization_id: String,
    has_account: bool,
}

const GONE: &str = "This invitation has expired or was already used. Ask for a new one.";

async fn open_invitation(app: &App, token: &str) -> AppResult<Invitation> {
    let row = sqlx::query(
        r#"select i.email, o.name, exists (select 1 from "user" u where lower(u.email) = i.email), o.id
           from invitation i join organization o on o.id = i.organization_id
           where i.id = $1 and i.status = 'pending' and i.expires_at > now() at time zone 'utc'"#,
    )
    .bind(token)
    .fetch_optional(&app.pool)
    .await?;
    match row {
        Some(r) => Ok(Invitation {
            email: r.get(0),
            organization: r.get(1),
            has_account: r.get(2),
            organization_id: r.get(3),
        }),
        None => bad(GONE),
    }
}

pub async fn invitation(
    State(app): State<App>,
    session: Result<Session, AppError>,
    Query(q): Query<TokenInput>,
) -> AppResult<Html> {
    let i = open_invitation(&app, &q.token).await?;
    let token = html! { input type="hidden" name="token" value=(q.token); };
    let signed_in = session
        .ok()
        .is_some_and(|s| s.email.to_lowercase() == i.email);
    Ok(ui::bare_page(
        &format!("Join {}", i.organization),
        html! {
            @if signed_in {
                form method="post" action="/invitation/accept" { (token) button { "Join" } }
            } @else if i.has_account {
                p { "Sign in as " strong { (i.email) } " to join." }
                p { a href=(format!("/login?invitation={}", q.token)) { "Sign in" } }
            } @else {
                form method="post" action="/invitation" {
                    (token)
                    label { "Email" input type="email" value=(i.email) readonly autocomplete="username"; }
                    label { "Name" input name="name" required maxlength="100" autocomplete="name"; }
                    label { "Password" input name="password" type="password" required minlength="8" autocomplete="new-password"; }
                    button { "Create account" }
                }
            }
        },
    ))
}

/// Uses up the invitation, so that two requests at once cannot both join.
async fn join(tx: &mut PgConnection, token: &str, email: &str, user: &str) -> AppResult<String> {
    let row = sqlx::query(
        "update invitation set status = 'accepted' where id = $1 and email = $2 and status = 'pending'
           and expires_at > now() at time zone 'utc' returning organization_id, coalesce(role, 'member')",
    )
    .bind(token)
    .bind(email)
    .fetch_optional(&mut *tx)
    .await?;
    let Some(row) = row else {
        return bad(GONE);
    };
    let organization: String = row.get(0);
    sqlx::query(
        "insert into member (id, organization_id, user_id, role, created_at, is_default)
         select $1, $2, $3, $4, now() at time zone 'utc', not exists (select 1 from member where user_id = $3)
         where not exists (select 1 from member where user_id = $3 and organization_id = $2)",
    )
    .bind(random(21))
    .bind(&organization)
    .bind(user)
    .bind(row.get::<String, _>(1))
    .execute(tx)
    .await?;
    Ok(organization)
}

#[derive(Deserialize)]
pub struct RegisterInput {
    token: String,
    name: String,
    password: String,
}

pub async fn register(
    State(app): State<App>,
    headers: HeaderMap,
    Form(input): Form<RegisterInput>,
) -> AppResult<Response> {
    let i = open_invitation(&app, &input.token).await?;
    if i.has_account {
        return bad("There is already an account for this email address. Sign in to join.");
    }
    let name = clean_name(&input.name)?;
    let hash = auth::hash_password(input.password).await?;
    let mut tx = app.pool.begin().await?;
    let user = auth::insert_user(&mut tx, name, &i.email, hash).await?;
    join(&mut tx, &input.token, &i.email, &user).await?;
    tx.commit().await?;
    auth::start_session(&app, &headers, &user, "/").await
}

pub async fn accept(
    State(app): State<App>,
    session: Session,
    Form(input): Form<TokenInput>,
) -> AppResult<Response> {
    let mut tx = app.pool.begin().await?;
    let email = session.email.to_lowercase();
    let organization = join(&mut tx, &input.token, &email, &session.id).await?;
    sqlx::query("update session set active_organization_id = $1 where token = $2")
        .bind(&organization)
        .bind(&session.token)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(Redirect::to("/").into_response())
}
