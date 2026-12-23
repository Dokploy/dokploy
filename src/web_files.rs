//! Traefik settings beyond the domains: its files, more ports, variables and its dashboard.

pub mod api;

use axum::Form;
use axum::extract::{Path, Query, State};
use axum::response::Redirect;
use maud::{Html, html};
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

use crate::access::Actor;
use crate::apps::{check, code};
use crate::auth::hash_password;
use crate::error::{AppResult, bad};
use crate::exec::Target;
use crate::traefik::{self, MARK};
use crate::util::quote;
use crate::{App, servers, ui};

const ROOT: &str = "/etc/dokploy/traefik";
pub const MAIN: &str = "traefik.yml";
const DASHBOARD: &str = "dynamic/dokploy-dashboard.yml";

/// What the Traefik container was started with, apart from what every installation has.
#[derive(Default)]
pub struct Setup {
    /// Published port, port in the container and protocol.
    pub ports: Vec<(u16, u16, String)>,
    pub env: Vec<String>,
}

impl Setup {
    pub async fn read(target: &Target) -> AppResult<Self> {
        let out = target
            .root(
                "docker container inspect -f '{{json .}}' dokploy-traefik 2>/dev/null || echo null",
            )
            .await?
            .ok()?;
        let info: Value = serde_json::from_str(out.trim()).map_err(anyhow::Error::from)?;
        Ok(Self::from_docker(&info))
    }

    fn from_docker(info: &Value) -> Self {
        let mut ports = Vec::new();
        for (inside, bindings) in info["HostConfig"]["PortBindings"]
            .as_object()
            .into_iter()
            .flatten()
        {
            let (port, protocol) = inside.split_once('/').unwrap_or((inside, "tcp"));
            for binding in bindings.as_array().into_iter().flatten() {
                let host = binding["HostPort"].as_str().and_then(|p| p.parse().ok());
                if let (Some(host), Ok(port)) = (host, port.parse())
                    && !matches!(port, 80 | 443)
                {
                    ports.push((host, port, protocol.to_string()));
                }
            }
        }
        ports.sort();
        let env = info["Config"]["Env"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|e| e.as_str())
            // Comes from the image.
            .filter(|e| !e.starts_with("PATH="))
            .map(str::to_string)
            .collect();
        Self { ports, env }
    }

    fn parse(ports: &str, env: &str) -> AppResult<Self> {
        let mut setup = Self::default();
        for line in ports.lines().map(str::trim).filter(|l| !l.is_empty()) {
            let (numbers, protocol) = line.split_once('/').unwrap_or((line, "tcp"));
            let (outside, inside) = numbers.split_once(':').unwrap_or((numbers, numbers));
            let (Ok(outside), Ok(inside)) = (outside.parse::<u16>(), inside.parse::<u16>()) else {
                return bad(format!("{line} is not valid. Write 8080 or 9000:8080/udp."));
            };
            if !matches!(protocol, "tcp" | "udp" | "sctp") || outside == 0 || inside == 0 {
                return bad(format!("{line} is not valid. Write 8080 or 9000:8080/udp."));
            }
            if matches!(outside, 80 | 443) || matches!(inside, 80 | 443) {
                return bad("Ports 80 and 443 are always open and cannot be listed.");
            }
            if setup
                .ports
                .iter()
                .any(|(o, i, p)| (*o == outside || *i == inside) && p == protocol)
            {
                return bad(format!("A port of {line} is listed twice."));
            }
            setup.ports.push((outside, inside, protocol.into()));
        }
        for line in env.lines().filter(|l| !l.trim().is_empty()) {
            let line = line.trim_end_matches('\r');
            let name = line.split_once('=').map_or("", |(name, _)| name);
            let valid = !name.is_empty()
                && !name.starts_with(|c: char| c.is_ascii_digit())
                && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_');
            if !valid || name == "PATH" {
                return bad("Write one variable per line, such as CF_DNS_API_TOKEN=secret.");
            }
            setup.env.push(line.into());
        }
        Ok(setup)
    }

    pub fn port_flags(&self) -> String {
        self.ports
            .iter()
            .map(|(outside, inside, protocol)| format!(" -p {outside}:{inside}/{protocol}"))
            .collect()
    }

    /// The content of a `docker create --env-file`.
    pub fn env_file(&self) -> Vec<u8> {
        self.env.join("\n").into_bytes()
    }
}

