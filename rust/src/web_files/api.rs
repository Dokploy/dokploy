//! Traefik's files, ports, variables and dashboard in the public API.

use super::*;
use crate::api::{Input, Operation, done, get, post, started};
use crate::error::AppError;
use crate::swarm;

const FILES: &str = "/servers/{id}/web/files";
const SETUP: &str = "/servers/{id}/web/setup";

pub const OPERATIONS: &[Operation] = &[
    get(
        "settings.readDirectories",
        FILES,
        "serverId",
        "Names of Traefik's files",
    ),
    get(
        "settings.readTraefikFile",
        FILES,
        "path! serverId",
        "One of Traefik's files, such as dynamic/middlewares.yml",
    ),
    post(
        "settings.updateTraefikFile",
        FILES,
        "path! traefikConfig! serverId",
        "Write one of Traefik's files. traefik.yml restarts Traefik",
    ),
    get(
        "settings.readTraefikConfig",
        FILES,
        "serverId",
        "The main settings of Traefik",
    ),
    post(
        "settings.updateTraefikConfig",
        FILES,
        "traefikConfig! serverId",
        "Change the main settings of Traefik and restart it",
    ),
    get(
        "settings.readTraefikEnv",
        SETUP,
        "serverId",
        "Variables of Traefik",
    ),
    post(
        "settings.writeTraefikEnv",
        SETUP,
        "env serverId",
        "Change the variables of Traefik and start it again",
    ),
    get(
        "settings.getTraefikPorts",
        SETUP,
        "serverId",
        "Ports of Traefik besides 80 and 443",
    ),
    post(
        "settings.updateTraefikPorts",
        SETUP,
        "additionalPorts serverId",
        "Change these ports and start Traefik again",
    ),
    get(
        "settings.haveTraefikDashboardPortEnabled",
        SETUP,
        "serverId",
        "Whether port 8080 of Traefik is open",
    ),
    post(
        "settings.toggleDashboard",
        "/servers/{id}/web/dashboard",
        "enableDashboard host username password https serverId",
        "Offer Traefik's dashboard on a domain with a password, or turn it off",
    ),
    get(
        "application.readTraefikConfig",
        "",
        "applicationId!",
        "What Traefik reads about an application",
    ),
    post(
        "application.updateTraefikConfig",
        "",
        "applicationId! traefikConfig!",
        "Change that file, until a domain of the application changes",
    ),
];

fn name(path: &str) -> &str {
    path.strip_prefix(ROOT)
        .unwrap_or(path)
        .trim_start_matches('/')
}

async fn write(
    app: &App,
    actor: Actor,
    server: &str,
    file: String,
    content: String,
) -> AppResult<Value> {
    if !is_file(&file) {
        return bad("Only Traefik's own files can be changed here.");
    }
    let (_, target) = servers::open(app, &actor, server).await?;
    let old = read(&target, &file).await?.unwrap_or_default();
    let main = file == MAIN;
    let input = SaveInput {
        file,
        content,
        seen: digest(&old),
    };
    let to = save(State(app.clone()), actor, Path(server.into()), Form(input)).await?;
    Ok(if main { started(to) } else { done() })
}

pub async fn run(app: App, actor: Actor, action: &str, i: Input) -> AppResult<Value> {
    let server = i.server();
    match action {
        "updateTraefikFile" => {
            let file = name(&i.text("path")).to_string();
            return write(&app, actor, &server, file, i.text("traefikConfig")).await;
        }
        "updateTraefikConfig" => {
            return write(&app, actor, &server, MAIN.into(), i.text("traefikConfig")).await;
        }
        _ => {}
    }
    let (_, target) = servers::open(&app, &actor, &server).await?;
    match action {
        "readDirectories" => return Ok(names(&target).await?.into()),
        "readTraefikFile" | "readTraefikConfig" => {
            let path = i.text("path");
            let file = if action == "readTraefikConfig" {
                MAIN
            } else {
                name(&path)
            };
            if !is_file(file) {
                return bad("Only Traefik's own files can be opened here.");
            }
            return Ok(read(&target, file).await?.into());
        }
        "toggleDashboard" => {
            if i.flag("enableDashboard") && i.text("host").trim().is_empty() {
                return bad(
                    "host, username and password are required, because this version offers the dashboard only on a domain with a password.",
                );
            }
            let input = DashboardInput {
                host: if i.flag("enableDashboard") {
                    i.text("host")
                } else {
                    String::new()
                },
                user: i.text("username"),
                password: i.text("password"),
                https: (!i.has("https") || i.flag("https")).then(|| "yes".into()),
            };
            let to = save_dashboard(State(app), actor, Path(server), Form(input)).await?;
            return Ok(if to.location().starts_with("/jobs/") {
                started(to)
            } else {
                done()
            });
        }
        _ => {}
    }
    let mut setup = Setup::read(&target).await?;
    match action {
        "readTraefikEnv" => return Ok(setup.env.join("\n").into()),
        "getTraefikPorts" => {
            let port = |(outside, inside, protocol): &(u16, u16, String)| json!({"publishedPort": outside, "targetPort": inside, "protocol": protocol});
            return Ok(setup.ports.iter().map(port).collect());
        }
        "haveTraefikDashboardPortEnabled" => {
            return Ok(setup
                .ports
                .iter()
                .any(|(_, inside, _)| *inside == 8080)
                .into());
        }
        "writeTraefikEnv" => setup.env = i.text("env").lines().map(str::to_string).collect(),
        _ => {
            let ports = i.object("additionalPorts");
            let Some(list) = ports.as_array() else {
                return bad("additionalPorts must be a list.");
            };
            setup.ports.clear();
            for p in list {
                let port = |field: &str| p[field].as_u64().and_then(|n| u16::try_from(n).ok());
                let (Some(outside), Some(inside)) = (port("publishedPort"), port("targetPort"))
                else {
                    return bad("Every port needs publishedPort and targetPort.");
                };
                let protocol = p["protocol"].as_str().unwrap_or("tcp").into();
                setup.ports.push((outside, inside, protocol));
            }
        }
    }
    let lines: Vec<String> = setup
        .ports
        .iter()
        .map(|(outside, inside, protocol)| format!("{outside}:{inside}/{protocol}"))
        .collect();
    let input = SetupInput {
        ports: lines.join("\n"),
        env: setup.env.join("\n"),
    };
    Ok(started(
        save_setup(State(app), actor, Path(server), Form(input)).await?,
    ))
}

pub async fn application(
    app: App,
    actor: Actor,
    action: &str,
    id: &str,
    i: Input,
) -> AppResult<Value> {
    let s = swarm::load(&app, &actor, "application", id).await?;
    let server = s.row["serverId"].as_str().unwrap_or("local").to_string();
    let reads = action == "readTraefikConfig";
    actor.check(reads, FILES, &server)?;
    let file = format!("dynamic/{}.yml", s.app_name()?);
    if !reads {
        return write(&app, actor, &server, file, i.text("traefikConfig")).await;
    }
    let (_, target) = servers::open(&app, &actor, &server).await?;
    match read(&target, &file).await? {
        Some(content) => Ok(content.into()),
        None => Err(AppError::NotFound),
    }
}
