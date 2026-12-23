//! The machines that a server's Docker Swarm consists of. OpenDeploy manages a Swarm through one of
//! its managers; the other machines need no entry in the list of servers.

use axum::Form;
use axum::extract::{Path, State};
use axum::response::Redirect;
use maud::{Html, html};
use serde::Deserialize;
use serde_json::Value;

use crate::access::Actor;
use crate::error::{AppResult, bad};
use crate::exec::Target;
use crate::storage::human_size;
use crate::util::quote;
use crate::{App, jobs, servers, ui};

const LIST: &str = r#"[ "$(docker info --format '{{.Swarm.ControlAvailable}}')" = true ] || { echo 'This server is not a manager of a Swarm. Open the page of a manager.' >&2; exit 1; }
docker info --format '{{.Swarm.NodeID}}'
docker node ls -q | xargs docker node inspect --format '{{json .}}'
echo --tasks--
for node in $(docker node ls -q); do
  docker node ps "$node" --no-trunc --filter desired-state=running --filter desired-state=ready --format "{\"node\":\"$node\",\"task\":{{json .}}}"
done"#;

struct Task {
    node: String,
    name: String,
    image: String,
    state: String,
    error: String,
}

struct Swarm {
    /// The node that this page talks to.
    own: String,
    nodes: Vec<Value>,
    tasks: Vec<Task>,
}

fn parse(text: &str) -> Swarm {
    let (nodes, tasks) = text.split_once("--tasks--\n").unwrap_or((text, ""));
    let (own, nodes) = nodes.split_once('\n').unwrap_or((nodes, ""));
    let json = |text: &str| -> Vec<Value> {
        text.lines()
            .filter_map(|l| serde_json::from_str(l).ok())
            .collect()
    };
    let mut nodes = json(nodes);
    nodes.sort_by_key(|n| hostname(n).to_lowercase());
    let tasks = json(tasks)
        .iter()
        .map(|t| {
            let get = |key: &str| t["task"][key].as_str().unwrap_or("").to_string();
            let image = get("Image");
            Task {
                node: t["node"].as_str().unwrap_or("").into(),
                name: get("Name"),
                image: image.split('@').next().unwrap_or("").into(),
                state: get("CurrentState"),
                error: get("Error"),
            }
        })
        .collect();
    Swarm {
        own: own.trim().into(),
        nodes,
        tasks,
    }
}

fn hostname(node: &Value) -> &str {
    node["Description"]["Hostname"].as_str().unwrap_or("")
}

fn labels(node: &Value) -> String {
    let labels = node["Spec"]["Labels"].as_object().into_iter().flatten();
    labels
        .map(|(k, v)| format!("{k}={}", v.as_str().unwrap_or("")))
        .collect::<Vec<_>>()
        .join("\n")
}

fn details(swarm: &Swarm, node: &Value, url: &str) -> Html {
    let id = node["ID"].as_str().unwrap_or("");
    let about = &node["Description"];
    let platform = &about["Platform"];
    let manager = node["Spec"]["Role"] == "manager";
    let active = node["Spec"]["Availability"] == "active";
    let own = id == swarm.own;
    let act = |action: &str, label: &str, confirm: Option<&str>| {
        ui::action(url, label, confirm, &[("node", id), ("action", action)])
    };
    let tasks: Vec<&Task> = swarm.tasks.iter().filter(|t| t.node == id).collect();
    html! {
        section {
            h2 { (hostname(node)) @if own { " (this server)" } }
            p {
                (ui::badge(node["Status"]["State"].as_str().unwrap_or("")))
                " " (if manager { "Manager" } else { "Worker" })
                @if node["ManagerStatus"]["Leader"] == true { ", leader" }
                ", " (node["Status"]["Addr"].as_str().unwrap_or(""))
                ", " (about["Resources"]["NanoCPUs"].as_f64().unwrap_or(0.0) / 1e9) " CPUs, "
                (human_size(about["Resources"]["MemoryBytes"].as_u64().unwrap_or(0))) " memory, "
                (platform["OS"].as_str().unwrap_or("")) "/" (platform["Architecture"].as_str().unwrap_or(""))
                ", Docker " (about["Engine"]["EngineVersion"].as_str().unwrap_or(""))
            }
            @if !active { p.error { "It takes no containers at the moment." } }
            @if active {
                (act("drain", "Move its containers away", Some("Stop all containers of the Swarm on this machine and start them on others? Volumes do not move with them.")))
            } @else { (act("active", "Let it take containers", None)) }
            @if manager && !own { (act("demote", "Make it a worker", None)) }
            @if !manager { (act("promote", "Make it a manager", Some("A manager controls the whole Swarm and can read all of its secrets. Go on?"))) }
            @if !own { (act("remove", "Remove", Some("Remove this machine from the Swarm? Its containers start on other machines, without their volumes."))) }
            details {
                summary { "Labels" }
                form method="post" action=(url) {
                    input type="hidden" name="node" value=(id);
                    input type="hidden" name="action" value="labels";
                    label { "One name=value per line. Swarm settings of a service can ask for them, such as node.labels.zone==a" textarea name="labels" spellcheck="false" { "\n" (labels(node)) } }
                    button { "Save labels" }
                }
            }
            @if tasks.is_empty() { p.muted { "No containers of the Swarm run here." } } @else {
                (ui::table(&["Container", "Image", "State"], html! {
                    @for t in &tasks { tr { td { (t.name) } td { (t.image) } td { (t.state) @if !t.error.is_empty() { p.error { (t.error) } } } } }
                }))
            }
        }
    }
}

