use crate::{quick_connect, two_factor};
use axum::Form;
use axum::extract::ConnectInfo;
use axum::response::Redirect;
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::net::SocketAddr;
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};

use axum::body::Bytes;
use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{Path, Query, State};
use axum::http::{HeaderMap, StatusCode, header};
use axum::response::{IntoResponse, Response};
use maud::html;
use serde::Deserialize;

use crate::access::{self, Actor};
use crate::auth;
use crate::error::{AppError, AppResult, bad};
use crate::exec::{Event, Feed, Session, as_root};
use crate::util::{is_docker_name, quote, random};
use crate::{App, servers, ui};

const RECHECK: Duration = Duration::from_secs(20);

pub async fn asset(Path(file): Path<String>) -> Response {
    let (kind, body) = match file.as_str() {
        "xterm.js" => ("text/javascript", include_str!("../assets/xterm/xterm.js")),
        "addon-fit.js" => (
            "text/javascript",
            include_str!("../assets/xterm/addon-fit.js"),
        ),
        "xterm.css" => ("text/css", include_str!("../assets/xterm/xterm.css")),
        _ => return StatusCode::NOT_FOUND.into_response(),
    };
    let headers = [
        (header::CONTENT_TYPE, kind),
        (header::CACHE_CONTROL, "public, max-age=31536000, immutable"),
    ];
    (headers, body).into_response()
}

pub async fn script() -> impl IntoResponse {
    (
        [(header::CONTENT_TYPE, "text/javascript")],
        include_str!("../assets/terminal.js"),
    )
}

#[derive(Deserialize)]
pub struct ShowQuery {
    #[serde(default)]
    container: String,
}

fn check_container(name: &str) -> AppResult<()> {
    if name.is_empty() || is_docker_name(name) {
        return Ok(());
    }
    bad("That is not a valid container.")
}

type Grants = HashMap<([u8; 32], String, String), Instant>;
static GRANTS: LazyLock<Mutex<Grants>> = LazyLock::new(Mutex::default);

fn grant(actor: &Actor, server: &str, issue: bool, consume: bool) -> bool {
    let mut grants = GRANTS.lock().unwrap();
    grants.retain(|_, when| when.elapsed() < Duration::from_secs(90));
    let key = (
        Sha256::digest(actor.token.as_bytes()).into(),
        actor.org_id.clone(),
        server.to_owned(),
    );
    if issue {
        grants.insert(key, Instant::now());
        true
    } else if consume {
        grants.remove(&key).is_some()
    } else {
        grants.contains_key(&key)
    }
}

pub async fn unlock(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Form(confirm): Form<quick_connect::Confirm>,
) -> AppResult<Redirect> {
    quick_connect::transport(peer, &headers)?;
    if !actor.is_admin() || !quick_connect::managed(&app, &actor, &id).await? {
        return Err(AppError::NotFound);
    }
    servers::open(&app, &actor, &id).await?;
    two_factor::require_fresh(&app, &actor, &confirm.code).await?;
    grant(&actor, &id, true, false);
    Ok(Redirect::to(&format!("/servers/{id}/terminal")))
}

