//! Public addresses for machines that nobody can reach from outside, such as a computer at home.
//! Cloudflare receives the visitors, and a container here fetches them from there.

use axum::Form;
use axum::extract::{Path, State};
use axum::response::Redirect;
use maud::{Html, html};
use serde::Deserialize;

use crate::access::Actor;
use crate::error::{AppResult, bad};
use crate::exec::Target;
use crate::swarm::{self, Service};
use crate::util::quote;
use crate::{App, auto, jobs, servers, ui};

/// Without a version, because Cloudflare turns away programs that are older than a year.
const IMAGE: &str = "cloudflare/cloudflared:latest";
const SERVER: &str = "opendeploy-tunnel";

fn name_of(app_name: &str) -> String {
    format!("{SERVER}-{app_name}")
}

fn remove(container: &str) -> String {
    let q = quote(container);
    format!("! docker container inspect {q} >/dev/null 2>&1 || docker rm -f {q} >/dev/null\n")
}

/// Shell lines that take the public link of a service down, if it has one.
pub fn remove_script(app_name: &str) -> String {
    remove(&name_of(app_name))
}

/// Defines `address`. Cloudflare gives out a new one whenever the container starts, and only the log
/// tells which.
fn address_script(container: &str) -> String {
    let q = quote(container);
    format!(
        r"address() {{
  docker logs --since $(docker container inspect -f '{{{{.State.StartedAt}}}}' {q}) {q} 2>&1 |
    grep -oE 'https://[a-z0-9-]+\.trycloudflare\.(com|app)' | grep -v '//api\.' | tail -n 1
}}
"
    )
}

fn start_script(app_name: &str, port: i32) -> String {
    let container = name_of(app_name);
    let q = quote(&container);
    format!(
        r#"set -e
{old}docker pull -q {IMAGE} >/dev/null
docker run -d --name {q} --restart unless-stopped --network dokploy-network --log-opt max-size=1m {IMAGE} tunnel --no-autoupdate --url {to} >/dev/null
{address}i=0
while [ $i -lt 40 ] && [ "$(docker container inspect -f '{{{{.RestartCount}}}}' {q})" -lt 4 ]; do
  found=$(address || true)
  if [ -n "$found" ]; then printf 'The public link is\n\n  %s\n\nIt can take a minute until it works everywhere.\n' "$found"; exit 0; fi
  i=$((i+1)); sleep 1
done
docker logs --tail 5 {q} >&2
docker rm -f {q} >/dev/null
echo 'Cloudflare gave out no address. Try again in some minutes.' >&2
exit 1
"#,
        old = remove(&container),
        to = quote(&format!("http://{app_name}:{port}")),
        address = address_script(&container),
    )
}

async fn is_on(app: &App, id: &str) -> AppResult<bool> {
    Ok(sqlx::query_scalar(
        "select exists(select 1 from opendeploy.public_link where application_id = $1)",
    )
    .bind(id)
    .fetch_one(&app.pool)
    .await?)
}

/// The part of the Domains page for a public link.
pub async fn section(app: &App, actor: &Actor, s: &Service, guarded: bool) -> AppResult<Html> {
    let base = format!("/applications/{}/link", s.id);
    let mut answer = None;
    if is_on(app, &s.id).await? {
        let (_, target) = servers::open(app, actor, s.server_id()).await?;
        let script = address_script(&name_of(s.app_name()?)) + "address";
        // The rest of the page has to work while the server is away.
        answer = Some(target.root(&script).await.ok().map(|o| o.stdout));
    }
    Ok(html! {
        h2 { "Public link" }
        @match &answer {
            Some(found) => {
                @match found.as_deref().map(str::trim).filter(|url| url.starts_with("https://")) {
                    Some(url) => p { a href=(url) rel="noreferrer" { (url) } " " (ui::badge("active")) },
                    None => p.muted { "The link is on, but its address cannot be read right now." },
                }
                p.muted { "The address changes when the server restarts. For one that stays, use a domain." }
                (ui::action(&base, "Get a new address", None, &[]))
                (ui::action(&format!("{base}/delete"), "Turn off the link", None, &[]))
            }
            None => {
                p { "Shows this application to others without a domain, a public address or open ports, even from a computer at home. Cloudflare runs these links for free, for tests and demos." }
                @if guarded {
                    p.muted { "Not available while the application asks for a password, because the link goes around it." }
                } @else {
                    (ui::action(&base, "Get a public link", None, &[]))
                }
            }
        }
    })
}

