use std::collections::HashMap;
use std::net::{IpAddr, SocketAddr};
use std::ops::Deref;
use std::sync::{Arc, LazyLock, Mutex};
use std::time::{Duration, Instant};

use anyhow::Context;
use axum::Form;
use axum::extract::{ConnectInfo, FromRequestParts, Request, State};
use axum::http::request::Parts;
use axum::http::{HeaderMap, HeaderValue, Method, StatusCode, header};
use axum::middleware::Next;
use axum::response::{IntoResponse, Redirect, Response};
use maud::html;
use serde::Deserialize;
use sqlx::Row;

use crate::error::{AppError, AppResult, bad};
use crate::util::{now_iso, random};
use crate::{App, ui};

const COOKIE: &str = "dokploy_rs_session";
const MAX_FAILURES: usize = 10;
const FAILURE_WINDOW: Duration = Duration::from_secs(15 * 60);

static DUMMY_HASH: LazyLock<String> =
    LazyLock::new(|| bcrypt::hash("no such account", 10).expect("bcrypt cost is valid"));

type Failures = HashMap<(IpAddr, String), Vec<Instant>>;

#[derive(Clone, Default)]
pub struct LoginLimiter(Arc<Mutex<Failures>>);

impl LoginLimiter {
    fn blocked(&self, key: &(IpAddr, String)) -> bool {
        let mut map = self.0.lock().unwrap();
        map.retain(|_, times| {
            times.retain(|t| t.elapsed() < FAILURE_WINDOW);
            !times.is_empty()
        });
        map.get(key).is_some_and(|t| t.len() >= MAX_FAILURES)
    }

    fn fail(&self, key: (IpAddr, String)) {
        self.0
            .lock()
            .unwrap()
            .entry(key)
            .or_default()
            .push(Instant::now());
    }

    fn clear(&self, key: &(IpAddr, String)) {
        self.0.lock().unwrap().remove(key);
    }
}

pub struct User {
    pub id: String,
    pub email: String,
    pub token: String,
    pub org_id: String,
    pub role: String,
    pub orgs: Vec<(String, String)>,
    /// Owner of the first organization. Only they may touch the machine Dokploy itself runs on,
    /// because any admin can create an organization and become its owner.
    pub instance_owner: bool,
}

/// A signed-in owner or admin of the active organization.
pub struct Admin(pub User);

impl Deref for Admin {
    type Target = User;
    fn deref(&self) -> &User {
        &self.0
    }
}

fn session_token(headers: &HeaderMap) -> Option<String> {
    headers
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|v| v.to_str().ok())
        .flat_map(|v| v.split(';'))
        .find_map(|c| c.trim().strip_prefix(COOKIE)?.strip_prefix('='))
        .map(str::to_string)
}

impl FromRequestParts<App> for User {
    type Rejection = AppError;

    async fn from_request_parts(parts: &mut Parts, app: &App) -> AppResult<Self> {
        let token = session_token(&parts.headers).ok_or(AppError::LoginRequired)?;
        let row = sqlx::query(
            r#"select u.id, u.email, s.active_organization_id
               from session s join "user" u on u.id = s.user_id
               where s.token = $1 and s.expires_at > (now() at time zone 'utc')
                 and coalesce(u.banned, false) = false"#,
        )
        .bind(&token)
        .fetch_optional(&app.pool)
        .await?
        .ok_or(AppError::LoginRequired)?;
        let id: String = row.get(0);
        let active: Option<String> = row.get(2);

        let memberships = sqlx::query(
            r#"select o.id, o.name, m.role from member m
               join organization o on o.id = m.organization_id
               where m.user_id = $1 order by m.is_default desc, m.created_at desc"#,
        )
        .bind(&id)
        .fetch_all(&app.pool)
        .await?;
        let current = memberships
            .iter()
            .find(|m| Some(m.get::<String, _>(0)) == active)
            .or(memberships.first())
            .ok_or(AppError::Forbidden(
                "Your account is not in any organization.",
            ))?;

        let first_owner: Option<String> =
            sqlx::query_scalar("select owner_id from organization order by created_at, id limit 1")
                .fetch_optional(&app.pool)
                .await?;
        Ok(User {
            email: row.get(1),
            token,
            org_id: current.get(0),
            role: current.get(2),
            orgs: memberships.iter().map(|m| (m.get(0), m.get(1))).collect(),
            instance_owner: first_owner.as_deref() == Some(id.as_str()),
            id,
        })
    }
}

impl FromRequestParts<App> for Admin {
    type Rejection = AppError;

    async fn from_request_parts(parts: &mut Parts, app: &App) -> AppResult<Self> {
        let user = User::from_request_parts(parts, app).await?;
        if user.role == "owner" || user.role == "admin" {
            Ok(Admin(user))
        } else {
            Err(AppError::Forbidden(
                "Only organization owners and admins can use this version. \
                 Per-member permissions are not available yet.",
            ))
        }
    }
}

