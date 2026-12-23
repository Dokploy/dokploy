//! Two-factor sign-in with an authenticator app, stored the way better-auth stores it.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use anyhow::Context;
use axum::Form;
use axum::extract::State;
use axum::http::{HeaderMap, StatusCode, header};
use axum::response::{IntoResponse, Redirect, Response};
use data_encoding::BASE32_NOPAD;
use hmac::{Hmac, Mac};
use maud::{Html, html};
use qrcode::QrCode;
use qrcode::render::svg;
use serde::Deserialize;
use sha1::Sha1;
use sqlx::Row;

use crate::access::Actor;
use crate::auth::{self, confirm_password, cookie, set_cookie};
use crate::error::{AppResult, bad};
use crate::util::random;
use crate::{App, crypto, ui};

const COOKIE: &str = "opendeploy_2fa";
const CHALLENGE_SECONDS: u32 = 600;
const TRIES: u32 = 5;
const STEP: i64 = 30;

struct Challenge {
    user: String,
    next: String,
    started: Instant,
    tries: u32,
}

/// Sign-ins that passed the password and still need a code, and the last code each account used.
#[derive(Clone, Default)]
pub struct Pending {
    challenges: Arc<Mutex<HashMap<String, Challenge>>>,
    used: Arc<Mutex<HashMap<String, i64>>>,
}

impl Pending {
    fn add(&self, user: String, next: String) -> String {
        let token = random(48);
        let mut map = self.challenges.lock().unwrap();
        map.retain(|_, c| c.started.elapsed() < Duration::from_secs(CHALLENGE_SECONDS.into()));
        map.insert(
            token.clone(),
            Challenge {
                user,
                next,
                started: Instant::now(),
                tries: 0,
            },
        );
        token
    }

    /// Counts one try and returns the account, or nothing when the sign-in must start again.
    fn try_once(&self, token: &str) -> Option<(String, String)> {
        let mut map = self.challenges.lock().unwrap();
        let c = map.get_mut(token)?;
        if c.tries >= TRIES || c.started.elapsed() >= Duration::from_secs(CHALLENGE_SECONDS.into())
        {
            map.remove(token);
            return None;
        }
        c.tries += 1;
        Some((c.user.clone(), c.next.clone()))
    }

    fn finish(&self, token: &str) -> bool {
        self.challenges.lock().unwrap().remove(token).is_some()
    }

    /// Refuses a code that was already used, so one seen over a shoulder is worth nothing.
    fn first_use(&self, user: &str, step: i64) -> bool {
        let mut used = self.used.lock().unwrap();
        if used.get(user).is_some_and(|last| *last >= step) {
            return false;
        }
        used.insert(user.into(), step);
        true
    }
}

pub(crate) fn code_at(secret: &str, step: i64) -> String {
    let mut mac =
        <Hmac<Sha1> as Mac>::new_from_slice(secret.as_bytes()).expect("any key length works");
    mac.update(&step.to_be_bytes());
    let hash = mac.finalize().into_bytes();
    let at = usize::from(hash[19] & 15);
    let number = u32::from_be_bytes(hash[at..at + 4].try_into().expect("four bytes")) & 0x7fff_ffff;
    format!("{:06}", number % 1_000_000)
}

/// The time step a code belongs to. One step of clock difference is accepted on either side.
fn matching_step(secret: &str, code: &str, now: i64) -> Option<i64> {
    let step = now / STEP;
    [step, step - 1, step + 1]
        .into_iter()
        .find(|s| code_at(secret, *s) == code)
}

fn encode(text: &str) -> String {
    text.bytes()
        .map(|b| match b {
            b'a'..=b'z' | b'A'..=b'Z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                (b as char).to_string()
            }
            _ => format!("%{b:02X}"),
        })
        .collect()
}

pub fn challenge(app: &App, headers: &HeaderMap, user: String, next: String) -> Response {
    let token = app.two_factor.add(user, next);
    let cookie = set_cookie(headers, COOKIE, &token, CHALLENGE_SECONDS);
    ([(header::SET_COOKIE, cookie)], Redirect::to("/login/code")).into_response()
}

