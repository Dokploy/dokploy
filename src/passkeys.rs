//! Sign-in with passkeys (WebAuthn), stored the way better-auth stores them.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use anyhow::Context;
use axum::extract::State;
use axum::http::{HeaderMap, StatusCode, header};
use axum::response::{IntoResponse, Redirect, Response};
use axum::{Form, Json};
use data_encoding::{BASE64, BASE64URL_NOPAD};
use maud::{Html, html};
use rand::Rng;
use ring::signature::{self, RsaPublicKeyComponents, UnparsedPublicKey};
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use sqlx::Row;

use crate::access::Actor;
use crate::auth::{self, confirm_password, cookie, set_cookie};
use crate::error::{AppError, AppResult, bad};
use crate::orgs::clean_name;
use crate::util::random;
use crate::{App, jobs, two_factor, ui};

const COOKIE: &str = "opendeploy_passkey";
const SECONDS: u32 = 300;
/// Enough for every honest visitor, while requests without end cannot fill the memory.
const MOST_WAITING: usize = 10_000;

const PRESENT: u8 = 1;
const VERIFIED: u8 = 4;
const MAY_SYNC: u8 = 8;
const SYNCED: u8 = 16;
const HAS_KEY: u8 = 64;

struct Waiting {
    challenge: String,
    /// The account and the name of the new passkey. Nothing for a sign-in.
    adding: Option<(String, String)>,
    started: Instant,
}

/// Challenges that a browser was asked to sign.
#[derive(Clone, Default)]
pub struct Challenges(Arc<Mutex<HashMap<String, Waiting>>>);

impl Challenges {
    fn add(&self, adding: Option<(String, String)>) -> AppResult<(String, String)> {
        let mut bytes = [0u8; 32];
        rand::rng().fill_bytes(&mut bytes);
        let (token, challenge) = (random(48), BASE64URL_NOPAD.encode(&bytes));
        let mut map = self.0.lock().unwrap();
        map.retain(|_, w| w.started.elapsed() < Duration::from_secs(SECONDS.into()));
        if map.len() >= MOST_WAITING {
            return bad("Too many people are signing in right now. Try again in a few minutes.");
        }
        let waiting = Waiting {
            challenge: challenge.clone(),
            adding,
            started: Instant::now(),
        };
        map.insert(token.clone(), waiting);
        Ok((token, challenge))
    }

    fn take(&self, headers: &HeaderMap) -> AppResult<Waiting> {
        let token = cookie(headers, COOKIE).unwrap_or_default();
        let found = self.0.lock().unwrap().remove(&token);
        found
            .filter(|w| w.started.elapsed() < Duration::from_secs(SECONDS.into()))
            .ok_or_else(|| AppError::BadRequest("That took too long. Try again.".into()))
    }
}

/// The parts of CBOR that authenticators use.
#[derive(Debug, PartialEq)]
enum Cbor {
    Int(i64),
    Bytes(Vec<u8>),
    Text(String),
    List(Vec<Cbor>),
    Map(Vec<(Cbor, Cbor)>),
    Other,
}

impl Cbor {
    fn read(data: &mut &[u8], depth: u8) -> Option<Self> {
        let (first, rest) = data.split_first()?;
        *data = rest;
        let (major, info) = (first >> 5, first & 31);
        let size = match info {
            0..=23 => 0,
            24..=27 => 1usize << (info - 24),
            _ => return None,
        };
        let number = if size == 0 {
            u64::from(info)
        } else {
            let bytes = take(data, size)?;
            bytes.iter().fold(0, |n, b| n << 8 | u64::from(*b))
        };
        if depth == 0 {
            return None;
        }
        let count = usize::try_from(number).ok()?;
        Some(match major {
            0 => Self::Int(i64::try_from(number).ok()?),
            1 => Self::Int(-1 - i64::try_from(number).ok()?),
            2 => Self::Bytes(take(data, count)?.to_vec()),
            3 => Self::Text(String::from_utf8(take(data, count)?.to_vec()).ok()?),
            4 => Self::List(
                (0..count)
                    .map(|_| Self::read(data, depth - 1))
                    .collect::<Option<_>>()?,
            ),
            5 => Self::Map(
                (0..count)
                    .map(|_| Some((Self::read(data, depth - 1)?, Self::read(data, depth - 1)?)))
                    .collect::<Option<_>>()?,
            ),
            6 => return Self::read(data, depth - 1),
            _ => Self::Other,
        })
    }

    fn parse(mut data: &[u8]) -> Option<Self> {
        Self::read(&mut data, 8)
    }