fn is_file(name: &str) -> bool {
    let safe = |part: &str| {
        !part.is_empty()
            && !part.starts_with('.')
            && part
                .chars()
                .all(|c| c.is_alphanumeric() || "._-@ ".contains(c))
    };
    name == MAIN
        || name.strip_prefix("dynamic/").is_some_and(|rest| {
            rest.split('/').all(safe)
                && [".yml", ".yaml", ".toml"]
                    .iter()
                    .any(|end| rest.ends_with(end))
        })
}

/// Traefik ignores a file it cannot read, which would take its websites offline unnoticed.
fn check_syntax(name: &str, content: &str) -> Result<(), String> {
    // Files in the folder may be Go templates, which are valid only once Traefik fills them in.
    if name != MAIN && content.contains("{{") {
        return Ok(());
    }
    let result = if name.ends_with(".toml") {
        toml::from_str::<toml::Table>(content)
            .map(drop)
            .map_err(|e| e.to_string())
    } else {
        match serde_yaml_ng::from_str::<serde_yaml_ng::Value>(content) {
            Ok(v) if v.is_mapping() || (v.is_null() && name != MAIN) => Ok(()),
            Ok(_) => Err("it must contain settings such as http:".into()),
            Err(e) => Err(e.to_string()),
        }
    };
    result.map_err(|e| format!("The file is not valid: {e}. Nothing was changed."))
}

fn is_generated(content: &str) -> bool {
    content.starts_with(MARK)
}

fn digest(content: &str) -> String {
    hex::encode(Sha256::digest(content.as_bytes()))
}

pub async fn read(target: &Target, name: &str) -> AppResult<Option<String>> {
    let file = quote(&format!("{ROOT}/{name}"));
    let out = target
        .root(&format!(
            "[ -f {file} ] || exit 44; [ $(wc -c <{file}) -le 1000000 ] || {{ echo 'This file is too large to edit here.' >&2; exit 1; }}; cat {file}"
        ))
        .await?;
    if out.code == 44 {
        return Ok(None);
    }
    Ok(Some(out.ok()?))
}

#[derive(Deserialize)]
pub struct FileQuery {
    file: Option<String>,
}

async fn names(target: &Target) -> AppResult<Vec<String>> {
    let out = target
        .root(&format!(
            "cd {ROOT} 2>/dev/null || exit 0; find {MAIN} dynamic -maxdepth 4 -type f \\( -name '*.yml' -o -name '*.yaml' -o -name '*.toml' \\) 2>/dev/null | sort"
        ))
        .await?
        .ok()?;
    Ok(out
        .lines()
        .filter(|n| is_file(n))
        .map(str::to_string)
        .collect())
}

pub async fn files(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Query(at): Query<FileQuery>,
) -> AppResult<Html> {
    let (view, target) = servers::open(&app, &actor, &id).await?;
    let base = format!("/servers/{id}/web/files");
    if let Some(name) = at.file {
        if !is_file(&name) {
            return bad("Only Traefik's own files can be opened here.");
        }
        let content = read(&target, &name).await?.unwrap_or_default();
        return Ok(ui::server_page(
            &actor,
            &view,
            "Web server",
            html! {
                p { a href=(base) { "All files" } }
                h2 { (name) }
                @if is_generated(&content) {
                    p { "OpenDeploy writes this file from its database. Your changes last only until a domain or another setting of this service changes." }
                }
                @if actor.is_admin() {
                    form method="post" action=(base) data-confirm=[(name == MAIN).then_some("Save and restart Traefik? Websites on this server are briefly offline.")] {
                        input type="hidden" name="file" value=(name);
                        input type="hidden" name="seen" value=(digest(&content));
                        (code("content", &content, "Content"))
                        button { @if name == MAIN { "Save and restart Traefik" } @else { "Save file" } }
                    }
                    @if name != MAIN {
                        (ui::action(&format!("{base}/delete"), "Delete", Some(&format!("Delete {name}? Websites it describes go offline.")), &[("file", &name)]))
                    }
                } @else { pre.log { (content) } }
            },
        ));
    }
    let names = names(&target).await?;
    Ok(ui::server_page(
        &actor,
        &view,
        "Web server",
        html! {
            @if actor.is_admin() { p { a href=(format!("/servers/{id}/web")) { "Back" } } }
            h2 { "Traefik files" }
            @if names.is_empty() { p.muted { "No files yet." } } @else {
                ul { @for name in &names {
                    li { a href=(format!("{base}?{}", serde_urlencoded::to_string([("file", name)]).unwrap_or_default())) { (name) } }
                } }
            }
            p.muted { (MAIN) " holds the entry points and certificate providers. Traefik reads the files in dynamic at once when they change." }
            @if actor.is_admin() {
                h3 { "New file" }
                form method="get" action=(base) {
                    label { "File name" input name="file" required value="dynamic/" placeholder="dynamic/my-routes.yml" autocapitalize="off"; }
                    button { "Create file" }
                }
            }
        },
    ))
}

