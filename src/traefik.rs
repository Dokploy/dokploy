use std::net::SocketAddr;

use axum::Form;
use axum::extract::{ConnectInfo, Path, Query, State};
use axum::http::HeaderMap;
use axum::response::{IntoResponse, Redirect, Response};
use maud::{Html, html};
use serde::Deserialize;
use serde_json::{Map, Value, json};
use sqlx::PgPool;

use crate::access::Actor;
use crate::error::{AppError, AppResult, bad};
use crate::exec::{Input, QUICK, Target, as_root};
use crate::jobs::Job;
use crate::logs::Choice;
use crate::util::{is_host, quote};
use crate::web_files::{self, Setup};
use crate::{App, firewall, jobs, servers, tunnel, ui};

pub const VERSION: &str = "3.7.16";
pub const DYNAMIC: &str = "/etc/dokploy/traefik/dynamic";
/// Written by install.sh and read by systemd.
const SETTINGS: &str = "/etc/opendeploy.env";
/// The address the TypeScript build writes by default. Let's Encrypt refuses it.
const PLACEHOLDER_EMAIL: &str = "test@localhost.com";

/// Writes a file as root through stdin, replacing it in one step so Traefik never reads half of it.
pub async fn write(target: &Target, path: &str, content: &str) -> AppResult<()> {
    let (file, temp) = (quote(path), quote(&format!("{path}.new")));
    let script = format!(
        "set -e; umask 077; mkdir -p \"$(dirname {file})\"; cat > {temp}; mv {temp} {file}"
    );
    target
        .run(
            &as_root(&script),
            Input::Data(content.as_bytes()),
            None,
            QUICK,
        )
        .await?
        .ok()?;
    Ok(())
}

/// An application's routing, read from the database.
#[derive(Default)]
pub struct Routes {
    pub app_name: String,
    pub domains: Vec<Value>,
    pub redirects: Vec<Value>,
    /// `user:bcrypt` lines.
    pub users: Vec<String>,
}

fn text<'a>(v: &'a Value, key: &str) -> &'a str {
    v[key].as_str().unwrap_or("")
}

/// Traefik only notices changes in the folder itself, not in the folders of the certificates.
pub async fn reload(target: &Target) -> AppResult<()> {
    target
        .root(&format!(
            "touch {DYNAMIC}/.changed && rm -f {DYNAMIC}/.changed"
        ))
        .await?
        .ok()?;
    Ok(())
}

pub fn is_path(path: &str) -> bool {
    path.starts_with('/')
        && path
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "/-._~%!$&'()*+,;=:@".contains(c))
}

pub fn ascii_host(host: &str) -> Option<String> {
    let host = idna::domain_to_ascii(host.trim().trim_end_matches('.')).ok()?;
    (is_host(&host) && host.contains('.')).then_some(host)
}