    fn get(&self, key: &Cbor) -> Option<&Cbor> {
        match self {
            Self::Map(entries) => entries.iter().find(|(k, _)| k == key).map(|(_, v)| v),
            _ => None,
        }
    }

    fn int(&self, key: i64) -> Option<i64> {
        match self.get(&Self::Int(key))? {
            Self::Int(n) => Some(*n),
            _ => None,
        }
    }

    fn bytes(&self, key: &Cbor) -> Option<&[u8]> {
        match self.get(key)? {
            Self::Bytes(b) => Some(b),
            _ => None,
        }
    }
}

fn take<'a>(data: &mut &'a [u8], count: usize) -> Option<&'a [u8]> {
    if data.len() < count {
        return None;
    }
    let (now, rest) = data.split_at(count);
    *data = rest;
    Some(now)
}

/// Checks a signature with a COSE key. `None` when the key is of a kind that was not asked for.
fn verify(key: &[u8], message: &[u8], signature: &[u8]) -> Option<bool> {
    let key = Cbor::parse(key)?;
    let part = |n| key.bytes(&Cbor::Int(n));
    let good = match (key.int(1)?, key.int(3)?) {
        (2, -7) if key.int(-1) == Some(1) => {
            let point = [&[4], part(-2)?, part(-3)?].concat();
            UnparsedPublicKey::new(&signature::ECDSA_P256_SHA256_ASN1, point)
                .verify(message, signature)
        }
        (1, -8) => {
            UnparsedPublicKey::new(&signature::ED25519, part(-2)?).verify(message, signature)
        }
        (3, -257) => {
            let (n, e) = (part(-1)?, part(-2)?);
            RsaPublicKeyComponents { n, e }.verify(
                &signature::RSA_PKCS1_2048_8192_SHA256,
                message,
                signature,
            )
        }
        _ => return None,
    };
    Some(good.is_ok())
}

/// What an authenticator says about itself, checked to be meant for this website.
struct Statement<'a> {
    flags: u8,
    counter: u32,
    rest: &'a [u8],
}

impl<'a> Statement<'a> {
    fn read(mut data: &'a [u8], site: &str) -> Option<Self> {
        let hash = take(&mut data, 32)?;
        let flags = take(&mut data, 1)?[0];
        let counter = u32::from_be_bytes(take(&mut data, 4)?.try_into().ok()?);
        (hash == &Sha256::digest(site)[..] && flags & PRESENT != 0).then_some(Self {
            flags,
            counter,
            rest: data,
        })
    }

    /// The id of the device model, of the credential, and its public key.
    fn key(&self) -> Option<(&'a [u8], &'a [u8], &'a [u8])> {
        if self.flags & HAS_KEY == 0 {
            return None;
        }
        let mut data = self.rest;
        let model = take(&mut data, 16)?;
        let length = u16::from_be_bytes(take(&mut data, 2)?.try_into().ok()?);
        let id = take(&mut data, length.into())?;
        let mut after = data;
        Cbor::read(&mut after, 8)?;
        Some((model, id, &data[..data.len() - after.len()]))
    }
}

/// The host name without its port, for which passkeys are made.
fn site(headers: &HeaderMap) -> AppResult<String> {
    let host = headers.get(header::HOST).and_then(|h| h.to_str().ok());
    let uri: Option<axum::http::uri::Authority> = host.and_then(|h| h.parse().ok());
    match uri {
        Some(uri) if !uri.host().is_empty() => Ok(uri.host().to_lowercase()),
        _ => bad("The address of this page is not known."),
    }
}

/// Whether the browser signed this challenge, on this website and for this purpose.
fn is_ours(client: &[u8], purpose: &str, challenge: &str, headers: &HeaderMap) -> bool {
    let data: Value = serde_json::from_slice(client).unwrap_or_default();
    let host = headers.get(header::HOST).and_then(|h| h.to_str().ok());
    let origin = data["origin"].as_str().and_then(|o| o.split_once("://"));
    data["type"] == purpose
        && data["challenge"] == challenge
        && data["crossOrigin"] != true
        && host.is_some()
        && origin.map(|(_, host)| host) == host
}

/// The scripts of the page show the message, so errors are not a page of their own here.
fn answer(result: AppResult<Response>) -> Response {
    result.unwrap_or_else(|e| {
        let error = Json(json!({"error": jobs::reason(&e)}));
        (StatusCode::BAD_REQUEST, error).into_response()
    })
}