pub fn same_origin(headers: &HeaderMap) -> bool {
    let text = |name: header::HeaderName| headers.get(name).and_then(|v| v.to_str().ok());
    let origin = text(header::ORIGIN)
        .and_then(|o| o.split_once("://"))
        .map(|(_, h)| h);
    origin.is_some() && origin == text(header::HOST)
}

/// Whether someone who opened a long-lived connection is still signed in with the same rights.
pub async fn still_admin(app: &App, admin: &Admin) -> AppResult<bool> {
    Ok(sqlx::query_scalar(
        r#"select exists (select 1 from session s join "user" u on u.id = s.user_id
             join member m on m.user_id = u.id and m.organization_id = $2 and m.role in ('owner', 'admin')
           where s.token = $1 and s.expires_at > (now() at time zone 'utc')
             and coalesce(u.banned, false) = false)"#,
    )
    .bind(&admin.token)
    .bind(&admin.org_id)
    .fetch_one(&app.pool)
    .await?)
}

/// Rejects cross-site form posts and adds security headers.
pub async fn guard(request: Request, next: Next) -> Response {
    if request.method() != Method::GET
        && request.method() != Method::HEAD
        && !same_origin(request.headers())
    {
        return (StatusCode::FORBIDDEN, "Cross-site request rejected").into_response();
    }
    let mut response = next.run(request).await;
    let headers = response.headers_mut();
    for (name, value) in [
        (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
        (header::REFERRER_POLICY, "same-origin"),
    ] {
        headers.insert(name, HeaderValue::from_static(value));
    }
    headers
        .entry(header::CONTENT_SECURITY_POLICY)
        .or_insert(HeaderValue::from_static(
            "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
        ));
    headers
        .entry(header::CACHE_CONTROL)
        .or_insert(HeaderValue::from_static("no-store"));
    response
}

async fn has_owner(app: &App) -> AppResult<bool> {
    Ok(
        sqlx::query_scalar("select exists(select 1 from member where role = 'owner')")
            .fetch_one(&app.pool)
            .await?,
    )
}

#[derive(Deserialize)]
pub struct SetupInput {
    name: String,
    email: String,
    password: String,
}

pub async fn setup_form(State(app): State<App>) -> AppResult<Response> {
    if has_owner(&app).await? {
        return Ok(Redirect::to("/login").into_response());
    }
    Ok(ui::bare_page(
        "Create the owner account",
        html! {
            form method="post" action="/setup" {
                label { "Name" input name="name" required autocomplete="name"; }
                label { "Email" input name="email" type="email" required autocomplete="username"; }
                label { "Password" input name="password" type="password" required minlength="8" autocomplete="new-password"; }
                button { "Create account" }
            }
        },
    )
    .into_response())
}

pub async fn setup(
    State(app): State<App>,
    headers: HeaderMap,
    Form(input): Form<SetupInput>,
) -> AppResult<Response> {
    let email = input.email.trim().to_lowercase();
    if !email.contains('@') || input.name.trim().is_empty() {
        return bad("Enter your name and a valid email address.");
    }
    if input.password.len() < 8 || input.password.len() > 72 {
        return bad("The password must be between 8 and 72 characters.");
    }
    let password = input.password;
    let hash = tokio::task::spawn_blocking(move || bcrypt::hash(password, 10))
        .await
        .context("hashing task failed")?
        .context("could not hash the password")?;

    let (user_id, org_id) = (random(32), random(21));
    let mut tx = app.pool.begin().await?;
    sqlx::query("select pg_advisory_xact_lock(724002)")
        .execute(&mut *tx)
        .await?;
    let taken: bool =
        sqlx::query_scalar("select exists(select 1 from member where role = 'owner')")
            .fetch_one(&mut *tx)
            .await?;
    if taken {
        return bad("The owner account already exists.");
    }
    sqlx::query(
        r#"insert into "user" (id, "firstName", "isRegistered", "expirationDate", "createdAt",
             email, email_verified, updated_at, created_at)
           values ($1, $2, true, $3, $3, $4, true, now() at time zone 'utc', now() at time zone 'utc')"#,
    )
    .bind(&user_id)
    .bind(input.name.trim())
    .bind(now_iso())
    .bind(&email)
    .execute(&mut *tx)
    .await?;
    sqlx::query(
        "insert into account (id, account_id, provider_id, user_id, password, created_at, updated_at)
         values ($1, $2, 'credential', $2, $3, now() at time zone 'utc', now() at time zone 'utc')",
    )
    .bind(random(32))
    .bind(&user_id)
    .bind(hash)
    .execute(&mut *tx)
    .await?;
    crate::orgs::insert(&mut tx, &org_id, "My Organization", &user_id, true).await?;
    tx.commit().await?;
    start_session(&app, &headers, &user_id).await
}

#[derive(Deserialize)]
pub struct LoginInput {
    email: String,
    password: String,
}

pub async fn login_form(State(app): State<App>) -> AppResult<Response> {
    if !has_owner(&app).await? {
        return Ok(Redirect::to("/setup").into_response());
    }
    Ok(login_page(None).into_response())
}