#[derive(Deserialize)]
pub struct SaveInput {
    file: String,
    content: String,
    seen: String,
}

/// Traefik's complaints during the last seconds, without those about certificates.
async fn complaints(target: &Target) -> AppResult<String> {
    let out = target
        .root("sleep 2; docker logs --since 4s dokploy-traefik 2>&1 | grep -E 'ERR|level=error' | grep -vi acme | tail -n 5 || true")
        .await?;
    Ok(out.stdout)
}

pub async fn save(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(i): Form<SaveInput>,
) -> AppResult<Redirect> {
    let (view, target) = servers::open(&app, &actor, &id).await?;
    if !is_file(&i.file) {
        return bad("The name must be dynamic/, then a name that ends in .yml, .yaml or .toml.");
    }
    let content = i.content.replace("\r\n", "\n");
    check_syntax(&i.file, &content).map_err(crate::error::AppError::BadRequest)?;
    let old = read(&target, &i.file).await?.unwrap_or_default();
    if digest(&old) != i.seen {
        return bad(
            "The file was changed after you opened it. Open it again and repeat your change.",
        );
    }
    if i.file == MAIN {
        let url = traefik::change(
            &app,
            &actor,
            &id,
            target,
            format!("Change the Traefik settings on {}", view.name),
            MAIN_SCRIPT.into(),
            Some(content.into_bytes()),
        )
        .await?;
        return Ok(Redirect::to(&url));
    }
    traefik::write(&target, &format!("{ROOT}/{}", i.file), &content).await?;
    let complaints = complaints(&target).await?;
    if !complaints.trim().is_empty() {
        return bad(format!(
            "The file was saved, but Traefik reports:\n{complaints}"
        ));
    }
    Ok(Redirect::to(&format!(
        "/servers/{id}/web/files?{}",
        serde_urlencoded::to_string([("file", &i.file)]).unwrap_or_default()
    )))
}

/// The container mounts this very file, so it is overwritten and not replaced.
pub const MAIN_SCRIPT: &str = r#"set -e
main=/etc/dokploy/traefik/traefik.yml
cat > "$main.new"
if ! docker container inspect dokploy-traefik >/dev/null 2>&1; then cat "$main.new" > "$main"; rm "$main.new"; echo 'Saved.'; exit 0; fi
[ ! -f "$main" ] || cp -p "$main" "$main.previous"
cat "$main.new" > "$main"; rm "$main.new"
started() { docker inspect -f '{{.State.Running}} {{.State.StartedAt}}' dokploy-traefik; }
docker restart dokploy-traefik >/dev/null
sleep 3; first=$(started); sleep 3
case "$first" in true*) [ "$first" != "$(started)" ] || { echo 'Traefik runs with the new settings.'; exit 0; } ;; esac
echo 'Traefik did not start with these settings. Its last messages:' >&2
docker logs --tail 5 dokploy-traefik >&2 2>&1 || true
if [ -f "$main.previous" ]; then
  cat "$main.previous" > "$main"
  docker restart dokploy-traefik >/dev/null
  echo 'The previous settings are back.' >&2
fi
exit 1
"#;

#[derive(Deserialize)]
pub struct DeleteInput {
    file: String,
}

pub async fn delete(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(i): Form<DeleteInput>,
) -> AppResult<Redirect> {
    let (_, target) = servers::open(&app, &actor, &id).await?;
    if !is_file(&i.file) || i.file == MAIN {
        return bad("This file cannot be deleted.");
    }
    target
        .root(&format!("rm -f {}", quote(&format!("{ROOT}/{}", i.file))))
        .await?
        .ok()?;
    Ok(Redirect::to(&format!("/servers/{id}/web/files")))
}