fn ask(headers: &HeaderMap, token: &str, options: Value) -> Response {
    let cookie = set_cookie(headers, COOKIE, token, SECONDS);
    ([(header::SET_COOKIE, cookie)], Json(options)).into_response()
}

#[derive(Deserialize)]
pub struct NewInput {
    name: String,
    password: String,
}

pub async fn begin(
    State(app): State<App>,
    actor: Actor,
    headers: HeaderMap,
    Form(input): Form<NewInput>,
) -> Response {
    let work = async {
        let name = clean_name(&input.name)?;
        confirm_password(&app, &actor, input.password).await?;
        let known: Vec<String> =
            sqlx::query_scalar("select credential_id from passkey where user_id = $1")
                .bind(&actor.id)
                .fetch_all(&app.pool)
                .await?;
        let adding = Some((actor.id.clone(), name.into()));
        let (token, challenge) = app.passkeys.add(adding)?;
        let known: Vec<Value> = known
            .iter()
            .map(|id| json!({"type": "public-key", "id": id}))
            .collect();
        let kinds = [-7, -8, -257].map(|alg| json!({"type": "public-key", "alg": alg}));
        let options = json!({
            "challenge": challenge,
            "rp": {"id": site(&headers)?, "name": "OpenDeploy"},
            "user": {"id": BASE64URL_NOPAD.encode(actor.id.as_bytes()), "name": actor.email, "displayName": actor.email},
            "pubKeyCredParams": kinds,
            "timeout": SECONDS * 1000,
            "excludeCredentials": known,
            "authenticatorSelection": {"residentKey": "required", "requireResidentKey": true, "userVerification": "preferred"},
            "attestation": "none",
        });
        Ok(ask(&headers, &token, options))
    };
    answer(work.await)
}

fn decode(text: &str) -> AppResult<Vec<u8>> {
    BASE64URL_NOPAD
        .decode(text.trim_end_matches('=').as_bytes())
        .map_err(|_| AppError::BadRequest("The answer of the browser cannot be read.".into()))
}

#[derive(Deserialize)]
pub struct Created {
    client: String,
    attestation: String,
    #[serde(default)]
    transports: Vec<String>,
}

pub async fn finish(
    State(app): State<App>,
    actor: Actor,
    headers: HeaderMap,
    Json(input): Json<Created>,
) -> Response {
    let work = async {
        let waiting = app.passkeys.take(&headers)?;
        let Some((_, name)) = waiting.adding.filter(|(user, _)| *user == actor.id) else {
            return bad("Start again.");
        };
        let client = decode(&input.client)?;
        if !is_ours(&client, "webauthn.create", &waiting.challenge, &headers) {
            return bad("The answer of the browser does not belong to this page.");
        }
        let attestation = Cbor::parse(&decode(&input.attestation)?);
        let data = attestation
            .as_ref()
            .and_then(|a| a.bytes(&Cbor::Text("authData".into())));
        let site = site(&headers)?;
        let statement = data.and_then(|d| Statement::read(d, &site));
        let Some((s, (model, id, key))) = statement
            .and_then(|s| Some((s.key()?, s)))
            .map(|(k, s)| (s, k))
        else {
            return bad("The answer of the device cannot be read.");
        };
        if verify(key, b"", b"").is_none() {
            return bad("This device uses a kind of key that is not supported.");
        }
        let known = |t: &&String| {
            matches!(
                t.as_str(),
                "usb" | "nfc" | "ble" | "internal" | "hybrid" | "smart-card" | "cable"
            )
        };
        let transports: Vec<&str> = input
            .transports
            .iter()
            .filter(known)
            .map(String::as_str)
            .collect();
        let hex = hex::encode(model);
        let model = [
            &hex[..8],
            &hex[8..12],
            &hex[12..16],
            &hex[16..20],
            &hex[20..],
        ]
        .join("-");
        let added = sqlx::query(
            "insert into passkey (id, name, public_key, user_id, credential_id, counter, device_type, backed_up, transports, aaguid, created_at)
             select $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, now() at time zone 'utc'
             where not exists (select 1 from passkey where credential_id = $5)",
        )
        .bind(random(32))
        .bind(name)
        .bind(BASE64.encode(key))
        .bind(&actor.id)
        .bind(BASE64URL_NOPAD.encode(id))
        .bind(i32::try_from(s.counter).unwrap_or(i32::MAX))
        .bind(if s.flags & MAY_SYNC == 0 { "singleDevice" } else { "multiDevice" })
        .bind(s.flags & SYNCED != 0)
        .bind(transports.join(","))
        .bind(model)
        .execute(&app.pool)
        .await?;
        if added.rows_affected() == 0 {
            return bad("This passkey was already added.");
        }
        Ok(Json(json!({"next": "/account"})).into_response())
    };
    answer(work.await)
}