pub async fn open_link(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
) -> AppResult<Redirect> {
    let s = swarm::load(&app, &actor, "application", &id).await?;
    let lock = swarm::lock(&app, &format!("routes:{id}"))?;
    let (guarded, port): (bool, Option<i32>) = sqlx::query_as(
        r#"select exists(select 1 from security where "applicationId" = $1),
                  (select port from domain where "applicationId" = $1 and enabled order by "createdAt" limit 1)"#,
    )
    .bind(&id)
    .fetch_one(&app.pool)
    .await?;
    if guarded {
        return bad(
            "This application asks for a password, and a public link would go around it. Remove its users first, or use a domain.",
        );
    }
    let port = match port {
        Some(port) => port,
        None => auto::known(&app, &id).await?.port,
    };
    let (_, target) = servers::open(&app, &actor, s.server_id()).await?;
    let script = start_script(s.app_name()?, port);
    let pool = app.pool.clone();
    let title = format!("Public link for {}", s.name());
    let url = jobs::spawn(&app, &actor, title, |job| async move {
        let _lock = lock;
        job.line("Connecting to Cloudflare.");
        let done = target.root_job(&script, None, &job).await;
        let save = match done {
            Ok(()) => "insert into opendeploy.public_link values ($1) on conflict do nothing",
            Err(_) => "delete from opendeploy.public_link where application_id = $1",
        };
        sqlx::query(save).bind(&s.id).execute(&pool).await?;
        done
    })
    .await?;
    Ok(Redirect::to(&url))
}

/// Takes the link of an application down, for example because it will ask for a password.
pub async fn close(app: &App, actor: &Actor, s: &Service) -> AppResult<()> {
    if !is_on(app, &s.id).await? {
        return Ok(());
    }
    let (_, target) = servers::open(app, actor, s.server_id()).await?;
    target.root(&remove_script(s.app_name()?)).await?.ok()?;
    sqlx::query("delete from opendeploy.public_link where application_id = $1")
        .bind(&s.id)
        .execute(&app.pool)
        .await?;
    Ok(())
}

pub async fn close_link(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
) -> AppResult<Redirect> {
    let s = swarm::load(&app, &actor, "application", &id).await?;
    let _lock = swarm::lock(&app, &format!("routes:{id}"))?;
    close(&app, &actor, &s).await?;
    Ok(Redirect::to(&format!("/applications/{id}/domains")))
}

/// The part of the Web server tab for a tunnel that brings visitors for all domains of a server.
pub async fn server_section(target: &Target, server: &str) -> AppResult<Html> {
    let base = format!("/servers/{server}/web/tunnel");
    let state = target
        .root(&format!(
            "docker container inspect -f '{{{{.State.Status}}}}' {SERVER} 2>/dev/null || true"
        ))
        .await?
        .ok()?;
    let state = state.trim();
    Ok(html! {
        h2 { "Cloudflare Tunnel" }
        p { "Brings visitors to this server without a public address or open ports, for example when it stands at home. It needs a free Cloudflare account with a domain." }
        @if !state.is_empty() {
            p { "Tunnel " (ui::state(state)) }
            (ui::action(&format!("{base}/delete"), "Turn off the tunnel", Some("Turn off the tunnel? Visitors who come through it cannot reach this server any more."), &[]))
        }
        details {
            summary { @if state.is_empty() { "Set it up" } @else { "Change it" } }
            ol {
                li { "In the Cloudflare dashboard open Networking, then Tunnels, and create a tunnel. Copy the command that it shows for Docker." }
                li { "Paste the command here:"
                    form method="post" action=(base) {
                        label { "Command or token" input name="token" type="password" autocomplete="off" required; }
                        button { "Connect" }
                    }
                }
                li { "In Cloudflare, add a route of the type Published application to the tunnel for each domain. The service URL is always " code { "http://dokploy-traefik:80" } "." }
                li { "Add the same domains to your applications here, with HTTPS turned off. Cloudflare does that part." }
            }
        }
    })
}