/// The forms on the web server page.
pub async fn section(target: &Target, base: &str) -> AppResult<Html> {
    let setup = Setup::read(target).await?;
    let ports: Vec<String> = setup
        .ports
        .iter()
        .map(|(o, i, p)| format!("{o}:{i}/{p}"))
        .collect();
    let dashboard = read(target, DASHBOARD).await?;
    let host = dashboard.as_deref().and_then(dashboard_host);
    Ok(html! {
        h2 { "Files" }
        p { a href=(format!("{base}/files")) { "Edit Traefik's files" } }
        h2 { "Requests" }
        p { a href=(format!("{base}/requests")) { "See the requests to the websites on this server" } }
        h2 { "More ports and variables" }
        form method="post" action=(format!("{base}/setup")) data-confirm="Start Traefik again with these settings? Websites on this server are offline for some seconds." {
            label { "Ports besides 80 and 443, one per line, such as 9000:8080/tcp"
                textarea name="ports" spellcheck="false" { "\n" (ports.join("\n")) } }
            (code("env", &setup.env.join("\n"), "Variables, one NAME=value per line, such as the key of a DNS provider for certificates"))
            button { "Save and restart Traefik" }
        }
        p.muted { "A port only answers when " (MAIN) " has an entry point for it. Docker opens these ports past the firewall of the server." }
        h2 { "Traefik dashboard" }
        form method="post" action=(format!("{base}/dashboard")) {
            label { "Domain (empty to turn it off)" input name="host" value=[host] placeholder="traefik.example.com" autocapitalize="off"; }
            label { "User name" input name="user" autocomplete="off" autocapitalize="off"; }
            label { "Password" input name="password" type="password" autocomplete="new-password"; }
            (check("https", true, "HTTPS with a certificate from Let's Encrypt"))
            button { "Save dashboard" }
        }
    })
}

#[derive(Deserialize)]
pub struct SetupInput {
    ports: String,
    env: String,
}

pub async fn save_setup(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(i): Form<SetupInput>,
) -> AppResult<Redirect> {
    let (view, target) = servers::open(&app, &actor, &id).await?;
    let setup = Setup::parse(&i.ports, &i.env)?;
    let url = traefik::change(
        &app,
        &actor,
        &id,
        target,
        format!("Change the ports and variables of Traefik on {}", view.name),
        traefik::install_script(None, &setup),
        Some(setup.env_file()),
    )
    .await?;
    Ok(Redirect::to(&url))
}

fn dashboard_config(host: &str, user: &str, https: bool) -> Value {
    let rule = format!("Host(`{host}`)");
    let chain = json!(["dokploy-dashboard-users", "dokploy-dashboard-start"]);
    let mut router = json!({
        "rule": rule, "service": "api@internal", "entryPoints": ["web"], "middlewares": chain,
    });
    let mut http = json!({"middlewares": {
        "dokploy-dashboard-users": {"basicAuth": {"removeHeader": true, "users": [user]}},
        "dokploy-dashboard-start": {"redirectRegex": {
            "regex": "^(https?://[^/]+)/?$", "replacement": "${1}/dashboard/",
        }},
    }});
    if https {
        router["entryPoints"] = json!(["websecure"]);
        router["tls"] = json!({"certResolver": "letsencrypt"});
        http["middlewares"]["dokploy-dashboard-https"] =
            json!({"redirectScheme": {"scheme": "https", "permanent": true}});
        http["routers"]["dokploy-dashboard-http"] = json!({
            "rule": rule, "service": "api@internal", "entryPoints": ["web"], "middlewares": ["dokploy-dashboard-https"],
        });
    }
    http["routers"]["dokploy-dashboard"] = router;
    json!({"http": http})
}

fn dashboard_host(text: &str) -> Option<String> {
    let config: serde_yaml_ng::Value = serde_yaml_ng::from_str(text).ok()?;
    let rule = config["http"]["routers"]["dokploy-dashboard"]["rule"].as_str()?;
    Some(rule.strip_prefix("Host(`")?.strip_suffix("`)")?.into())
}

/// Turns on Traefik's API, without which there is no dashboard. `None` when it already is.
fn with_api(main: &str) -> Result<Option<String>, String> {
    let config: serde_yaml_ng::Value = serde_yaml_ng::from_str(main)
        .map_err(|e| format!("{MAIN} is not valid: {e}. Correct it first."))?;
    if !config["api"].is_null() {
        return Ok(None);
    }
    if let Ok(mut config) = serde_json::from_str::<Value>(main) {
        config["api"] = json!({"dashboard": true});
        return Ok(Some(format!("{config:#}\n")));
    }
    Ok(Some(format!(
        "{}\napi:\n  dashboard: true\n",
        main.trim_end()
    )))
}

#[derive(Deserialize)]
pub struct DashboardInput {
    host: String,
    user: String,
    password: String,
    https: Option<String>,
}