pub async fn ask_login(State(app): State<App>, headers: HeaderMap) -> Response {
    let work = async {
        let (token, challenge) = app.passkeys.add(None)?;
        let options = json!({
            "challenge": challenge, "rpId": site(&headers)?, "allowCredentials": [],
            "timeout": SECONDS * 1000, "userVerification": "preferred",
        });
        Ok(ask(&headers, &token, options))
    };
    answer(work.await)
}

#[derive(Deserialize)]
pub struct Signed {
    id: String,
    client: String,
    data: String,
    signature: String,
    #[serde(default)]
    invitation: String,
}

/// Either alphabet of base64, because better-auth has used both.
fn stored_key(text: &str) -> Option<Vec<u8>> {
    let text = text
        .trim_end_matches('=')
        .replace('+', "-")
        .replace('/', "_");
    BASE64URL_NOPAD.decode(text.as_bytes()).ok()
}

/// A device that counts its signatures never counts backwards, unless someone copied it.
fn counts_on(stored: i32, now: u32) -> bool {
    (stored <= 0 && now == 0) || i64::from(now) > i64::from(stored)
}

pub async fn login(
    State(app): State<App>,
    headers: HeaderMap,
    Json(input): Json<Signed>,
) -> Response {
    let work = async {
        let waiting = app.passkeys.take(&headers)?;
        if waiting.adding.is_some() {
            return bad("Start again.");
        }
        let (client, data) = (decode(&input.client)?, decode(&input.data)?);
        if !is_ours(&client, "webauthn.get", &waiting.challenge, &headers) {
            return bad("The answer of the browser does not belong to this page.");
        }
        let site = site(&headers)?;
        let Some(s) = Statement::read(&data, &site) else {
            return bad("The answer of the device does not belong to this page.");
        };
        let row = sqlx::query(
            r#"select p.id, p.public_key, p.counter, u.id, coalesce(u.two_factor_enabled, false)
               from passkey p join "user" u on u.id = p.user_id
               where p.credential_id = $1 and coalesce(u.banned, false) = false"#,
        )
        .bind(input.id.trim_end_matches('='))
        .fetch_optional(&app.pool)
        .await?;
        let Some(row) = row else {
            return bad(
                "This passkey is not known here. Sign in with your password and add it again.",
            );
        };
        let message = [data.as_slice(), &Sha256::digest(&client)].concat();
        let key = stored_key(row.get(1)).context("a stored passkey is damaged")?;
        if verify(&key, &message, &decode(&input.signature)?) != Some(true) {
            return bad("The signature of the passkey is wrong.");
        }
        let stored: i32 = row.get(2);
        if !counts_on(stored, s.counter) {
            return bad(
                "This passkey may have been copied, so it was refused. Sign in with your password and replace it.",
            );
        }
        sqlx::query("update passkey set counter = $1 where id = $2")
            .bind(i32::try_from(s.counter).unwrap_or(i32::MAX))
            .bind(row.get::<&str, _>(0))
            .execute(&app.pool)
            .await?;
        let (user, next): (String, _) = (row.get(3), auth::landing(&input.invitation));
        // Without a fingerprint, face or PIN, having the device is only one factor.
        let (next, response) = if row.get::<bool, _>(4) && s.flags & VERIFIED == 0 {
            (
                "/login/code".into(),
                two_factor::challenge(&app, &headers, user, next),
            )
        } else {
            let response = auth::start_session(&app, &headers, &user, &next).await?;
            (next, response)
        };
        // A redirect would be followed by the script and not by the page.
        let mut answer = Json(json!({"next": next})).into_response();
        for cookie in response.headers().get_all(header::SET_COOKIE) {
            answer
                .headers_mut()
                .append(header::SET_COOKIE, cookie.clone());
        }
        Ok(answer)
    };
    answer(work.await)
}

