use axum::Form;
use axum::extract::State;
use axum::response::Redirect;
use maud::{Html, html};
use serde::Deserialize;
use serde_json::Value;
use sqlx::{AssertSqlSafe, PgPool, Row};

use crate::access::Actor;
use crate::auth::{confirm_password, hash_password};
use crate::error::{AppError, AppResult, bad};
use crate::orgs::clean_name;
use crate::util::random;
use crate::{App, passkeys, two_factor, ui};

pub async fn show(State(app): State<App>, actor: Actor) -> AppResult<Html> {
    let name: String = sqlx::query_scalar(r#"select "firstName" from "user" where id = $1"#)
        .bind(&actor.id)
        .fetch_one(&app.pool)
        .await?;
    let password = html! { label { "Current password" input name="password" type="password" required autocomplete="current-password"; } };
    Ok(ui::page(
        &actor,
        "Your account",
        html! {
            form method="post" action="/account" {
                label { "Name" input name="name" value=(name) required maxlength="100" autocomplete="name"; }
                label { "Email" input name="email" type="email" value=(actor.email) required autocomplete="email"; }
                (password)
                button { "Save" }
            }
            h2 { "Password" }
            form method="post" action="/account/password" {
                (password)
                label { "New password" input name="new" type="password" required minlength="8" autocomplete="new-password"; }
                button { "Change password" }
            }
            p.muted { "Changing it signs you out everywhere else." }
            (two_factor::section(&app, &actor).await?)
            (passkeys::section(&app, &actor).await?)
            h2 { "Sessions" }
            p { "See where you are signed in and sign out other browsers. " a href="/account/sessions" { "Manage sessions" } }
            h2 { "API keys" }
            p { "Keys let scripts and other programs use Dokploy in your name. " a href="/account/api-keys" { "Manage API keys" } }
        },
    ))
}

#[derive(Deserialize)]
pub struct AccountInput {
    name: String,
    email: String,
    password: String,
}

pub async fn update(
    State(app): State<App>,
    actor: Actor,
    Form(input): Form<AccountInput>,
) -> AppResult<Redirect> {
    let name = clean_name(&input.name)?;
    let email = clean_email(&input.email)?;
    confirm_password(&app, &actor, input.password).await?;
    let changed = sqlx::query(
        r#"update "user" set "firstName" = $1, email = $2, updated_at = now() at time zone 'utc'
           where id = $3 and not exists (select 1 from "user" where lower(email) = $2 and id <> $3)"#,
    )
    .bind(name)
    .bind(email)
    .bind(&actor.id)
    .execute(&app.pool)
    .await?;
    if changed.rows_affected() == 0 {
        return bad("Another account already uses this email address.");
    }
    Ok(Redirect::to("/account"))
}

pub fn clean_email(email: &str) -> AppResult<String> {
    let email = email.trim().to_lowercase();
    let parts = email.split_once('@');
    let ok = parts.is_some_and(|(a, b)| !a.is_empty() && !b.is_empty() && !b.contains('@'));
    if !ok || email.len() > 254 || email.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return bad("Enter a valid email address.");
    }
    Ok(email)
}

#[derive(Deserialize)]
pub struct NewPassword {
    password: String,
    new: String,
}

pub async fn set_password(
    State(app): State<App>,
    actor: Actor,
    Form(input): Form<NewPassword>,
) -> AppResult<Redirect> {
    confirm_password(&app, &actor, input.password).await?;
    let hash = hash_password(input.new).await?;
    let mut tx = app.pool.begin().await?;
    sqlx::query(
        "update account set password = $1, updated_at = now() at time zone 'utc' where user_id = $2 and provider_id = 'credential'",
    )
    .bind(hash)
    .bind(&actor.id)
    .execute(&mut *tx)
    .await?;
    sqlx::query("delete from session where user_id = $1 and token <> $2")
        .bind(&actor.id)
        .bind(&actor.token)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(Redirect::to("/account"))
}

/// Sessions the person may see: their own, and for the owner those of all members.
const SESSIONS: &str = r#"from session s join "user" u on u.id = s.user_id
    join member m on m.user_id = u.id and m.organization_id = $1
    where s.expires_at > now() at time zone 'utc' and (u.id = $2 or $3)"#;