pub async fn save_dashboard(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(i): Form<DashboardInput>,
) -> AppResult<Redirect> {
    let (view, target) = servers::open(&app, &actor, &id).await?;
    let file = format!("{ROOT}/{DASHBOARD}");
    let back = Redirect::to(&format!("/servers/{id}/web"));
    if i.host.trim().is_empty() {
        target.root(&format!("rm -f {file}")).await?.ok()?;
        return Ok(back);
    }
    let Some(host) = traefik::ascii_host(&i.host) else {
        return bad("Enter a domain such as traefik.example.com.");
    };
    let server = Some(id.as_str()).filter(|s| *s != "local");
    let panel = traefik::panel_host(&app.pool).await?;
    if traefik::in_use(&app.pool, server, &host, "/", "").await?
        || (server.is_none() && panel.as_deref() == Some(&host))
    {
        return bad("Another service on this server already uses this domain.");
    }
    let user = i.user.trim();
    if user.is_empty() || user.contains(|c: char| c == ':' || c.is_whitespace() || c.is_control()) {
        return bad("Enter a user name without spaces and colons.");
    }
    let Some(main) = read(&target, MAIN).await? else {
        return bad("Install Traefik first.");
    };
    let main = with_api(&main).map_err(crate::error::AppError::BadRequest)?;
    let users = format!("{user}:{}", hash_password(i.password).await?);
    let config = dashboard_config(&host, &users, i.https.is_some());
    traefik::write(&target, &file, &format!("{config:#}\n")).await?;
    let Some(main) = main else {
        return Ok(back);
    };
    let url = traefik::change(
        &app,
        &actor,
        &id,
        target,
        format!("Turn on the Traefik dashboard on {}", view.name),
        MAIN_SCRIPT.into(),
        Some(main.into_bytes()),
    )
    .await?;
    Ok(Redirect::to(&url))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_traefik_files() {
        for good in [
            "traefik.yml",
            "dynamic/a.yml",
            "dynamic/certificates/x/certificate.yml",
            "dynamic/b.toml",
        ] {
            assert!(is_file(good), "{good}");
        }
        for wrong in [
            "",
            "dynamic/",
            "dynamic/acme.json",
            "dynamic/../../x.yml",
            "dynamic//x.yml",
            "/etc/x.yml",
            "dynamic/.x.yml",
            "traefik.yml.previous",
            "dynamic/$(id).yml",
        ] {
            assert!(!is_file(wrong), "{wrong}");
        }
    }

    #[test]
    fn broken_files_are_noticed() {
        assert!(check_syntax("dynamic/a.yml", "http:\n  routers: {}\n").is_ok());
        assert!(check_syntax("dynamic/a.yml", "http: [").is_err());
        assert!(check_syntax("dynamic/a.yml", "hello").is_err());
        assert!(check_syntax("dynamic/a.yml", "{{ range $i }}\n").is_ok());
        assert!(check_syntax(MAIN, "").is_err());
        assert!(check_syntax("dynamic/a.toml", "a = [").is_err());
        assert!(check_syntax("dynamic/a.toml", "[http]\n").is_ok());
    }

    #[test]
    fn setup_survives_a_round_trip() {
        let s = Setup::from_docker(&json!({
            "HostConfig": {"PortBindings": {
                "80/tcp": [{"HostPort": "80"}], "443/udp": [{"HostPort": "443"}],
                "8080/tcp": [{"HostPort": "9000"}], "53/udp": [{"HostPort": "53"}],
            }},
            "Config": {"Env": ["PATH=/bin", "TOKEN=a=b c"]},
        }));
        assert_eq!(s.port_flags(), " -p 53:53/udp -p 9000:8080/tcp");
        assert_eq!(s.env, ["TOKEN=a=b c"]);
        assert!(Setup::from_docker(&Value::Null).ports.is_empty());
        let s = Setup::parse("8080\r\n9000:90/udp\n", "A=1\r\nB_2=x=y\n").unwrap();
        assert_eq!(s.port_flags(), " -p 8080:8080/tcp -p 9000:90/udp");
        assert_eq!(s.env_file(), b"A=1\nB_2=x=y");
        for ports in ["80", "a", "0", "1:2/x", "8080\n8080", "443:8443", "70000"] {
            assert!(Setup::parse(ports, "").is_err(), "{ports}");
        }
        for env in ["A", "=x", "1A=x", "A B=x", "PATH=/x"] {
            assert!(Setup::parse("", env).is_err(), "{env}");
        }
    }

    #[test]
    fn dashboard_needs_the_api_once() {
        let c = dashboard_config("t.example.com", "u:hash", true);
        assert_eq!(
            dashboard_host(&c.to_string()).as_deref(),
            Some("t.example.com")
        );
        assert!(with_api("api:\n  insecure: true\n").unwrap().is_none());
        let json = with_api("{\"log\": {}}").unwrap().unwrap();
        assert!(with_api(&json).unwrap().is_none());
        let yaml = with_api("log: {} # why\n").unwrap().unwrap();
        assert!(yaml.contains("# why") && with_api(&yaml).unwrap().is_none());
    }
}