pub async fn section(app: &App, actor: &Actor) -> AppResult<Html> {
    let rows = sqlx::query(
        "select id, coalesce(name, 'Passkey'), device_type = 'multiDevice', coalesce(to_char(created_at, 'YYYY-MM-DD'), '')
         from passkey where user_id = $1 order by created_at desc",
    )
    .bind(&actor.id)
    .fetch_all(&app.pool)
    .await?;
    Ok(html! {
        h2 { "Passkeys" }
        p.muted { "Sign in with your fingerprint, face or security key instead of your password. A passkey works only at the address where you added it, and that address must use HTTPS." }
        @if !rows.is_empty() {
            (ui::table(&["Name", "Kind", "Added", ""], html! {
                @for r in &rows {
                    tr {
                        td { (r.get::<String, _>(1)) }
                        td { @if r.get::<bool, _>(2) { "Synchronized between devices" } @else { "One device" } }
                        td { (r.get::<String, _>(3)) }
                        td { (ui::action("/account/passkeys/delete", "Delete", Some("Delete this passkey? You can no longer sign in with it."), &[("id", r.get(0))])) }
                    }
                }
            }))
        }
        form method="post" action="/account/passkeys/start" data-passkey="add" {
            label { "Name" input name="name" required maxlength="100" placeholder="My phone" autocomplete="off"; }
            label { "Current password" input name="password" type="password" required autocomplete="current-password"; }
            p.error role="alert" hidden {}
            button { "Add a passkey" }
        }
    })
}

#[derive(Deserialize)]
pub struct IdInput {
    id: String,
}

pub async fn delete(
    State(app): State<App>,
    actor: Actor,
    Form(input): Form<IdInput>,
) -> AppResult<Redirect> {
    sqlx::query("delete from passkey where id = $1 and user_id = $2")
        .bind(&input.id)
        .bind(&actor.id)
        .execute(&app.pool)
        .await?;
    Ok(Redirect::to("/account"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use ring::rand::SystemRandom;
    use ring::signature::{ECDSA_P256_SHA256_ASN1_SIGNING, EcdsaKeyPair, KeyPair};

    #[test]
    fn reads_cbor() {
        let data = [0xa2, 0x01, 0x20, 0x61, b'a', 0x42, 1, 2];
        let map = Cbor::parse(&data).unwrap();
        assert_eq!(map.int(1), Some(-1));
        assert_eq!(map.bytes(&Cbor::Text("a".into())), Some(&[1u8, 2][..]));
        for broken in [
            &[0x42, 1][..],
            &[0xa1, 1],
            &[0x9b, 255, 255, 255, 255, 255, 255, 255, 255],
            &[0x81; 50],
            &[0x5f],
        ] {
            assert_eq!(Cbor::parse(broken), None, "{broken:?}");
        }
    }

    #[test]
    fn checks_signatures() {
        let random = SystemRandom::new();
        let kind = &ECDSA_P256_SHA256_ASN1_SIGNING;
        let pkcs8 = EcdsaKeyPair::generate_pkcs8(kind, &random).unwrap();
        let pair = EcdsaKeyPair::from_pkcs8(kind, pkcs8.as_ref(), &random).unwrap();
        let point = pair.public_key().as_ref();
        let mut key = vec![0xa5, 1, 2, 3, 0x26, 0x20, 1, 0x21, 0x58, 32];
        key.extend(&point[1..33]);
        key.extend([0x22, 0x58, 32]);
        key.extend(&point[33..]);
        let signature = pair.sign(&random, b"hello").unwrap();
        assert_eq!(verify(&key, b"hello", signature.as_ref()), Some(true));
        assert_eq!(verify(&key, b"other", signature.as_ref()), Some(false));
        key[4] = 0x27;
        assert_eq!(verify(&key, b"hello", signature.as_ref()), None);
    }

    #[test]
    fn answers_belong_to_the_page() {
        let mut headers = HeaderMap::new();
        headers.insert(header::HOST, "panel.example.com:3000".parse().unwrap());
        assert_eq!(site(&headers).unwrap(), "panel.example.com");
        let ok = |kind: &str, challenge: &str, origin: &str| {
            let data = json!({"type": kind, "challenge": challenge, "origin": origin}).to_string();
            is_ours(data.as_bytes(), "webauthn.get", "abc", &headers)
        };
        assert!(ok("webauthn.get", "abc", "https://panel.example.com:3000"));
        assert!(!ok(
            "webauthn.create",
            "abc",
            "https://panel.example.com:3000"
        ));
        assert!(!ok("webauthn.get", "abd", "https://panel.example.com:3000"));
        assert!(!ok(
            "webauthn.get",
            "abc",
            "https://panel.example.com.evil.test"
        ));
        assert!(counts_on(0, 0) && counts_on(0, 1) && counts_on(4, 5));
        assert!(!counts_on(5, 5) && !counts_on(5, 0));
    }
}