#[derive(Deserialize)]
pub struct TokenInput {
    token: String,
}

/// Finds the token in what people paste, which is mostly a whole command.
fn find_token(text: &str) -> Option<&str> {
    text.split_whitespace()
        .map(|word| word.trim_start_matches("--token="))
        .find(|word| {
            word.starts_with("eyJ")
                && word.len() > 50
                && word
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"+/=-_".contains(&b))
        })
}

pub async fn open_server(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(i): Form<TokenInput>,
) -> AppResult<Redirect> {
    let Some(token) = find_token(&i.token) else {
        return bad(
            "There is no tunnel token in this text. Copy the whole command from Cloudflare.",
        );
    };
    let (view, target) = servers::open(&app, &actor, &id).await?;
    let script = format!(
        r#"set -e
{old}docker pull -q {IMAGE} >/dev/null
export TUNNEL_TOKEN={token}
docker run -d --name {SERVER} --restart unless-stopped --network dokploy-network --log-opt max-size=1m -e TUNNEL_TOKEN {IMAGE} tunnel --no-autoupdate run >/dev/null
i=0
while [ $i -lt 40 ] && [ "$(docker container inspect -f '{{{{.RestartCount}}}}' {SERVER})" -lt 4 ]; do
  if docker logs {SERVER} 2>&1 | grep -q 'Registered tunnel connection'; then echo 'The tunnel is connected.'; exit 0; fi
  i=$((i+1)); sleep 1
done
docker logs --tail 5 {SERVER} >&2
docker rm -f {SERVER} >/dev/null
echo 'The tunnel did not connect.' >&2
exit 1
"#,
        old = remove(SERVER),
        token = quote(token),
    );
    let title = format!("Cloudflare Tunnel on {}", view.name);
    let url = jobs::spawn(&app, &actor, title, |job| async move {
        job.line("Connecting to Cloudflare.");
        target.root_secret_job(&script, &job).await
    })
    .await?;
    Ok(Redirect::to(&url))
}

pub async fn close_server(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
) -> AppResult<Redirect> {
    let (_, target) = servers::open(&app, &actor, &id).await?;
    target.root(&remove(SERVER)).await?.ok()?;
    Ok(Redirect::to(&format!("/servers/{id}/web")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_the_token_in_a_command() {
        let token = format!("eyJ{}==", "a1B2".repeat(20));
        for text in [
            token.clone(),
            format!(" {token}\n"),
            format!(
                "docker run cloudflare/cloudflared:latest tunnel --no-autoupdate run --token {token}"
            ),
            format!("sudo cloudflared service install --token={token}"),
        ] {
            assert_eq!(find_token(&text), Some(token.as_str()));
        }
        for text in [
            "",
            "eyJ",
            "docker run cloudflare/cloudflared",
            &format!("{token};reboot"),
        ] {
            assert_eq!(find_token(text), None);
        }
    }

    #[test]
    fn scripts_are_valid_shell() {
        for script in [
            start_script("shop-x1", 3000),
            address_script("a") + "address",
            remove_script("shop-x1"),
        ] {
            let out = std::process::Command::new("sh")
                .args(["-n", "-c", &script])
                .output()
                .unwrap();
            assert!(out.status.success(), "{out:?}\n{script}");
        }
    }
}