/// The dynamic configuration for one application, or `None` when nothing is published.
/// JSON is valid YAML, so Traefik and the TypeScript build both read it.
pub fn config(r: &Routes) -> Result<Option<Value>, String> {
    let app = &r.app_name;
    let (mut routers, mut services, mut middlewares) = (Map::new(), Map::new(), Map::new());
    for d in r.domains.iter().filter(|d| d["enabled"] == true) {
        let host = ascii_host(text(d, "host"))
            .ok_or_else(|| format!("The domain {} is not valid.", text(d, "host")))?;
        if d["forwardAuthEnabled"] == true {
            return Err(format!(
                "{host} is protected by single sign-on, which this version does not support. Nothing was changed, so it does not become public."
            ));
        }
        let key = d["uniqueConfigKey"].as_i64().unwrap_or(0);
        let path = Some(text(d, "path"))
            .filter(|p| !p.is_empty())
            .unwrap_or("/");
        let internal = Some(text(d, "internalPath"))
            .filter(|p| !p.is_empty())
            .unwrap_or("/");
        if !is_path(path) || !is_path(internal) {
            return Err(format!("A path of {host} is not valid."));
        }
        let mut rule = format!("Host(`{host}`)");
        if path != "/" {
            rule += &format!(" && PathPrefix(`{path}`)");
        }
        let mut chain: Vec<String> = Vec::new();
        // These names differ from the TypeScript build's, whose shared middlewares.yml may still
        // hold its own versions; Traefik rejects a name that two files define.
        let mut add = |name: String, value: Value| {
            middlewares.insert(name.clone(), value);
            name
        };
        if d["stripPath"] == true && path != "/" {
            chain.push(add(
                format!("{app}-strip-{key}"),
                json!({"stripPrefix": {"prefixes": [path]}}),
            ));
        }
        if internal != "/" && internal != path {
            chain.push(add(
                format!("{app}-prefix-{key}"),
                json!({"addPrefix": {"prefix": internal}}),
            ));
        }
        for redirect in &r.redirects {
            chain.push(add(
                format!("{app}-redirect-{}", redirect["uniqueConfigKey"]),
                json!({"redirectRegex": {
                    "regex": redirect["regex"], "replacement": redirect["replacement"],
                    "permanent": redirect["permanent"],
                }}),
            ));
        }
        if !r.users.is_empty() {
            chain.push(add(
                format!("{app}-users"),
                json!({"basicAuth": {"removeHeader": true, "users": r.users}}),
            ));
        }
        if let Some(custom) = d["middlewares"].as_array() {
            chain.extend(custom.iter().filter_map(|m| m.as_str().map(str::to_string)));
        }

        let service = format!("{app}-service-{key}");
        let entry = text(d, "customEntrypoint");
        let https = d["https"] == true;
        let router = |entry: &str, chain: Vec<String>| json!({"rule": rule, "service": service, "entryPoints": [entry], "middlewares": chain});
        let secure = |mut router: Value| {
            router["tls"] = match (text(d, "certificateType"), text(d, "customCertResolver")) {
                ("letsencrypt", _) => json!({"certResolver": "letsencrypt"}),
                ("custom", resolver) if !resolver.is_empty() => json!({"certResolver": resolver}),
                _ => json!({}),
            };
            router
        };
        let name = format!("{app}-router-{key}");
        if !entry.is_empty() {
            let plain = router(entry, chain);
            routers.insert(name, if https { secure(plain) } else { plain });
        } else if https {
            let redirect = add(
                format!("{app}-https"),
                json!({"redirectScheme": {"scheme": "https", "permanent": true}}),
            );
            routers.insert(name, router("web", vec![redirect]));
            routers.insert(
                format!("{app}-router-websecure-{key}"),
                secure(router("websecure", chain)),
            );
        } else {
            routers.insert(name, router("web", chain));
        }
        let port = d["port"].as_i64().unwrap_or(3000);
        services.insert(
            service,
            json!({"loadBalancer": {
                "servers": [{"url": format!("http://{app}:{port}")}], "passHostHeader": true,
            }}),
        );
    }
    if routers.is_empty() {
        return Ok(None);
    }
    let mut http = json!({"routers": routers, "services": services});
    if !middlewares.is_empty() {
        http["middlewares"] = middlewares.into();
    }
    Ok(Some(json!({"http": http})))
}

pub const MARK: &str = "# Written by OpenDeploy from its database. Changes made here are lost.\n";

/// Makes the server's Traefik follow the application's saved domains.
pub async fn apply(target: &Target, routes: &Routes) -> AppResult<()> {
    let path = format!("{DYNAMIC}/{}.yml", routes.app_name);
    match config(routes).map_err(AppError::BadRequest)? {
        Some(config) => {
            // A file from the TypeScript build may contain manual edits, so it is kept once.
            let q = quote(&path);
            target
                .root(&format!(
                    "if [ -f {q} ] && ! head -n1 {q} | grep -Eq '^# Written by (OpenDeploy|Dokploy)'; then cp -p {q} {q}.previous; fi"
                ))
                .await?
                .ok()?;
            write(target, &path, &format!("{MARK}{config:#}\n")).await
        }
        None => {
            target
                .root(&format!("rm -f {}", quote(&path)))
                .await?
                .ok()?;
            Ok(())
        }
    }
}

fn main_config(email: &str) -> Value {
    json!({
        "global": {"sendAnonymousUsage": false, "checkNewVersion": false},
        "providers": {
            "swarm": {"exposedByDefault": false, "watch": true},
            "docker": {"exposedByDefault": false, "watch": true, "network": "dokploy-network"},
            "file": {"directory": DYNAMIC, "watch": true},
        },
        "entryPoints": {
            "web": {"address": ":80"},
            "websecure": {
                "address": ":443",
                "http3": {"advertisedPort": 443},
                "http": {"tls": {"certResolver": "letsencrypt"}},
            },
        },
        "certificatesResolvers": {"letsencrypt": {"acme": {
            "email": email,
            "storage": format!("{DYNAMIC}/acme.json"),
            "httpChallenge": {"entryPoint": "web"},
        }}},
    })
}

fn is_email(email: &str) -> bool {
    let Some((user, host)) = email.split_once('@') else {
        return false;
    };
    !user.is_empty()
        && email.len() <= 254
        && user
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "._+-".contains(c))
        && is_host(host)
        && host.contains('.')
}

/// Runs a script that stops, starts or replaces Traefik. Two at once would start the old container
/// while the new one needs its ports.
pub async fn change(
    app: &App,
    actor: &Actor,
    server: &str,
    target: Target,
    title: String,
    script: String,
    stdin: Option<Vec<u8>>,
) -> AppResult<String> {
    let lock = crate::swarm::lock(app, &format!("traefik:{server}"))?;
    jobs::spawn(app, actor, title, move |job| async move {
        let _lock = lock;
        target.root_job(&script, stdin.as_deref(), &job).await
    })
    .await
}

