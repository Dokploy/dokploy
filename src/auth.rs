use std::collections::HashMap;
use std::net::{IpAddr, SocketAddr};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::{Duration, Instant};

use anyhow::Context;
use axum::Form;
use axum::extract::{ConnectInfo, FromRequestParts, Query, Request, State};
use axum::http::request::Parts;
use axum::http::{HeaderMap, HeaderValue, Method, StatusCode, header};
use axum::middleware::Next;
use axum::response::{IntoResponse, Redirect, Response};
use maud::html;
use serde::Deserialize;
use sha2::{Digest, Sha256};
use sqlx::{PgConnection, Row};

use crate::access::Actor;
use crate::error::{AppError, AppResult, bad};
use crate::util::{is_docker_name, now_iso, random};
use crate::{App, two_factor, ui};

const COOKIE: &str = "opendeploy_session";
const MAX_FAILURES: usize = 10;
const FAILURE_WINDOW: Duration = Duration::from_secs(15 * 60);

static DUMMY_HASH: LazyLock<String> =
    LazyLock::new(|| bcrypt::hash("no such account", 10).expect("bcrypt cost is valid"));

/// Whoever knows this may create the owner account, once.
static SETUP_TOKEN: LazyLock<String> = LazyLock::new(|| {
    std::env::var("OPENDEPLOY_SETUP_TOKEN")
        .ok()
        .filter(|t| t.len() >= 32)
        .unwrap_or_else(|| random(48))
});

/// The page that creates the owner account, while there is none.
pub async fn setup_link(app: &App) -> AppResult<Option<String>> {
    Ok((!has_owner(app).await?).then(|| format!("/setup?token={}", *SETUP_TOKEN)))
}

type Failures = HashMap<(IpAddr, String), Vec<Instant>>;

#[derive(Clone, Default)]
pub struct LoginLimiter(Arc<Mutex<Failures>>);

impl LoginLimiter {
    pub(crate) fn ssh_attempt(&self, ip: IpAddr, user: &str) -> AppResult<()> {
        let by_host = (ip, "vps".to_owned());
        let by_user = (IpAddr::from([0; 4]), format!("vps:{user}"));
        if self.blocked(&by_host) || self.blocked(&by_user) {
            return bad("Too many VPS connections. Wait 15 minutes.");
        }
        self.fail(by_host);
        self.fail(by_user);
        Ok(())
    }

    pub(crate) fn ssh_look(&self, ip: IpAddr, user: &str) -> AppResult<()> {
        let key = (ip, format!("look:{user}"));
        if self.blocked(&key) {
            return bad("Too many attempts. Wait 15 minutes.");
        }
        self.fail(key);
        Ok(())
    }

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

/// Someone who is signed in, possibly without belonging to any organization.
pub struct Session {
    pub id: String,
    pub email: String,
    pub token: String,
}

#[derive(Clone, Default)]
pub struct User {
    pub id: String,
    pub email: String,
    pub token: String,
    pub org_id: String,
    pub role: String,
    pub orgs: Vec<(String, String)>,
    /// Whether this is the first organization or its owner. Others may be anybody, because any admin
    /// can create an organization and become its owner.
    pub first: bool,
    /// Whether the machine OpenDeploy itself runs on can be used.
    pub local: bool,
    /// The address of the page that was asked for.
    pub path: String,
}

fn session_token(headers: &HeaderMap) -> Option<String> {
    cookie(headers, COOKIE)
}

pub fn cookie(headers: &HeaderMap, name: &str) -> Option<String> {
    headers
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|v| v.to_str().ok())
        .flat_map(|v| v.split(';'))
        .find_map(|c| c.trim().strip_prefix(name)?.strip_prefix('='))
        .map(str::to_string)
}

impl FromRequestParts<App> for Session {
    type Rejection = AppError;

