//! Keys for the API, stored the way better-auth stores them, so both builds accept the same keys.

use axum::Form;
use axum::extract::State;
use axum::http::HeaderMap;
use axum::response::Redirect;
use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use maud::{Html, html};
use serde::Deserialize;
use serde_json::json;
use sha2::{Digest, Sha256};
use sqlx::Row;

use crate::access::{self, Actor};
use crate::auth::{Session, User};
use crate::error::{AppError, AppResult, bad};
use crate::util::random;
use crate::{App, api, ui};

fn hash(key: &str) -> String {
    URL_SAFE_NO_PAD.encode(Sha256::digest(key))
}

pub enum Refused {
    Invalid,
    /// The key has a limit, and it is used up.
    TooMany,
    Failed(AppError),
}

impl<E: Into<AppError>> From<E> for Refused {
    fn from(e: E) -> Self {
        Self::Failed(e.into())
    }
}

/// Finds out who uses the API. Every accepted request counts against the limits of the key.
pub async fn authenticate(app: &App, headers: &HeaderMap) -> Result<Actor, Refused> {
    let key = headers
        .get("x-api-key")
        .and_then(|v| v.to_str().ok())
        .filter(|k| !k.is_empty())
        .ok_or(Refused::Invalid)?;
    let row = sqlx::query(
        r#"select k.id, u.id, u.email, k.metadata from apikey k join "user" u on u.id = k.reference_id
           where k.key = $1 and coalesce(k.enabled, true) and coalesce(u.banned, false) = false
             and (k.expires_at is null or k.expires_at > now() at time zone 'utc')"#,
    )
    .bind(hash(key))
    .fetch_optional(&app.pool)
    .await?
    .ok_or(Refused::Invalid)?;
    let metadata: serde_json::Value = row
        .get::<Option<&str>, _>(3)
        .and_then(|m| serde_json::from_str(m).ok())
        .unwrap_or_default();
    let organization = metadata["organizationId"]
        .as_str()
        .ok_or(Refused::Invalid)?;
    let session = Session {
        id: row.get(1),
        email: row.get(2),
        token: String::new(),
    };
    let user = match User::load(app, session, Some(organization)).await {
        Ok(user) => user,
        Err(AppError::Forbidden(_)) => return Err(Refused::Invalid),
        Err(e) => return Err(Refused::Failed(e)),
    };
    let used = sqlx::query(
        "with k as (
           select id, now() at time zone 'utc' as moment,
             coalesce(refill_interval, 0) > 0 and coalesce(refill_amount, 0) > 0
               and now() at time zone 'utc' - coalesce(last_refill_at, created_at) > refill_interval * interval '1 millisecond' as refill,
             coalesce(rate_limit_enabled, true) and rate_limit_time_window is not null and rate_limit_max is not null as counted,
             last_request is null or now() at time zone 'utc' - last_request > rate_limit_time_window * interval '1 millisecond' as fresh
           from apikey where id = $1 for update)
         update apikey a set
           remaining = case when k.refill then a.refill_amount - 1 else a.remaining - 1 end,
           last_refill_at = case when k.refill then k.moment else a.last_refill_at end,
           request_count = case when k.counted and k.fresh then 1 else coalesce(a.request_count, 0) + 1 end,
           last_request = k.moment
         from k where a.id = k.id and (a.remaining is null or a.remaining > 0 or k.refill)
           and (not k.counted or k.fresh or coalesce(a.request_count, 0) < a.rate_limit_max)",
    )
    .bind(row.get::<String, _>(0))
    .execute(&app.pool)
    .await?;
    if used.rows_affected() == 0 {
        return Err(Refused::TooMany);
    }
    let limits = access::limits(app, &user.id, &user.org_id, &user.role).await?;
    let actor = Actor { user, limits };
    if !actor.may("api") {
        return Err(Refused::Invalid);
    }
    Ok(actor)
}

const NO_API: &str =
    "Only members with the right to use the API can have keys. Ask an owner or admin.";