/// Creates the Traefik container anew. The variables of `setup` are expected on stdin.
pub fn install_script(email: Option<&str>, setup: &Setup) -> String {
    let config = quote(&format!(
        "{:#}\n",
        main_config(email.unwrap_or(PLACEHOLDER_EMAIL))
    ));
    let (update, email) = (email.is_some(), quote(email.unwrap_or("")));
    let ports = setup.port_flags();
    format!(
        r#"set -e
envs=$(mktemp); trap 'rm -f "$envs"' EXIT; cat > "$envs"
docker network inspect dokploy-network >/dev/null 2>&1 || {{ echo 'This server is not ready. Use Prepare server on its Overview tab first.' >&2; exit 1; }}
if docker service inspect dokploy-traefik >/dev/null 2>&1; then echo 'Traefik runs as a Swarm service here, which this version does not manage.' >&2; exit 1; fi
main=/etc/dokploy/traefik/traefik.yml
mkdir -p {DYNAMIC}
[ ! -f {DYNAMIC}/acme.json ] || chmod 600 {DYNAMIC}/acme.json
if [ ! -f "$main" ]; then printf %s {config} > "$main"
elif {update}; then
  cp -p "$main" "$main.previous"
  EMAIL={email} awk '/^[[:space:]"]*email"?:/ {{ i=index($0,":"); c=($0 ~ /,[[:space:]]*$/) ? "," : ""; print substr($0,1,i) " \"" ENVIRON["EMAIL"] "\"" c; next }} {{ print }}' "$main.previous" > "$main.new"
  cat "$main.new" > "$main"; rm "$main.new"
  echo 'Kept the existing Traefik settings and updated the e-mail address.'
fi
image=traefik:v{VERSION}
docker image inspect $image >/dev/null 2>&1 || docker pull -q $image
old=
networks=
if docker container inspect dokploy-traefik >/dev/null 2>&1; then
  old=dokploy-traefik-previous
  networks=$(docker inspect -f '{{{{range $name, $_ := .NetworkSettings.Networks}}}}{{{{$name}}}} {{{{end}}}}' dokploy-traefik)
  docker rm -f $old >/dev/null 2>&1 || true
  docker rename dokploy-traefik $old
  docker stop $old >/dev/null
fi
start() {{
  docker create --name dokploy-traefik --restart always --add-host host.docker.internal:host-gateway \
    -v "$main":/etc/traefik/traefik.yml -v {DYNAMIC}:{DYNAMIC} -v /var/run/docker.sock:/var/run/docker.sock \
    -p 80:80 -p 443:443 -p 443:443/udp{ports} --env-file "$envs" $image >/dev/null &&
  docker network connect dokploy-network dokploy-traefik &&
  for n in $networks; do case $n in bridge|dokploy-network) ;; *) docker network connect "$n" dokploy-traefik || true ;; esac; done &&
  docker start dokploy-traefik >/dev/null && sleep 4 &&
  [ "$(docker inspect -f '{{{{.State.Running}}}} {{{{.RestartCount}}}}' dokploy-traefik)" = 'true 0' ]
}}
if ! start; then
  echo 'Traefik did not start. Its last messages:' >&2
  docker logs --tail 15 dokploy-traefik >&2 2>&1 || true
  docker rm -f dokploy-traefik >/dev/null 2>&1 || true
  if {update} && [ -f "$main.previous" ]; then cat "$main.previous" > "$main"; fi
  if [ -n "$old" ]; then docker rename $old dokploy-traefik; docker start dokploy-traefik >/dev/null; echo 'The previous Traefik is running again.' >&2; fi
  exit 1
fi
[ -z "$old" ] || docker rm -f $old >/dev/null
echo 'Traefik is running.'
"#
    )
}

struct Status {
    state: String,
    image: String,
    email: String,
}

async fn status(target: &Target) -> AppResult<Status> {
    let out = target
        .root(
            r#"docker container inspect -f '{{.State.Status}} {{.Config.Image}}' dokploy-traefik 2>/dev/null || echo 'missing -'
sed -n 's/^[[:space:]"]*email"\{0,1\}:[[:space:]]*"\{0,1\}\([^",]*\).*/\1/p' /etc/dokploy/traefik/traefik.yml 2>/dev/null | head -n1"#,
        )
        .await?;
    let mut lines = out.stdout.lines();
    let (state, image) = lines
        .next()
        .unwrap_or("")
        .split_once(' ')
        .unwrap_or(("missing", "-"));
    Ok(Status {
        state: state.into(),
        image: image.into(),
        email: lines.next().unwrap_or("").trim().trim_matches('\'').into(),
    })
}