pub async fn show(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Query(q): Query<ShowQuery>,
) -> AppResult<impl IntoResponse> {
    check_container(&q.container)?;
    let (view, _) = servers::open(&app, &actor, &id).await?;
    view.changeable()?;
    let in_container = !q.container.is_empty();
    if !in_container
        && quick_connect::managed(&app, &actor, &id).await?
        && !grant(&actor, &id, false, false)
    {
        let page = ui::server_page(
            &actor,
            &view,
            "Terminal",
            html! {
                p { "A terminal can do anything on this server, so each one opens with a new code from your authenticator app." }
                form method="post" action=(format!("/servers/{id}/terminal/unlock")) {
                    (quick_connect::code_field())
                    button { "Open one terminal session" }
                }
            },
        );
        return Ok((
            [(
                header::CONTENT_SECURITY_POLICY,
                "default-src 'self'; frame-ancestors 'none'; form-action 'self'",
            )],
            page,
        ));
    }
    let url = format!("/servers/{id}/terminal/connect?container={}", q.container);
    let page = ui::server_page(
        &actor,
        &view,
        if in_container { "Docker" } else { "Terminal" },
        html! {
            link rel="stylesheet" href="/xterm-6.0.0/xterm.css";
            script src="/xterm-6.0.0/xterm.js" defer {}
            script src="/xterm-6.0.0/addon-fit.js" defer {}
            script src="/terminal.js" defer {}
            @if in_container { p { "Inside the container " (q.container) } }
            div #terminal data-url=(url) {}
            div.keys {
                @for (label, codes) in [
                    ("Esc", "27"), ("Tab", "9"), ("Ctrl+C", "3"), ("Ctrl+D", "4"),
                    ("↑", "27 91 65"), ("↓", "27 91 66"), ("←", "27 91 68"), ("→", "27 91 67"),
                ] { button.quiet type="button" data-key=(codes) { (label) } }
            }
            p role="status" { span #terminal-status {} " " button.quiet #reconnect type="button" hidden { "Reconnect" } }
            noscript { p.error { "The terminal needs JavaScript." } }
        },
    );
    // xterm.js sets its colours and sizes through style elements that it creates.
    let policy = "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";
    Ok(([(header::CONTENT_SECURITY_POLICY, policy)], page))
}

#[derive(Deserialize)]
pub struct ConnectQuery {
    #[serde(default)]
    container: String,
    cols: u16,
    rows: u16,
}

fn size(cols: u16, rows: u16) -> (u16, u16) {
    (cols.clamp(2, 1000), rows.clamp(2, 1000))
}

fn command(container: &str, mark: &str) -> String {
    if container.is_empty() {
        return "s=$(getent passwd \"$(id -u)\" 2>/dev/null | cut -d: -f7); [ -x \"$s\" ] || s=/bin/sh; \
                export SHELL=\"$s\"; cd 2>/dev/null || cd /; exec \"$s\" -l"
            .into();
    }
    as_root(&format!(
        "exec docker exec -it -e TERM -e {MARK}={mark} {} sh -c 'command -v bash >/dev/null 2>&1 && exec bash; exec sh'",
        quote(container)
    ))
}

const MARK: &str = "OPENDEPLOY_TERMINAL";

/// Docker leaves programs running when the terminal of `docker exec` goes away, so they get the
/// same signal here that a closed terminal sends on a server.
fn hang_up(container: &str, mark: &str) -> String {
    let script = format!(
        "for p in /proc/[0-9]*; do grep -q {MARK}={mark} \"$p/environ\" 2>/dev/null && kill -HUP \"${{p#/proc/}}\"; done; :"
    );
    as_root(&format!(
        "docker exec -u 0 {} sh -c {}",
        quote(container),
        quote(&script)
    ))
}

pub async fn connect(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Query(q): Query<ConnectQuery>,
    headers: HeaderMap,
    upgrade: WebSocketUpgrade,
) -> AppResult<Response> {
    // Browsers let any site open a WebSocket here with the visitor's cookies.
    if !auth::same_origin(&headers) {
        return Err(AppError::Forbidden("Cross-site request rejected."));
    }
    check_container(&q.container)?;
    let (view, target) = servers::open(&app, &actor, &id).await?;
    view.changeable()?;
    if q.container.is_empty()
        && quick_connect::managed(&app, &actor, &id).await?
        && !grant(&actor, &id, false, true)
    {
        return Err(AppError::Forbidden(
            "Reload Terminal and enter a new authenticator code.",
        ));
    }
    Ok(upgrade.on_upgrade(move |mut socket| async move {
        let size = size(q.cols, q.rows);
        let mark = random(16);
        match target
            .start(&command(&q.container, &mark), Some(size))
            .await
        {
            Ok(session) => {
                tracing::info!("{} opened a terminal on {}", actor.email, view.name);
                talk(&app, &actor, &id, !q.container.is_empty(), socket, session).await;
                if !q.container.is_empty() {
                    let _ = target.user(&hang_up(&q.container, &mark)).await;
                }
            }
            Err(e) => {
                let text = match e {
                    AppError::Remote(text) | AppError::BadRequest(text) => text,
                    e => {
                        tracing::error!("terminal: {e:?}");
                        "The terminal could not be started. The details are in the server log."
                            .into()
                    }
                };
                let _ = socket.send(Message::Text(text.into())).await;
                let _ = socket.send(Message::Close(None)).await;
            }
        }
    }))
}

fn parse_size(text: &str) -> Option<(u16, u16)> {
    let (cols, rows) = text.split_once('x')?;
    Some(size(cols.parse().ok()?, rows.parse().ok()?))
}

async fn talk(
    app: &App,
    actor: &Actor,
    server: &str,
    in_container: bool,
    mut socket: WebSocket,
    session: Session,
) {
    let Session { input, mut output } = session;
    if socket
        .send(Message::Text("Connected".into()))
        .await
        .is_err()
    {
        return;
    }
    let mut recheck = tokio::time::interval(RECHECK);
    // Input waits here, so that a program that reads slowly does not stop its own output.
    let mut waiting: Option<Feed> = None;
    let end = loop {
        tokio::select! {
            permit = input.reserve(), if waiting.is_some() => match (permit, waiting.take()) {
                (Ok(permit), Some(feed)) => permit.send(feed),
                _ => break "The terminal ended.".into(),
            },
            message = socket.recv(), if waiting.is_none() => match message {
                Some(Ok(Message::Binary(data))) => waiting = Some(Feed::Data(data)),
                Some(Ok(Message::Text(text))) => {
                    waiting = parse_size(&text).map(|(cols, rows)| Feed::Resize(cols, rows));
                }
                Some(Ok(Message::Ping(_) | Message::Pong(_))) => {}
                _ => return,
            },
            event = output.recv() => match event {
                Some(Event::Data(data) | Event::Error(data)) => {
                    if socket.send(Message::Binary(data)).await.is_err() {
                        return;
                    }
                }
                Some(Event::Exit(code)) => break format!("The terminal ended with exit code {code}."),
                None => break "The terminal ended.".into(),
            },
            _ = recheck.tick() => {
                let present = server == "local" || sqlx::query_scalar::<_, bool>(
                    r#"select exists(select 1 from server where "serverId"=$1 and "organizationId"=$2)"#
                ).bind(server).bind(&actor.org_id).fetch_one(&app.pool).await.unwrap_or(false);
                if !present || !access::still_allowed(app, actor, in_container).await.unwrap_or(false) {
                    break "You are signed out or no longer have access.".to_string();
                }
                if socket.send(Message::Ping(Bytes::new())).await.is_err() {
                    return;
                }
            }
        }
    };
    let _ = socket.send(Message::Text(end.into())).await;
    let _ = socket.send(Message::Close(None)).await;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_grant_is_single_use_and_scoped_to_the_session_and_host() {
        let mut actor = Actor {
            user: auth::User::default(),
            limits: None,
        };
        actor.user.token = "test token".into();
        grant(&actor, "one", true, false);
        assert!(!grant(&actor, "two", false, true));
        let mut other = actor.clone();
        other.user.token = "another token".into();
        assert!(!grant(&other, "one", false, true));
        assert!(grant(&actor, "one", false, true));
        assert!(!grant(&actor, "one", false, true));
    }

    #[test]
    fn sizes_are_kept_sane() {
        assert_eq!(parse_size("120x40"), Some((120, 40)));
        assert_eq!(parse_size("0x5000"), Some((2, 1000)));
        assert_eq!(parse_size("99999x1"), None);
        assert_eq!(parse_size("ls"), None);
    }
}