    async fn from_request_parts(parts: &mut Parts, app: &App) -> AppResult<Self> {
        let token = session_token(&parts.headers).ok_or(AppError::LoginRequired)?;
        let row = sqlx::query(
            r#"select u.id, u.email from session s join "user" u on u.id = s.user_id
               where s.token = $1 and s.expires_at > (now() at time zone 'utc')
                 and coalesce(u.banned, false) = false"#,
        )
        .bind(&token)
        .fetch_optional(&app.pool)
        .await?
        .ok_or(AppError::LoginRequired)?;
        Ok(Session {
            id: row.get(0),
            email: row.get(1),
            token,
        })
    }
}

impl FromRequestParts<App> for User {
    type Rejection = AppError;

    async fn from_request_parts(parts: &mut Parts, app: &App) -> AppResult<Self> {
        let session = Session::from_request_parts(parts, app).await?;
        let user = User::load(app, session, None).await?;
        Ok(User {
            path: parts.uri.path().into(),
            ..user
        })
    }
}

impl User {
    /// Loads the active organization, or the one in `only` for an API key, which is bound to it.
    pub async fn load(app: &App, session: Session, only: Option<&str>) -> AppResult<Self> {
        let memberships = sqlx::query(
            r#"select o.id, o.name, m.role from member m
               join organization o on o.id = m.organization_id
               where m.user_id = $1 and ($3::text is null or o.id = $3)
               order by o.id = (select active_organization_id from session where token = $2) desc nulls last,
                 m.is_default desc, m.created_at desc"#,
        )
        .bind(&session.id)
        .bind(&session.token)
        .bind(only)
        .fetch_all(&app.pool)
        .await?;
        let current = memberships.first().ok_or(AppError::Forbidden(
            "Your account is not in any organization. Open your invitation link to join one.",
        ))?;
        let org_id: String = current.get(0);

        let first =
            sqlx::query("select id, owner_id from organization order by created_at, id limit 1")
                .fetch_one(&app.pool)
                .await?;
        let mut orgs: Vec<(String, String)> =
            memberships.iter().map(|m| (m.get(0), m.get(1))).collect();
        orgs.sort_by(|a, b| a.1.cmp(&b.1));
        let first = first.get::<String, _>(0) == org_id || first.get::<String, _>(1) == session.id;
        Ok(User {
            first,
            local: first && crate::exec::has_machine(),
            role: current.get(2),
            orgs,
            org_id,
            id: session.id,
            email: session.email,
            token: session.token,
            path: String::new(),
        })
    }
}

pub fn same_origin(headers: &HeaderMap) -> bool {
    let text = |name: header::HeaderName| headers.get(name).and_then(|v| v.to_str().ok());
    let origin = text(header::ORIGIN)
        .and_then(|o| o.split_once("://"))
        .map(|(_, h)| h);
    origin.is_some() && origin == text(header::HOST)
}