pub async fn sessions_json(app: &App, actor: &Actor) -> AppResult<Value> {
    Ok(sqlx::query_scalar(AssertSqlSafe(format!(
        r#"select coalesce(jsonb_agg(to_jsonb(x) order by "createdAt" desc), '[]') from (
             select s.id, u.id as "userId", u.email, u."firstName", u."lastName", s.ip_address as "ipAddress",
               s.user_agent as "userAgent", s.created_at as "createdAt", s.expires_at as "expiresAt" {SESSIONS}) x"#
    )))
    .bind(&actor.org_id)
    .bind(&actor.id)
    .bind(actor.role == "owner")
    .fetch_one(&app.pool)
    .await?)
}

pub async fn sessions(State(app): State<App>, actor: Actor) -> AppResult<Html> {
    let rows = sqlx::query(AssertSqlSafe(format!(
        "select s.id, u.email, coalesce(s.user_agent, ''), coalesce(s.ip_address, ''),
           to_char(s.created_at, 'YYYY-MM-DD HH24:MI'), s.token = $4 {SESSIONS} order by s.created_at desc"
    )))
    .bind(&actor.org_id)
    .bind(&actor.id)
    .bind(actor.role == "owner")
    .bind(&actor.token)
    .fetch_all(&app.pool)
    .await?;
    Ok(ui::page(
        &actor,
        "Sessions",
        html! {
            p { a href="/account" { "Your account" } }
            (ui::table(&["Person", "Browser", "Address", "Signed in (UTC)", ""], html! {
                @for r in &rows {
                    tr {
                        td { (r.get::<String, _>(1)) }
                        td { (r.get::<String, _>(2)) }
                        td { (r.get::<String, _>(3)) }
                        td { (r.get::<String, _>(4)) }
                        td {
                            @if r.get::<bool, _>(5) { "This one" }
                            @else { (ui::action("/account/sessions/end", "Sign out", Some("Sign this browser out?"), &[("id", r.get(0))])) }
                        }
                    }
                }
            }))
        },
    ))
}

#[derive(Deserialize)]
pub struct SessionInput {
    id: String,
}

pub async fn end_session(
    State(app): State<App>,
    actor: Actor,
    Form(input): Form<SessionInput>,
) -> AppResult<Redirect> {
    let ended = sqlx::query(AssertSqlSafe(format!(
        "delete from session where id = $4 and token <> $5 and id in (select s.id {SESSIONS})"
    )))
    .bind(&actor.org_id)
    .bind(&actor.id)
    .bind(actor.role == "owner")
    .bind(&input.id)
    .bind(&actor.token)
    .execute(&app.pool)
    .await?;
    if ended.rows_affected() == 0 {
        return Err(AppError::NotFound);
    }
    Ok(Redirect::to("/account/sessions"))
}

/// Ways back in for someone with a shell on the server. Without an email they act on the owner.
pub async fn command(pool: &PgPool, command: &str, email: Option<&str>) -> anyhow::Result<()> {
    if !matches!(command, "reset-password" | "reset-2fa") {
        anyhow::bail!(
            "unknown command {command}. Use reset-password [EMAIL] or reset-2fa [EMAIL]."
        );
    }
    let user: Option<(String, String)> = match email {
        Some(email) => {
            sqlx::query_as(r#"select id, email from "user" where lower(email) = lower($1)"#)
                .bind(email.trim())
                .fetch_optional(pool)
                .await?
        }
        None => {
            sqlx::query_as(
                r#"select u.id, u.email from organization o join "user" u on u.id = o.owner_id order by o.created_at, o.id limit 1"#,
            )
            .fetch_optional(pool)
            .await?
        }
    };
    let Some((id, email)) = user else {
        anyhow::bail!("there is no such account");
    };
    if command == "reset-2fa" {
        two_factor::reset(pool, &id).await?;
        println!("Two-factor sign-in is off for {email}.");
        return Ok(());
    }
    let password = random(20);
    let changed = sqlx::query(
        "update account set password = $1 where user_id = $2 and provider_id = 'credential'",
    )
    .bind(bcrypt::hash(&password, 10)?)
    .bind(&id)
    .execute(pool)
    .await?;
    if changed.rows_affected() == 0 {
        anyhow::bail!("{email} does not sign in with a password");
    }
    sqlx::query("delete from session where user_id = $1")
        .bind(&id)
        .execute(pool)
        .await?;
    println!("New password for {email}: {password}");
    Ok(())
}