fn login_page(error: Option<&str>) -> maud::Html {
    ui::bare_page(
        "Sign in",
        html! {
            @if let Some(e) = error { p.error role="alert" { (e) } }
            form method="post" action="/login" {
                label { "Email" input name="email" type="email" required autocomplete="username"; }
                label { "Password" input name="password" type="password" required autocomplete="current-password"; }
                button { "Sign in" }
            }
        },
    )
}

/// Behind Traefik every visitor arrives from a Docker address, so the limiter would treat them as
/// one. The last forwarded address is the one Traefik itself added.
fn client_ip(peer: IpAddr, headers: &HeaderMap) -> IpAddr {
    let proxied = match peer {
        IpAddr::V4(ip) => ip.is_private() || ip.is_loopback(),
        IpAddr::V6(ip) => ip.is_unique_local() || ip.is_loopback(),
    };
    headers
        .get_all("x-forwarded-for")
        .iter()
        .next_back()
        .filter(|_| proxied)
        .and_then(|v| v.to_str().ok()?.rsplit(',').next()?.trim().parse().ok())
        .unwrap_or(peer)
}

pub async fn login(
    State(app): State<App>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Form(input): Form<LoginInput>,
) -> AppResult<Response> {
    let email = input.email.trim().to_lowercase();
    let key = (client_ip(peer.ip(), &headers), email.clone());
    if app.logins.blocked(&key) {
        return Ok((
            StatusCode::TOO_MANY_REQUESTS,
            login_page(Some("Too many failed attempts. Try again in 15 minutes.")),
        )
            .into_response());
    }
    let row = sqlx::query(
        r#"select u.id, a.password, coalesce(u.two_factor_enabled, false)
           from "user" u join account a on a.user_id = u.id and a.provider_id = 'credential'
           where lower(u.email) = $1 and a.password is not null"#,
    )
    .bind(&email)
    .fetch_optional(&app.pool)
    .await?;
    // Unknown addresses still pay for one bcrypt check, so timing does not reveal them.
    let hash = row
        .as_ref()
        .map_or_else(|| DUMMY_HASH.clone(), |r| r.get(1));
    let password = input.password;
    let valid =
        tokio::task::spawn_blocking(move || bcrypt::verify(password, &hash).unwrap_or(false))
            .await
            .context("password check failed")?;
    let Some(row) = row.filter(|_| valid) else {
        app.logins.fail(key);
        return Ok((
            StatusCode::UNAUTHORIZED,
            login_page(Some("The email or password is wrong.")),
        )
            .into_response());
    };
    app.logins.clear(&key);
    if row.get::<bool, _>(2) {
        return Err(AppError::Forbidden(
            "This account uses two-factor authentication, which this version cannot check yet, \
             so it cannot sign in here.",
        ));
    }
    start_session(&app, &headers, row.get(0)).await
}

async fn start_session(app: &App, headers: &HeaderMap, user_id: &str) -> AppResult<Response> {
    let token = random(48);
    sqlx::query(
        "insert into session (id, token, user_id, user_agent, expires_at, created_at, updated_at, active_organization_id)
         values ($1, $2, $3, $4, now() at time zone 'utc' + interval '3 days',
                 now() at time zone 'utc', now() at time zone 'utc',
                 (select organization_id from member where user_id = $3
                  order by is_default desc, created_at desc limit 1))",
    )
    .bind(random(32))
    .bind(&token)
    .bind(user_id)
    .bind(headers.get(header::USER_AGENT).and_then(|v| v.to_str().ok()))
    .execute(&app.pool)
    .await?;
    let https = headers
        .get("x-forwarded-proto")
        .is_some_and(|v| v.as_bytes() == b"https");
    let cookie = format!(
        "{COOKIE}={token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=259200{}",
        if https { "; Secure" } else { "" }
    );
    Ok(([(header::SET_COOKIE, cookie)], Redirect::to("/servers")).into_response())
}

pub async fn logout(State(app): State<App>, user: User) -> AppResult<Response> {
    sqlx::query("delete from session where token = $1")
        .bind(&user.token)
        .execute(&app.pool)
        .await?;
    let cookie = format!("{COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0");
    Ok(([(header::SET_COOKIE, cookie)], Redirect::to("/login")).into_response())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn forwarded_addresses_count_only_from_a_proxy() {
        let mut headers = HeaderMap::new();
        headers.insert("x-forwarded-for", "1.1.1.1, 203.0.113.9".parse().unwrap());
        let ip = |s: &str| s.parse::<IpAddr>().unwrap();
        assert_eq!(client_ip(ip("172.18.0.2"), &headers), ip("203.0.113.9"));
        assert_eq!(client_ip(ip("198.51.100.4"), &headers), ip("198.51.100.4"));
        assert_eq!(
            client_ip(ip("172.18.0.2"), &HeaderMap::new()),
            ip("172.18.0.2")
        );
    }
}