/// Rejects cross-site form posts and adds security headers. Addresses under `/api/` never look at
/// cookies, so another site cannot use them in the name of someone who is signed in.
pub async fn guard(request: Request, next: Next) -> Response {
    if request.method() != Method::GET
        && request.method() != Method::HEAD
        && !request.uri().path().starts_with("/api/")
        && !same_origin(request.headers())
    {
        return (StatusCode::FORBIDDEN, "Cross-site request rejected").into_response();
    }
    let mut response = match *request.method() {
        Method::GET | Method::HEAD => crate::servers::looking(next.run(request)).await,
        _ => next.run(request).await,
    };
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

pub async fn hash_password(password: String) -> AppResult<String> {
    // bcrypt ignores everything after 72 bytes.
    if password.len() < 8 || password.len() > 72 {
        return bad("The password must be between 8 and 72 characters.");
    }
    Ok(
        tokio::task::spawn_blocking(move || bcrypt::hash(password, 10))
            .await
            .context("hashing task failed")?
            .context("could not hash the password")?,
    )
}

/// Asks for the password again before a change to the account itself.
pub async fn confirm_password(app: &App, user: &User, password: String) -> AppResult<()> {
    let key = (IpAddr::from([0; 4]), format!("account:{}", user.id));
    if app.logins.blocked(&key) {
        return bad("Too many failed attempts. Try again in 15 minutes.");
    }
    let hash: Option<String> = sqlx::query_scalar(
        "select password from account where user_id = $1 and provider_id = 'credential' and password is not null",
    )
    .bind(&user.id)
    .fetch_optional(&app.pool)
    .await?;
    let Some(hash) = hash else {
        return bad("This account has no password, so it cannot be changed here.");
    };
    let valid =
        tokio::task::spawn_blocking(move || bcrypt::verify(password, &hash).unwrap_or(false))
            .await
            .context("password check failed")?;
    if !valid {
        app.logins.fail(key);
        return bad("Your current password is wrong.");
    }
    app.logins.clear(&key);
    Ok(())
}

pub async fn insert_user(
    tx: &mut PgConnection,
    name: &str,
    email: &str,
    hash: String,
) -> AppResult<String> {
    let id = random(32);
    sqlx::query(
        r#"insert into "user" (id, "firstName", "isRegistered", "expirationDate", "createdAt",
             email, email_verified, updated_at, created_at)
           values ($1, $2, true, $3, $3, $4, true, now() at time zone 'utc', now() at time zone 'utc')"#,
    )
    .bind(&id)
    .bind(name)
    .bind(now_iso())
    .bind(email)
    .execute(&mut *tx)
    .await?;
    sqlx::query(
        "insert into account (id, account_id, provider_id, user_id, password, created_at, updated_at)
         values ($1, $2, 'credential', $2, $3, now() at time zone 'utc', now() at time zone 'utc')",
    )
    .bind(random(32))
    .bind(&id)
    .bind(hash)
    .execute(tx)
    .await?;
    Ok(id)
}

#[derive(Deserialize)]
pub struct SetupInput {
    name: String,
    email: String,
    password: String,
    setup_token: String,
}

fn setup_transport(peer: SocketAddr, headers: &HeaderMap) -> AppResult<()> {
    if crate::quick_connect::confidential(peer, headers) {
        return Ok(());
    }
    Err(AppError::Forbidden(
        "The owner account is created over HTTPS or on this machine itself. On a server, run ssh -L 3000:127.0.0.1:3000 root@ITS-ADDRESS on your computer, leave it open and use http://localhost:3000.",
    ))
}

#[derive(Default, Deserialize)]
pub struct SetupQuery {
    #[serde(default)]
    token: String,
}