async fn page(app: &App, actor: &Actor, new: Option<&str>) -> AppResult<Html> {
    let rows = sqlx::query(
        r#"select k.id, coalesce(k.name, ''), coalesce(k.start, ''), to_char(k.expires_at, 'YYYY-MM-DD'),
             to_char(k.last_request, 'YYYY-MM-DD HH24:MI'), k.expires_at < now() at time zone 'utc'
           from apikey k where k.reference_id = $1
             and case when k.metadata like '{%' then k.metadata::jsonb ->> 'organizationId' end = $2
           order by k.created_at desc"#,
    )
    .bind(&actor.id)
    .bind(&actor.org_id)
    .fetch_all(&app.pool)
    .await?;
    Ok(ui::page(
        actor,
        "API keys",
        html! {
            p { a href="/account" { "Your account" } }
            @if let Some(key) = new {
                section role="status" {
                    p { strong { "Your new key. Copy it now, because it is not shown again." } }
                    p { code { (key) } }
                }
            }
            @if rows.is_empty() { p.muted { "No keys yet." } } @else {
                (ui::table(&["Name", "Starts with", "Last used (UTC)", "Expires", ""], html! {
                    @for r in &rows {
                        @let name: String = r.get(1);
                        tr {
                            td { (name) }
                            td { code { (r.get::<String, _>(2)) } }
                            td { (r.get::<Option<String>, _>(4).unwrap_or_else(|| "Never".into())) }
                            td { (r.get::<Option<String>, _>(3).unwrap_or_else(|| "Never".into()))
                                @if r.get::<Option<bool>, _>(5) == Some(true) { " " (ui::badge("expired")) } }
                            td { (ui::action("/account/api-keys/delete", "Delete", Some(&format!("Delete the key {name}? Programs that use it stop working.")), &[("id", r.get(0))])) }
                        }
                    }
                }))
            }
            h2 { "New key" }
            @if !actor.may("api") { p { (NO_API) } } @else {
            p.muted { "A key works for this organization only and can do what you can do in it." }
            form method="post" action="/account/api-keys" {
                label { "Name" input name="name" required maxlength="32" placeholder="GitHub Actions"; }
                label { "Expires" select name="days" {
                    @for (value, text) in [("90", "In 90 days"), ("30", "In 30 days"), ("365", "In a year"), ("0", "Never")] {
                        option value=(value) { (text) }
                    }
                } }
                button { "Create key" }
            }
            (api::reference())
            }
        },
    ))
}

pub async fn list(State(app): State<App>, actor: Actor) -> AppResult<Html> {
    page(&app, &actor, None).await
}

#[derive(Deserialize)]
pub struct KeyInput {
    name: String,
    days: i32,
}

pub async fn create(
    State(app): State<App>,
    actor: Actor,
    Form(i): Form<KeyInput>,
) -> AppResult<Html> {
    let key = make(&app, &actor, &i).await?;
    page(&app, &actor, Some(&key)).await
}

pub async fn make(app: &App, actor: &Actor, i: &KeyInput) -> AppResult<String> {
    if !actor.may("api") {
        return Err(AppError::Forbidden(NO_API));
    }
    let name = i.name.trim();
    if name.is_empty() || name.chars().count() > 32 {
        return bad("Enter a name of at most 32 characters.");
    }
    if !(0..=3650).contains(&i.days) {
        return bad("Choose when the key expires.");
    }
    let key = random(64);
    sqlx::query(
        "insert into apikey (id, name, start, key, reference_id, enabled, rate_limit_enabled, request_count,
           expires_at, created_at, updated_at, metadata)
         values ($1, $2, $3, $4, $5, true, false, 0,
           case when $6 > 0 then now() at time zone 'utc' + $6 * interval '1 day' end,
           now() at time zone 'utc', now() at time zone 'utc', $7)",
    )
    .bind(random(32))
    .bind(name)
    .bind(&key[..6])
    .bind(hash(&key))
    .bind(&actor.id)
    .bind(i.days)
    .bind(json!({"organizationId": actor.org_id}).to_string())
    .execute(&app.pool)
    .await?;
    Ok(key)
}

#[derive(Deserialize)]
pub struct IdInput {
    id: String,
}

pub async fn delete(
    State(app): State<App>,
    actor: Actor,
    Form(i): Form<IdInput>,
) -> AppResult<Redirect> {
    sqlx::query("delete from apikey where id = $1 and reference_id = $2")
        .bind(&i.id)
        .bind(&actor.id)
        .execute(&app.pool)
        .await?;
    Ok(Redirect::to("/account/api-keys"))
}

#[cfg(test)]
mod tests {
    #[test]
    fn hashes_match_better_auth() {
        assert_eq!(
            super::hash("abc"),
            "ungWv48Bz-pBQUDeXa4iI7ADYaOWF3qctBD_YfIAFa0"
        );
    }
}