pub async fn panel_host(pool: &PgPool) -> AppResult<Option<String>> {
    Ok(
        sqlx::query_scalar::<_, Option<String>>(r#"select host from "webServerSettings" limit 1"#)
            .fetch_optional(pool)
            .await?
            .flatten()
            .filter(|h| !h.is_empty()),
    )
}

pub async fn show(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
) -> AppResult<Html> {
    let (view, target) = servers::open(&app, &actor, &id).await?;
    let https = crate::quick_connect::https(peer, &headers);
    let open_port = (!firewall::panel_is_closed() && std::path::Path::new(SETTINGS).exists())
        .then(firewall::panel_port);
    let s = status(&target).await?;
    let missing = s.state == "missing";
    let base = format!("/servers/{id}/web");
    let email = Some(s.email.as_str()).filter(|e| *e != PLACEHOLDER_EMAIL);
    let host = panel_host(&app.pool).await?;
    let address = servers::address(&app, None).await?;
    let free = address
        .as_deref()
        .filter(|ip| *ip != HERE)
        .map(|ip| format!("opendeploy-{}.sslip.io", ip.replace(['.', ':'], "-")));
    let more = match missing {
        true => None,
        false => Some(html! {
            (tunnel::server_section(&target, &id).await?)
            (web_files::section(&target, &base).await?)
        }),
    };
    Ok(ui::server_page(
        &actor,
        &view,
        "Web server",
        html! {
            p { "Traefik receives web traffic on ports 80 and 443 and sends it to your applications." }
            @if missing { p { "Traefik is not installed on this server yet." } } @else {
                p { (s.image) " " (ui::state(&s.state)) }
                (ui::action(&format!("{base}/restart"), "Restart", Some("Restart Traefik? Websites on this server are briefly offline."), &[]))
                a href=(format!("{base}/logs")) { "Logs" }
            }
            h2 { @if missing { "Install" } @else { "E-mail address and update" } }
            form method="post" action=(format!("{base}/install"))
                data-confirm=[(!missing).then_some("Update Traefik? Websites on this server are offline for some seconds.")] {
                label { "E-mail address for Let's Encrypt certificates" input name="email" type="email" required value=[email]; }
                button { @if missing { "Install Traefik" } @else { "Save and update to " (VERSION) } }
            }
            @if id == "local" && !missing {
                h2 { "Address of this OpenDeploy" }
                form method="post" action="/panel-domain" {
                    label { "Domain (empty to turn it off)" input name="host" value=[host.as_deref()] placeholder="opendeploy.example.com" autocapitalize="off"; }
                    button { "Save domain" }
                }
                p.muted { "Point the domain's DNS record to this server first. The certificate is requested when the domain is first opened." }
                @match (&host, &free) {
                    (Some(host), _) if !https => p { "Open " a href=(format!("https://{host}/servers/local/web")) { "https://" (host) } ". " span.muted { "The first time can take a minute." @if let Some(port) = open_port { " Once it works, you can close port " (port) " there." } } },
                    (Some(host), _) => @if let Some(port) = open_port {
                        (ui::action("/panel-close", &format!("Close port {port}"), Some(&format!("Open OpenDeploy only at https://{host} from now on? To open the port again, run the installer with OPENDEPLOY_HOST=0.0.0.0.")), &[]))
                        p.muted { "OpenDeploy also answers without HTTPS on port " (port) ". You no longer need that." }
                    },
                    (None, Some(free)) => { (ui::action("/panel-domain", "Use a free address with HTTPS", None, &[("host", free)])) },
                    _ => {},
                }
            }
            @if id == "local" {
                h2 { "Public IP address" }
                form method="post" action="/panel-address" {
                    label { "IP address of this server" input name="ip" value=[address] placeholder="203.0.113.5" autocapitalize="off"; }
                    button { "Save address" }
                }
                (ui::action("/panel-address/detect", "Find the address", None, &[]))
                p.muted { "If this machine only knows a private address, api.ipify.org is asked how it is seen from outside." }
                p.muted { "Templates and previews of pull requests build their free domains from it." }
            }
            @if let Some(more) = more { (more) }
        },
    ))
}

#[derive(Deserialize)]
pub struct InstallInput {
    email: String,
}

pub async fn install(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(i): Form<InstallInput>,
) -> AppResult<Redirect> {
    let email = i.email.trim();
    if !is_email(email) || email == PLACEHOLDER_EMAIL {
        return bad("Enter a real e-mail address.");
    }
    let (view, target) = servers::open(&app, &actor, &id).await?;
    let setup = Setup::read(&target).await?;
    let url = change(
        &app,
        &actor,
        &id,
        target,
        format!("Set up Traefik on {}", view.name),
        install_script(Some(email), &setup),
        Some(setup.env_file()),
    )
    .await?;
    Ok(Redirect::to(&url))
}

fn version(image: &str) -> Option<Vec<u32>> {
    let (_, tag) = image.rsplit_once(':')?;
    let parts = tag.strip_prefix('v').unwrap_or(tag).split('.');
    parts.map(|p| p.parse().ok()).collect()
}

/// Whether the image is older than the version this OpenDeploy installs. `None` when it does not say.
fn outdated(image: &str) -> Option<bool> {
    let ours = version(&format!(":{VERSION}")).expect("a version");
    let theirs = version(image).filter(|v| v.len() == ours.len())?;
    Some(theirs < ours)
}

pub async fn json(target: &Target) -> AppResult<Value> {
    let s = status(target).await?;
    let missing = s.state == "missing";
    let status = match outdated(&s.image) {
        _ if missing => "not-found",
        Some(true) => "outdated",
        Some(false) => "up-to-date",
        None => "unknown",
    };
    Ok(json!({
        "state": (!missing).then_some(s.state), "image": (!missing).then_some(s.image),
        "recommendedVersion": VERSION, "versionStatus": status,
    }))
}

/// Updates an existing Traefik and keeps its settings.
pub async fn renew(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
) -> AppResult<Redirect> {
    let (view, target) = servers::open(&app, &actor, &id).await?;
    let s = status(&target).await?;
    if s.state != "running" {
        return bad("Traefik is not running on this server.");
    }
    if outdated(&s.image) != Some(true) {
        return bad(format!("Traefik is not older than version {VERSION}."));
    }
    let setup = Setup::read(&target).await?;
    let url = change(
        &app,
        &actor,
        &id,
        target,
        format!("Update Traefik on {}", view.name),
        install_script(None, &setup),
        Some(setup.env_file()),
    )
    .await?;
    Ok(Redirect::to(&url))
}

pub async fn restart(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
) -> AppResult<Redirect> {
    let (view, target) = servers::open(&app, &actor, &id).await?;
    let script = "docker restart dokploy-traefik".into();
    let url = change(
        &app,
        &actor,
        &id,
        target,
        format!("Restart Traefik on {}", view.name),
        script,
        None,
    )
    .await?;
    Ok(Redirect::to(&url))
}

pub async fn logs(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Query(choice): Query<Choice>,
) -> AppResult<Response> {
    let (view, target) = servers::open(&app, &actor, &id).await?;
    let out = target
        .root(&format!(
            "docker logs {} dokploy-traefik 2>&1 || true",
            choice.options()
        ))
        .await?;
    let text = choice.filter(&out.stdout);
    if let Some(answer) = choice.plain("traefik", &text) {
        return Ok(answer);
    }
    Ok(ui::server_page(
        &actor,
        &view,
        "Web server",
        html! {
            p { a href=(format!("/servers/{id}/web")) { "Back" } }
            (choice.show(&text, &[]))
        },
    )
    .into_response())
}

#[derive(Deserialize)]
pub struct PanelInput {
    host: String,
}

fn panel_config(host: &str, port: &str) -> Value {
    let rule = format!("Host(`{host}`)");
    json!({"http": {
        "routers": {
            "dokploy-router-app": {
                "rule": rule, "service": "dokploy-service-app", "entryPoints": ["web"], "middlewares": ["dokploy-panel-https"],
            },
            "dokploy-router-app-secure": {
                "rule": rule, "service": "dokploy-service-app", "entryPoints": ["websecure"],
                "middlewares": ["dokploy-panel-mark"],
                "tls": {"certResolver": "letsencrypt"},
            },
        },
        "middlewares": {
            "dokploy-panel-https": {"redirectScheme": {"scheme": "https", "permanent": true}},
            "dokploy-panel-mark": {"headers": {"customRequestHeaders": {
                (crate::quick_connect::PROXY_MARK): crate::crypto::proxy_mark().unwrap_or_default(),
            }}},
        },
        "services": {"dokploy-service-app": {"loadBalancer": {
            "servers": [{"url": format!("http://host.docker.internal:{port}")}], "passHostHeader": true,
        }}},
    }})
}

pub async fn set_panel_domain(
    State(app): State<App>,
    actor: Actor,
    Form(i): Form<PanelInput>,
) -> AppResult<Redirect> {
    let (_, target) = servers::open(&app, &actor, "local").await?;
    let file = format!("{DYNAMIC}/dokploy.yml");
    let host = i.host.trim();
    if host.is_empty() {
        target.root(&format!("rm -f {file}")).await?.ok()?;
    } else {
        let Some(host) = ascii_host(host) else {
            return bad("Enter a domain such as opendeploy.example.com.");
        };
        if in_use(&app.pool, None, &host, "/", "").await? {
            return bad("An application on this server already uses this domain.");
        }
        let port = std::env::var("PORT").unwrap_or_else(|_| "3000".into());
        let check = target
            .root(&format!("docker exec dokploy-traefik wget -q -T 5 -O- http://host.docker.internal:{port}/health"))
            .await?;
        if check.stdout.trim() != "ok" {
            return bad(format!(
                "Traefik cannot reach OpenDeploy on port {port}, so the domain was not saved. OpenDeploy must listen on HOST=0.0.0.0, and the firewall must allow port {port} from 172.16.0.0/12."
            ));
        }
        write(
            &target,
            &file,
            &format!("{MARK}{:#}\n", panel_config(&host, &port)),
        )
        .await?;
    }
    let host = ascii_host(host);
    let saved = sqlx::query(r#"update "webServerSettings" set host = $1, https = $2, "certificateType" = $3::"certificateType""#)
        .bind(&host)
        .bind(host.is_some())
        .bind(if host.is_some() { "letsencrypt" } else { "none" })
        .execute(&app.pool)
        .await?;
    if saved.rows_affected() == 0 {
        sqlx::query(r#"insert into "webServerSettings" (id, host, https, "certificateType") values ($1, $2, $3, $4::"certificateType")"#)
            .bind(crate::util::random(21))
            .bind(&host)
            .bind(host.is_some())
            .bind(if host.is_some() { "letsencrypt" } else { "none" })
            .execute(&app.pool)
            .await?;
    }
    Ok(Redirect::to("/servers/local/web"))
}

/// Leaves the domain as the only way in. Only a browser that came through it may ask for that.
pub async fn close_panel(
    State(app): State<App>,
    actor: Actor,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
) -> AppResult<Redirect> {
    let (_, target) = servers::open(&app, &actor, "local").await?;
    if !crate::quick_connect::https(peer, &headers) || panel_host(&app.pool).await?.is_none() {
        return bad(
            "Open OpenDeploy at its own domain with HTTPS first, so that it is certain to work.",
        );
    }
    if !app.jobs.lock().unwrap().is_empty() {
        return bad(
            "OpenDeploy starts again for this, which would stop what is running now. Try again when it has finished.",
        );
    }
    let port = firewall::panel_port();
    let state = app.clone();
    let url = jobs::spawn(
        &app,
        &actor,
        format!("Close port {port}"),
        move |job| async move {
            target
                .root_job(
                    &format!(
                        r"set -e
grep -q '^HOST=' {SETTINGS} || echo HOST= >> {SETTINGS}
sed -i 's/^HOST=.*/HOST=127.0.0.1/' {SETTINGS}
if command -v ufw >/dev/null; then
  ufw allow from 172.16.0.0/12 to any port {port} proto tcp
  ufw delete allow {port}/tcp || true
fi"
                    ),
                    None,
                    &job,
                )
                .await?;
            job.line("\nOpenDeploy starts again now. This page is back in a moment.");
            // Leaves the page that shows this log the time to fetch the last line.
            tokio::time::sleep(std::time::Duration::from_secs(4)).await;
            jobs::finish_early(&state, &job).await?;
            target
                .root("systemctl --no-block restart opendeploy")
                .await?
                .ok()?;
            Ok(())
        },
    )
    .await?;
    Ok(Redirect::to(&url))
}

#[derive(Deserialize)]
pub struct AddressInput {
    ip: String,
}

/// Prints the address used to reach the internet, or the one the internet sees behind a NAT.
pub const OWN_ADDRESS: &str =
    r"ip -4 route get 1.1.1.1 2>/dev/null | sed -n 's/.* src \([0-9.]*\).*/\1/p'";
pub const PRIVATE: &str = "10.*|127.*|169.254.*|192.168.*|172.1[6-9].*|172.2[0-9].*|172.3[01].*|100.6[4-9].*|100.[7-9][0-9].*|100.1[01][0-9].*|100.12[0-7].*";

/// Saved as the address of a machine that only its own user reaches, such as a computer at home.
pub const HERE: &str = "127.0.0.1";

/// Prints yes if this machine is behind the public address that the internet sees, and not just some
/// router. Only a server gets an answer from its own Traefik there.
fn reaches_itself(ip: &str) -> String {
    let check = json!({"http": {
        "routers": {"opendeploy-check": {
            "rule": "Path(`/.well-known/opendeploy-WORD`)", "entryPoints": ["web"],
            "service": "noop@internal", "middlewares": ["opendeploy-check"],
        }},
        "middlewares": {"opendeploy-check": {
            "redirectRegex": {"regex": ".*", "replacement": "http://WORD.invalid/"},
        }},
    }});
    format!(
        r#"case "$({OWN_ADDRESS})" in ''|{PRIVATE}) ;; *) echo yes; exit 0 ;; esac
word=$(od -An -N16 -tx1 /dev/urandom | tr -d ' \n')
file={DYNAMIC}/opendeploy-check.yml
trap 'rm -f "$file"' EXIT
printf %s {} | sed "s/WORD/$word/g" > "$file"
answers() {{ curl -s --noproxy '*' --max-time 4 -o /dev/null -w '%{{redirect_url}}' "http://$1/.well-known/opendeploy-$word" | grep -q "$word"; }}
i=0
until answers 127.0.0.1; do i=$((i+1)); [ $i -lt 15 ] || exit 0; sleep 1; done
if answers {}; then echo yes; fi"#,
        quote(&check.to_string()),
        quote(ip)
    )
}

async fn find_address(target: &Target) -> AppResult<Option<String>> {
    let script = format!(
        r#"own=$({OWN_ADDRESS})
case "$own" in
  ''|{PRIVATE})
    curl -4fsS --max-time 10 https://api.ipify.org || curl -6fsS --max-time 10 https://api6.ipify.org ;;
  *) echo "$own" ;;
esac"#
    );
    let ip = target.root(&script).await?.ok().unwrap_or_default();
    let ip = ip.trim().parse::<std::net::IpAddr>();
    Ok(ip.ok().map(|ip| ip.to_string()))
}

pub async fn detect_panel_address(State(app): State<App>, actor: Actor) -> AppResult<Redirect> {
    let (_, target) = servers::open(&app, &actor, "local").await?;
    let Some(ip) = find_address(&target).await? else {
        return bad("The address could not be found out. Enter it yourself.");
    };
    set_panel_address(State(app), actor, Form(AddressInput { ip })).await
}

/// Saves the address of this machine unless one is known.
pub async fn learn_address(app: &App, target: &Target, job: &Job) -> AppResult<()> {
    if servers::address(app, None).await?.is_some() {
        return Ok(());
    }
    if let Some(ip) = find_address(target).await?
        && target.root(&reaches_itself(&ip)).await?.stdout.trim() == "yes"
    {
        save_address(app, Some(&ip)).await?;
        job.line(&format!("The address of this server is {ip}."));
        return Ok(());
    }
    save_address(app, Some(HERE)).await?;
    job.line("Nobody outside can reach this machine directly, which is normal for a computer at home or in an office. Free addresses of applications end in .localhost and work on this computer. To show an application to others, turn on its public link on the Domains page. If this is a server after all, enter its address on the Web server tab.");
    Ok(())
}

pub async fn set_up(target: &Target, email: &str, job: &Job) -> AppResult<()> {
    job.line("Setting up Traefik, which receives the visitors.");
    let setup = Setup::read(target).await?;
    let email = is_email(email).then_some(email);
    target
        .root_job(&install_script(email, &setup), Some(&setup.env_file()), job)
        .await
}

/// Writes the settings for the domain of this panel again, for installs from before the mark that
/// tells its requests apart.
pub async fn refresh_panel(app: &App) -> AppResult<()> {
    let host: Option<Option<String>> =
        sqlx::query_scalar(r#"select host from "webServerSettings" limit 1"#)
            .fetch_optional(&app.pool)
            .await?;
    let Some(host) = host.flatten().filter(|h| !h.is_empty()) else {
        return Ok(());
    };
    let file = format!("{DYNAMIC}/dokploy.yml");
    let now = Target::Local
        .root(&format!("cat {file} 2>/dev/null"))
        .await?
        .stdout;
    let port = std::env::var("PORT").unwrap_or_else(|_| "3000".into());
    let new = format!("{MARK}{:#}\n", panel_config(&host, &port));
    if now.starts_with(MARK) && now != new {
        write(&Target::Local, &file, &new).await?;
    }
    Ok(())
}

async fn save_address(app: &App, ip: Option<&str>) -> AppResult<()> {
    let saved = sqlx::query(r#"update "webServerSettings" set "serverIp" = $1"#)
        .bind(ip)
        .execute(&app.pool)
        .await?;
    if saved.rows_affected() == 0 {
        sqlx::query(r#"insert into "webServerSettings" (id, "serverIp") values ($1, $2)"#)
            .bind(crate::util::random(21))
            .bind(ip)
            .execute(&app.pool)
            .await?;
    }
    Ok(())
}

pub async fn set_panel_address(
    State(app): State<App>,
    actor: Actor,
    Form(i): Form<AddressInput>,
) -> AppResult<Redirect> {
    servers::open(&app, &actor, "local").await?;
    let ip = match i.ip.trim() {
        "" => None,
        ip => match ip.parse::<std::net::IpAddr>() {
            Ok(ip) => Some(ip.to_string()),
            Err(_) => return bad("Enter an IP address such as 203.0.113.5."),
        },
    };
    save_address(&app, ip.as_deref()).await?;
    Ok(Redirect::to("/servers/local/web"))
}

/// Whether another service on the same server already answers for this host and path.
pub async fn in_use(
    pool: &PgPool,
    server: Option<&str>,
    host: &str,
    path: &str,
    except: &str,
) -> AppResult<bool> {
    let taken: bool = sqlx::query_scalar(
        r#"select exists(select 1 from domain d
             left join application a on a."applicationId" = d."applicationId"
             left join compose c on c."composeId" = d."composeId"
             left join preview_deployments p on p."previewDeploymentId" = d."previewDeploymentId"
             left join application v on v."applicationId" = p."applicationId"
             where coalesce(a."applicationId", c."composeId", v."applicationId") is not null
               and coalesce(a."serverId", c."serverId", v."serverId") is not distinct from $1
               and lower(d.host) = $2 and coalesce(nullif(d.path, ''), '/') = $3 and d."domainId" <> $4)"#,
    )
    .bind(server)
    .bind(host)
    .bind(path)
    .bind(except)
    .fetch_one(pool)
    .await?;
    Ok(taken
        || (server.is_none()
            && !except.is_empty()
            && panel_host(pool).await?.as_deref() == Some(host)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn old_versions_are_recognized() {
        for (image, expected) in [
            ("traefik:v3.6.99", Some(true)),
            ("docker.io/library/traefik:2.11.0", Some(true)),
            ("traefik:v3.10.0", Some(false)),
            ("traefik:v3", None),
            ("traefik:latest", None),
            ("localhost:5000/traefik", None),
        ] {
            assert_eq!(outdated(image), expected, "{image}");
        }
        assert_eq!(outdated(&format!("traefik:v{VERSION}")), Some(false));
    }

    fn domain(extra: Value) -> Value {
        let mut d = json!({
            "host": "shop.example.com", "path": "/", "port": 80, "https": false, "enabled": true,
            "uniqueConfigKey": 7, "certificateType": "none",
        });
        d.as_object_mut()
            .unwrap()
            .extend(extra.as_object().unwrap().clone());
        d
    }

    fn routes(d: Value) -> Routes {
        Routes {
            app_name: "web".into(),
            domains: vec![d],
            ..Default::default()
        }
    }

    #[test]
    fn plain_http() {
        let c = config(&routes(domain(json!({})))).unwrap().unwrap();
        let r = &c["http"]["routers"]["web-router-7"];
        assert_eq!(r["rule"], "Host(`shop.example.com`)");
        assert_eq!(r["entryPoints"], json!(["web"]));
        assert_eq!(
            c["http"]["services"]["web-service-7"]["loadBalancer"]["servers"][0]["url"],
            "http://web:80"
        );
    }

    #[test]
    fn https_redirects_and_keeps_the_password_on_the_secure_router() {
        let mut r = routes(domain(json!({
            "https": true, "certificateType": "letsencrypt", "path": "/api", "stripPath": true, "internalPath": "/v1",
        })));
        r.users = vec!["u:hash".into()];
        let c = config(&r).unwrap().unwrap();
        let http = &c["http"];
        assert_eq!(
            http["routers"]["web-router-7"]["middlewares"],
            json!(["web-https"])
        );
        let secure = &http["routers"]["web-router-websecure-7"];
        assert_eq!(
            secure["middlewares"],
            json!(["web-strip-7", "web-prefix-7", "web-users"])
        );
        assert_eq!(secure["tls"]["certResolver"], "letsencrypt");
        assert_eq!(
            secure["rule"],
            "Host(`shop.example.com`) && PathPrefix(`/api`)"
        );
        for name in ["web-https", "web-strip-7", "web-prefix-7", "web-users"] {
            assert!(http["middlewares"][name].is_object(), "{name}");
        }
    }

    #[test]
    fn unsafe_or_gated_domains_are_refused() {
        for bad in [
            json!({"host": "a`) || Host(`b.c"}),
            json!({"path": "/x`) || PathPrefix(`/"}),
            json!({"forwardAuthEnabled": true}),
        ] {
            assert!(config(&routes(domain(bad))).is_err());
        }
        assert!(
            config(&routes(domain(json!({"enabled": false}))))
                .unwrap()
                .is_none()
        );
    }

    #[test]
    fn international_names_become_ascii() {
        assert_eq!(
            ascii_host("тест.рф").as_deref(),
            Some("xn--e1aybc.xn--p1ai")
        );
        assert_eq!(
            ascii_host("Shop.Example.com.").as_deref(),
            Some("shop.example.com")
        );
        assert_eq!(ascii_host("*.example.com"), None);
        assert_eq!(ascii_host("localhost"), None);
    }

    #[test]
    fn install_script_is_valid_shell() {
        let ok = std::process::Command::new("sh")
            .args([
                "-n",
                "-c",
                &install_script(Some("a@b.co"), &Setup::default()),
            ])
            .status()
            .unwrap();
        assert!(ok.success());
        assert!(!is_email("a\"b@c.d") && !is_email("a@b") && is_email("a.b+c@d.example"));
    }
}