pub async fn show(State(app): State<App>, actor: Actor, Path(id): Path<String>) -> AppResult<Html> {
    let (view, target) = servers::open(&app, &actor, &id).await?;
    let swarm = parse(&target.root(LIST).await?.ok()?);
    let url = format!("/servers/{id}/nodes");
    Ok(ui::server_page(
        &actor,
        &view,
        "Swarm",
        html! {
            p { "Several machines can form one Swarm, which spreads services over them. To manage a machine on its own instead, add it under " a href="/servers" { "Servers" } "." }
            p.muted { "Another machine can only run images that it can download, so applications that are built here need a registry." }
            a href=(format!("{url}/join")) { "Add a machine" }
            @for node in &swarm.nodes { (details(&swarm, node, &url)) }
        },
    ))
}

/// The commands with which a machine joins, as a worker and as a manager, and the Docker version.
pub async fn join_commands(target: &Target) -> AppResult<(String, String, String, String)> {
    let script = "docker swarm join-token -q worker && docker swarm join-token -q manager && docker info --format '{{.Swarm.NodeAddr}}' && docker version --format '{{.Server.Version}}'";
    let text = target.root_secret(script).await?.ok()?;
    let [worker, manager, address, version] = text.lines().collect::<Vec<_>>()[..] else {
        return bad("Docker gave no command for joining.");
    };
    let port = match address.contains(':') {
        true => format!("[{address}]:2377"),
        false => format!("{address}:2377"),
    };
    let command = |token: &str| format!("docker swarm join --token {token} {port}");
    Ok((
        command(worker),
        command(manager),
        address.into(),
        version.into(),
    ))
}

pub async fn join(State(app): State<App>, actor: Actor, Path(id): Path<String>) -> AppResult<Html> {
    let (view, target) = servers::open(&app, &actor, &id).await?;
    let (worker, manager, address, version) = join_commands(&target).await?;
    Ok(ui::server_page(
        &actor,
        &view,
        "Swarm",
        html! {
            p { a href=(format!("/servers/{id}/nodes")) { "Back to the Swarm" } }
            ol {
                li { "Install Docker on the new machine, best in version " (version) ":" pre.log { "curl -sSL https://get.docker.com | sh -s -- --version " (version) } }
                li { "Open these ports between the machines only: 2377/tcp, 7946/tcp, 7946/udp and 4789/udp." }
                li { "Run one of these commands on it as root. As a worker, which is right for most machines:" pre.log { (worker) } "As a manager, which can control the whole Swarm:" pre.log { (manager) } }
            }
            @if address.starts_with("127.") { p.error { "This Swarm uses an address that other machines cannot reach, so they cannot join it." } }
            p.muted { "Whoever has a command can join the Swarm, and a manager gets full control. Keep them to yourself." }
            (ui::action(&format!("/servers/{id}/nodes"), "Make these commands invalid", Some("Create new commands? The old ones stop working. Machines that already joined stay."), &[("node", ""), ("action", "rotate")]))
        },
    ))
}

#[derive(Deserialize)]
pub struct NodeInput {
    node: String,
    action: String,
    #[serde(default)]
    labels: String,
}

fn is_label(name: &str) -> bool {
    !name.is_empty()
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "._-/".contains(c))
        && !name.starts_with('-')
}