fn code_page(error: Option<&str>) -> Html {
    ui::bare_page(
        "Enter your code",
        html! {
            @if let Some(e) = error { p.error role="alert" { (e) } }
            form method="post" action="/login/code" {
                label { "Code from your authenticator app, or a backup code"
                    input name="code" required autofocus autocomplete="one-time-code" autocapitalize="off" maxlength="20"; }
                button { "Sign in" }
            }
            p { a href="/login" { "Start again" } }
        },
    )
}

pub async fn code_form() -> Html {
    code_page(None)
}

#[derive(Deserialize)]
pub struct CodeInput {
    code: String,
}

enum Check {
    Good,
    Wrong,
    Locked,
    NotSetUp,
}

async fn check(app: &App, user: &str, code: &str) -> AppResult<Check> {
    let mut tx = app.pool.begin().await?;
    let row = sqlx::query(
        "select id, secret, backup_codes, coalesce(locked_until > now() at time zone 'utc', false)
         from two_factor where user_id = $1 and verified for update",
    )
    .bind(user)
    .fetch_optional(&mut *tx)
    .await?;
    let Some(row) = row else {
        return Ok(Check::NotSetUp);
    };
    if row.get(3) {
        return Ok(Check::Locked);
    }
    let id: String = row.get(0);
    let typed: String = code.chars().filter(|c| !c.is_whitespace()).collect();
    let good = if typed.len() == 6 && typed.bytes().all(|b| b.is_ascii_digit()) {
        let secret = crypto::unseal(row.get(1))?;
        matching_step(&secret, &typed, chrono::Utc::now().timestamp())
            .is_some_and(|step| app.two_factor.first_use(user, step))
    } else {
        let mut codes: Vec<String> = serde_json::from_str(&crypto::unseal(row.get(2))?)
            .context("backup codes are damaged")?;
        let before = codes.len();
        codes.retain(|c| *c != typed);
        if codes.len() < before {
            sqlx::query("update two_factor set backup_codes = $1 where id = $2")
                .bind(seal_codes(&codes))
                .bind(&id)
                .execute(&mut *tx)
                .await?;
        }
        codes.len() < before
    };
    if good {
        sqlx::query(
            "update two_factor set failed_verification_count = 0, locked_until = null where id = $1",
        )
        .bind(&id)
        .execute(&mut *tx)
        .await?;
    } else {
        sqlx::query(
            "update two_factor set
               failed_verification_count = case when failed_verification_count >= 9 then 0 else failed_verification_count + 1 end,
               locked_until = case when failed_verification_count >= 9 then now() at time zone 'utc' + interval '15 minutes' end
             where id = $1",
        )
        .bind(&id)
        .execute(&mut *tx)
        .await?;
    }
    tx.commit().await?;
    Ok(if good { Check::Good } else { Check::Wrong })
}

pub async fn require_fresh(app: &App, actor: &Actor, code: &str) -> AppResult<()> {
    if !is_on(app, actor).await? {
        return bad("Enable two-factor authentication in Account first.");
    }
    if code.len() != 6 || !code.bytes().all(|c| c.is_ascii_digit()) {
        return bad("Enter the six digits from your authenticator.");
    }
    match check(app, &actor.id, code).await? {
        Check::Good => Ok(()),
        Check::Locked => bad("Too many attempts. Try again in 15 minutes."),
        _ => bad("Use a new authenticator code. Each code can be used once."),
    }
}

pub async fn check_code(
    State(app): State<App>,
    headers: HeaderMap,
    Form(input): Form<CodeInput>,
) -> AppResult<Response> {
    let token = cookie(&headers, COOKIE).unwrap_or_default();
    let Some((user, next)) = app.two_factor.try_once(&token) else {
        return Ok(Redirect::to("/login").into_response());
    };
    let error = match check(&app, &user, &input.code).await? {
        Check::Good if app.two_factor.finish(&token) => {
            return auth::start_session(&app, &headers, &user, &next).await;
        }
        Check::Good => return Ok(Redirect::to("/login").into_response()),
        Check::Wrong => "That code is wrong or was already used.",
        Check::Locked => "Too many wrong codes for this account. Try again in 15 minutes.",
        Check::NotSetUp => {
            "Two-factor sign-in was never finished for this account. Reset it on the server with: opendeploy reset-2fa EMAIL"
        }
    };
    Ok((StatusCode::UNAUTHORIZED, code_page(Some(error))).into_response())
}