pub async fn setup_form(
    State(app): State<App>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Query(query): Query<SetupQuery>,
) -> AppResult<Response> {
    if has_owner(&app).await? {
        return Ok(Redirect::to("/login").into_response());
    }
    setup_transport(peer, &headers)?;
    Ok(ui::bare_page(
        "Create the owner account",
        html! {
            form method="post" action="/setup" {
                @if query.token.is_empty() {
                    label { "Setup token" input name="setup_token" type="password" required autocomplete="off"; }
                    p.muted { "The installer printed a link that fills it in. It is also in /etc/opendeploy.env as OPENDEPLOY_SETUP_TOKEN." }
                } @else {
                    input type="hidden" name="setup_token" value=(query.token);
                }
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
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Form(input): Form<SetupInput>,
) -> AppResult<Response> {
    setup_transport(peer, &headers)?;
    if Sha256::digest(&input.setup_token) != Sha256::digest(&*SETUP_TOKEN) {
        return bad(
            "The setup token is wrong. Use the link that the installer printed, or OPENDEPLOY_SETUP_TOKEN from /etc/opendeploy.env.",
        );
    }
    let email = input.email.trim().to_lowercase();
    if !email.contains('@') || input.name.trim().is_empty() {
        return bad("Enter your name and a valid email address.");
    }
    let hash = hash_password(input.password).await?;
    let org_id = random(21);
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
    let user_id = insert_user(&mut tx, input.name.trim(), &email, hash).await?;
    crate::orgs::insert(&mut tx, &org_id, "My Organization", &user_id, true).await?;
    // The column defaults to on. Deleting images every night should be the owner's own choice.
    sqlx::query(r#"update "webServerSettings" set "enableDockerCleanup" = false"#)
        .execute(&mut *tx)
        .await?;
    sqlx::query(
        r#"insert into "webServerSettings" (id, "enableDockerCleanup")
           select $1, false where not exists (select 1 from "webServerSettings")"#,
    )
    .bind(random(21))
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    let owner = Actor {
        user: User {
            id: user_id.clone(),
            email,
            org_id,
            role: "owner".into(),
            first: true,
            local: true,
            ..Default::default()
        },
        limits: None,
    };
    if crate::exec::has_machine() && std::env::var("OPENDEPLOY_LEAVE_MACHINE").is_err() {
        tokio::spawn(crate::setup::first_steps(app.clone(), owner));
    }
    start_session(&app, &headers, &user_id, "/").await
}

#[derive(Deserialize)]
pub struct LoginInput {
    email: String,
    password: String,
    #[serde(default)]
    invitation: String,
}

#[derive(Deserialize)]
pub struct LoginQuery {
    #[serde(default)]
    invitation: String,
}

/// Where to go after signing in.
pub fn landing(invitation: &str) -> String {
    if is_docker_name(invitation) {
        format!("/invitation?token={invitation}")
    } else {
        "/".into()
    }
}

pub async fn login_form(
    State(app): State<App>,
    Query(q): Query<LoginQuery>,
) -> AppResult<Response> {
    if !has_owner(&app).await? {
        return Ok(Redirect::to("/setup").into_response());
    }
    Ok(login_page(None, &q.invitation).into_response())
}

fn login_page(error: Option<&str>, invitation: &str) -> maud::Html {
    ui::bare_page(
        "Sign in",
        html! {
            @if let Some(e) = error { p.error role="alert" { (e) } }
            form method="post" action="/login" {
                @if !invitation.is_empty() { input type="hidden" name="invitation" value=(invitation); }
                label { "Email" input name="email" type="email" required autocomplete="username"; }
                label { "Password" input name="password" type="password" required autocomplete="current-password"; }
                button { "Sign in" }
            }
            form method="post" action="/login/passkey/start" data-passkey="use" data-invitation=(invitation) hidden {
                p.error role="alert" hidden {}
                button.quiet { "Sign in with a passkey" }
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
            login_page(
                Some("Too many failed attempts. Try again in 15 minutes."),
                &input.invitation,
            ),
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
            login_page(Some("The email or password is wrong."), &input.invitation),
        )
            .into_response());
    };
    app.logins.clear(&key);
    let user_id: String = row.get(0);
    let next = landing(&input.invitation);
    if row.get::<bool, _>(2) {
        return Ok(two_factor::challenge(&app, &headers, user_id, next));
    }
    start_session(&app, &headers, &user_id, &next).await
}

pub fn set_cookie(headers: &HeaderMap, name: &str, value: &str, seconds: u32) -> String {
    let https = headers
        .get("x-forwarded-proto")
        .is_some_and(|v| v.as_bytes() == b"https");
    format!(
        "{name}={value}; Path=/; HttpOnly; SameSite=Lax; Max-Age={seconds}{}",
        if https { "; Secure" } else { "" }
    )
}

pub async fn start_session(
    app: &App,
    headers: &HeaderMap,
    user_id: &str,
    next: &str,
) -> AppResult<Response> {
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
    let cookie = set_cookie(headers, COOKIE, &token, 259_200);
    Ok(([(header::SET_COOKIE, cookie)], Redirect::to(next)).into_response())
}

pub async fn logout(State(app): State<App>, user: Session) -> AppResult<Response> {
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