fn label_script(node: &Value, text: &str) -> AppResult<String> {
    let mut wanted = Vec::new();
    for line in text.lines().map(str::trim).filter(|l| !l.is_empty()) {
        match line.split_once('=') {
            Some((name, value)) if is_label(name.trim()) => {
                wanted.push((name.trim(), value.trim()));
            }
            _ => return bad(format!("{line} is not valid. Write it like name=value.")),
        }
    }
    let mut script = "docker node update".to_string();
    let old = node["Spec"]["Labels"].as_object().into_iter().flatten();
    for (name, _) in old.filter(|(n, _)| !wanted.iter().any(|(w, _)| w == n)) {
        script += &format!(" --label-rm {}", quote(name));
    }
    for (name, value) in wanted {
        script += &format!(" --label-add {}", quote(&format!("{name}={value}")));
    }
    Ok(script)
}

pub async fn act(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(i): Form<NodeInput>,
) -> AppResult<Redirect> {
    let (view, target) = servers::open(&app, &actor, &id).await?;
    if i.action == "rotate" {
        let script = "docker swarm join-token --rotate -q worker >/dev/null && docker swarm join-token --rotate -q manager >/dev/null";
        target.root(script).await?.ok()?;
        return Ok(Redirect::to(&format!("/servers/{id}/nodes/join")));
    }
    let swarm = parse(&target.root(LIST).await?.ok()?);
    let Some(node) = swarm.nodes.iter().find(|n| n["ID"] == i.node.as_str()) else {
        return bad("This machine is no longer part of the Swarm.");
    };
    if i.node == swarm.own && matches!(i.action.as_str(), "demote" | "remove") {
        return bad(
            "OpenDeploy manages the Swarm through this machine, so it must stay a manager.",
        );
    }
    let own = swarm.nodes.iter().find(|n| n["ID"] == swarm.own.as_str());
    let address = own.and_then(|n| n["ManagerStatus"]["Addr"].as_str());
    // Docker accepts this, and can then neither demote nor remove the new manager.
    if i.action == "promote" && address.is_none_or(|a| a.starts_with("127.")) {
        return bad(
            "This Swarm uses an address that other machines cannot reach, so it cannot have a second manager.",
        );
    }
    let quoted = quote(&i.node);
    let (what, script) = match i.action.as_str() {
        "drain" => (
            "move containers away from",
            format!("docker node update --availability drain {quoted}"),
        ),
        "active" => (
            "allow containers on",
            format!("docker node update --availability active {quoted}"),
        ),
        "promote" => ("make a manager of", format!("docker node promote {quoted}")),
        "demote" => ("make a worker of", format!("docker node demote {quoted}")),
        "labels" => (
            "label",
            format!("{} {quoted}", label_script(node, &i.labels)?),
        ),
        // Draining first lets the containers stop in an orderly way while the machine answers.
        "remove" => (
            "remove",
            format!(
                "set -e
docker node update --availability drain {quoted}
[ \"$(docker node inspect --format '{{{{.Spec.Role}}}}' {quoted})\" = worker ] || docker node demote {quoted}
for i in $(seq 30); do
  [ -n \"$(docker node ps -q --filter desired-state=running {quoted})\" ] || break
  sleep 1
done
docker node rm --force {quoted}
echo 'Run this on the removed machine, if it still exists: docker swarm leave --force'"
            ),
        ),
        _ => return bad("Unknown action."),
    };
    let title = format!("{}: {what} {}", view.name, hostname(node));
    let url = jobs::root_script(&app, &actor, target, title, script, None).await?;
    Ok(Redirect::to(&url))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn reads_what_docker_prints() {
        let text = "n2\n{\"ID\":\"n1\",\"Description\":{\"Hostname\":\"b\"}}\n{\"ID\":\"n2\",\"Description\":{\"Hostname\":\"A\"}}\n--tasks--\n{\"node\":\"n1\",\"task\":{\"Name\":\"web.1\",\"Image\":\"nginx:1@sha256:0\"}}\n";
        let s = parse(text);
        assert_eq!(s.own, "n2");
        assert_eq!(hostname(&s.nodes[0]), "A");
        assert_eq!(s.tasks[0].node, "n1");
        assert_eq!(s.tasks[0].image, "nginx:1");
    }

    #[test]
    fn labels_are_replaced() {
        let node = json!({"Spec": {"Labels": {"zone": "a", "old": "1"}}});
        assert_eq!(
            label_script(&node, "zone=b c\n").unwrap(),
            "docker node update --label-rm 'old' --label-add 'zone=b c'"
        );
        assert!(label_script(&node, "--x=1").is_err());
        assert!(label_script(&node, "x").is_err());
    }
}