fn new_backup_codes() -> Vec<String> {
    (0..10)
        .map(|_| format!("{}-{}", random(5), random(5)))
        .collect()
}

fn seal_codes(codes: &[String]) -> String {
    crypto::seal(&serde_json::json!(codes).to_string())
}

fn code_list(codes: &[String]) -> Html {
    html! {
        h2 { "Backup codes" }
        p { "Each code signs you in once if you lose your phone. Keep them somewhere safe. They are not shown again." }
        pre.log { (codes.join("\n")) }
    }
}

pub async fn section(app: &App, actor: &Actor) -> AppResult<Html> {
    let on: bool = sqlx::query_scalar(r#"select two_factor_enabled from "user" where id = $1"#)
        .bind(&actor.id)
        .fetch_one(&app.pool)
        .await?;
    let password = || html! { label { "Current password" input name="password" type="password" required autocomplete="current-password"; } };
    Ok(html! {
        h2 { "Two-factor sign-in" }
        @if on {
            p { (ui::badge("active")) " Signing in needs a code from your authenticator app." }
            form method="post" action="/account/two-factor/codes" { (password()) button { "Make new backup codes" } }
            form method="post" action="/account/two-factor/disable" { (password()) button.quiet.danger { "Turn off" } }
        } @else {
            p.muted { "Ask for a code from an authenticator app each time you sign in." }
            form method="post" action="/account/two-factor" { (password()) button { "Turn on" } }
        }
    })
}

#[derive(Deserialize)]
pub struct PasswordInput {
    password: String,
}

fn setup_page(actor: &Actor, secret: &str, error: Option<&str>, codes: Html) -> AppResult<Html> {
    let key = BASE32_NOPAD.encode(secret.as_bytes());
    let url = format!(
        "otpauth://totp/OpenDeploy:{}?secret={key}&issuer=OpenDeploy&digits=6&period=30",
        encode(&actor.email)
    );
    let image = QrCode::new(url)
        .context("could not draw the QR code")?
        .render::<svg::Color>()
        .min_dimensions(220, 220)
        .build();
    let image = Html::from_already_escaped(image[image.find("<svg").unwrap_or(0)..].to_string());
    Ok(ui::page(
        actor,
        "Turn on two-factor sign-in",
        html! {
            @if let Some(e) = error { p.error role="alert" { (e) } }
            p { "Scan this with your authenticator app, or type the key into it." }
            div.qr { (image) }
            p { code { (key) } }
            (codes)
            form method="post" action="/account/two-factor/confirm" {
                label { "Code shown in the app" input name="code" required inputmode="numeric" autocomplete="one-time-code" maxlength="10"; }
                button { "Finish" }
            }
        },
    ))
}

pub async fn is_on(app: &App, actor: &Actor) -> AppResult<bool> {
    Ok(
        sqlx::query_scalar(r#"select two_factor_enabled from "user" where id = $1"#)
            .bind(&actor.id)
            .fetch_one(&app.pool)
            .await?,
    )
}

pub async fn begin(
    State(app): State<App>,
    actor: Actor,
    Form(input): Form<PasswordInput>,
) -> AppResult<Html> {
    confirm_password(&app, &actor, input.password).await?;
    if is_on(&app, &actor).await? {
        return bad("Two-factor sign-in is already on.");
    }
    let (secret, codes) = (random(32), new_backup_codes());
    let mut tx = app.pool.begin().await?;
    sqlx::query("delete from two_factor where user_id = $1")
        .bind(&actor.id)
        .execute(&mut *tx)
        .await?;
    sqlx::query(
        "insert into two_factor (id, secret, backup_codes, user_id, verified) values ($1, $2, $3, $4, false)",
    )
    .bind(random(32))
    .bind(crypto::seal(&secret))
    .bind(seal_codes(&codes))
    .bind(&actor.id)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    setup_page(&actor, &secret, None, code_list(&codes))
}

pub async fn confirm(
    State(app): State<App>,
    actor: Actor,
    Form(input): Form<CodeInput>,
) -> AppResult<Response> {
    let sealed: Option<String> =
        sqlx::query_scalar("select secret from two_factor where user_id = $1 and not verified")
            .bind(&actor.id)
            .fetch_optional(&app.pool)
            .await?;
    let Some(sealed) = sealed else {
        return bad("Start again from your account page.");
    };
    let secret = crypto::unseal(&sealed)?;
    let code: String = input.code.chars().filter(|c| !c.is_whitespace()).collect();
    let step = matching_step(&secret, &code, chrono::Utc::now().timestamp());
    if !step.is_some_and(|s| app.two_factor.first_use(&actor.id, s)) {
        let error = "That code is wrong. Check that the clock of your phone is right.";
        let kept = html! { p.muted { "Your backup codes stay the same as on the previous page." } };
        return Ok(setup_page(&actor, &secret, Some(error), kept)?.into_response());
    }
    let mut tx = app.pool.begin().await?;
    let done =
        sqlx::query("update two_factor set verified = true where user_id = $1 and secret = $2")
            .bind(&actor.id)
            .bind(&sealed)
            .execute(&mut *tx)
            .await?;
    if done.rows_affected() != 1 {
        return bad("Start again from your account page.");
    }
    sqlx::query(r#"update "user" set two_factor_enabled = true where id = $1"#)
        .bind(&actor.id)
        .execute(&mut *tx)
        .await?;
    sqlx::query("delete from session where user_id = $1 and token <> $2")
        .bind(&actor.id)
        .bind(&actor.token)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(Redirect::to("/account").into_response())
}

pub async fn new_codes(
    State(app): State<App>,
    actor: Actor,
    Form(input): Form<PasswordInput>,
) -> AppResult<Html> {
    confirm_password(&app, &actor, input.password).await?;
    let codes = new_backup_codes();
    let changed =
        sqlx::query("update two_factor set backup_codes = $1 where user_id = $2 and verified")
            .bind(seal_codes(&codes))
            .bind(&actor.id)
            .execute(&app.pool)
            .await?;
    if changed.rows_affected() == 0 {
        return bad("Two-factor sign-in is not on.");
    }
    Ok(ui::page(
        &actor,
        "New backup codes",
        html! {
            (code_list(&codes))
            p { "The old codes no longer work." }
            p { a href="/account" { "Back to your account" } }
        },
    ))
}

pub async fn disable(
    State(app): State<App>,
    actor: Actor,
    Form(input): Form<PasswordInput>,
) -> AppResult<Redirect> {
    confirm_password(&app, &actor, input.password).await?;
    reset(&app.pool, &actor.id).await?;
    Ok(Redirect::to("/account"))
}

pub async fn reset(pool: &sqlx::PgPool, user: &str) -> Result<(), sqlx::Error> {
    let mut tx = pool.begin().await?;
    sqlx::query(r#"update "user" set two_factor_enabled = false where id = $1"#)
        .bind(user)
        .execute(&mut *tx)
        .await?;
    sqlx::query("delete from two_factor where user_id = $1")
        .bind(user)
        .execute(&mut *tx)
        .await?;
    tx.commit().await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn codes_match_the_standard() {
        // RFC 6238, appendix B, cut to six digits.
        let secret = "12345678901234567890";
        assert_eq!(code_at(secret, 59 / 30), "287082");
        assert_eq!(code_at(secret, 1_111_111_109 / 30), "081804");
        assert_eq!(matching_step(secret, "287082", 59), Some(1));
        assert_eq!(matching_step(secret, "287082", 89), Some(1));
        assert_eq!(matching_step(secret, "287082", 120), None);
    }

    #[test]
    fn a_challenge_allows_few_tries_and_one_success() {
        let p = Pending::default();
        let token = p.add("u".into(), "/".into());
        for _ in 0..TRIES {
            assert!(p.try_once(&token).is_some());
        }
        assert!(p.try_once(&token).is_none());
        let token = p.add("u".into(), "/".into());
        assert!(p.finish(&token) && !p.finish(&token));
        assert!(p.first_use("u", 5) && !p.first_use("u", 5) && !p.first_use("u", 4));
    }
}
