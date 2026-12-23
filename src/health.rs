//! Limits of a server that stop deployments when they are reached: addresses in Docker networks,
//! file watches, memory and disk, and what Docker complained about.

use axum::extract::{Path, Query, State};
use maud::{Html, html};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::access::Actor;
use crate::error::AppResult;
use crate::servers::ServerView;
use crate::storage::human_size;
use crate::{App, servers, ui};

const TIMES: [(u32, &str); 4] = [
    (1, "Last hour"),
    (6, "Last 6 hours"),
    (24, "Last day"),
    (168, "Last week"),
];

fn script(hours: u32) -> String {
    format!(
        r#"echo "containers=$(docker ps -aq | wc -l)"
echo "services=$(docker service ls -q 2>/dev/null | wc -l)"
free -b | awk '/^Mem:/ {{ print "memory=" $2; print "memory_used=" $3 }}'
echo "cpus=$(nproc)"
df -PB1 / | awk 'NR == 2 {{ print "disk=" $2; print "disk_used=" $3 }}'
echo "watches=$(cat /proc/sys/fs/inotify/max_user_watches)"
echo "instances=$(cat /proc/sys/fs/inotify/max_user_instances)"
echo "instances_used=$(find /proc/[0-9]*/fd -lname 'anon_inode:inotify*' 2>/dev/null | wc -l)"
docker network ls --filter driver=bridge --filter driver=overlay -q | while read -r n; do
  echo "network=$(docker network inspect --verbose --format '{{{{json .}}}}' "$n" 2>/dev/null)"
done
docker service ls -q 2>/dev/null | while read -r s; do
  echo "service=$(docker service inspect --format '{{{{json .Spec}}}}' "$s" 2>/dev/null)"
done
command -v journalctl >/dev/null && journalctl -u docker --no-pager --since '{hours} hours ago' 2>/dev/null |
  grep -iE 'inotify|too many open|cannot allocate|oom|conntrack|no space|pids.max|fork:|resource temporarily unavailable|no available ip|find an available ip|task allocation failure|address already in use' |
  tail -n 50 | sed 's/^/error=/'
true"#
    )
}

#[derive(Default)]
struct Network {
    name: String,
    driver: String,
    subnet: String,
    used: u64,
    /// Addresses that containers can get, when the network has an IPv4 range.
    room: Option<u64>,
}

/// Addresses of a range without its own, the broadcast one and the gateway.
fn room(subnet: &str) -> Option<u64> {
    let bits: u32 = subnet.split_once('/')?.1.parse().ok()?;
    (bits <= 32).then(|| (1u64 << (32 - bits)).saturating_sub(3))
}

impl Network {
    fn read(info: &Value) -> Self {
        let len = |v: &Value| v.as_object().map_or(0, |o| o.len()) as u64;
        // An overlay network lists only the containers of this machine, but every service and
        // task in the Swarm takes an address.
        let of_services: u64 = info["Services"]
            .as_object()
            .into_iter()
            .flatten()
            .map(|(_, s)| {
                let tasks = s["Tasks"].as_array().map_or(0, Vec::len) as u64;
                tasks + u64::from(s["VIP"].as_str().is_some_and(|v| !v.is_empty()))
            })
            .sum();
        let ranges = info["IPAM"]["Config"].as_array().into_iter().flatten();
        let subnet = ranges
            .filter_map(|c| c["Subnet"].as_str())
            .find(|s| !s.contains(':'))
            .unwrap_or("");
        Self {
            name: info["Name"].as_str().unwrap_or("").into(),
            driver: info["Driver"].as_str().unwrap_or("").into(),
            subnet: subnet.into(),
            used: len(&info["Containers"]).max(of_services),
            room: room(subnet),
        }
    }

    fn percent(&self) -> Option<u64> {
        let room = self.room.filter(|r| *r > 0)?;
        Some(self.used * 100 / room)
    }
}

#[derive(Default)]
struct Health {
    facts: Vec<(String, u64)>,
    networks: Vec<Network>,
    reserved_memory: u64,
    reserved_cpus: f64,
    errors: Vec<String>,
}

impl Health {
    fn parse(text: &str) -> Self {
        let mut h = Self::default();
        for (key, value) in text.lines().filter_map(|l| l.split_once('=')) {
            let object = || serde_json::from_str::<Value>(value).ok();
            match key {
                "network" => h.networks.extend(
                    object()
                        .map(|i| Network::read(&i))
                        .filter(|n| !n.name.is_empty()),
                ),
                "service" => {
                    let Some(spec) = object() else { continue };
                    let copies = match &spec["Mode"]["Replicated"]["Replicas"] {
                        Value::Null => 1,
                        n => n.as_u64().unwrap_or(1),
                    };
                    let r = &spec["TaskTemplate"]["Resources"]["Reservations"];
                    h.reserved_memory += r["MemoryBytes"].as_u64().unwrap_or(0) * copies;
                    h.reserved_cpus += r["NanoCPUs"].as_f64().unwrap_or(0.0) / 1e9 * copies as f64;
                }
                "error" => h.errors.push(value.into()),
                _ => h
                    .facts
                    .push((key.into(), value.trim().parse().unwrap_or(0))),
            }
        }
        h.networks
            .sort_by_key(|n| std::cmp::Reverse(n.percent().unwrap_or(0)));
        h
    }

    fn get(&self, key: &str) -> u64 {
        self.facts
            .iter()
            .find(|(k, _)| k == key)
            .map_or(0, |(_, v)| *v)
    }
}

async fn read(app: &App, actor: &Actor, id: &str, hours: u32) -> AppResult<(ServerView, Health)> {
    let (view, target) = servers::open(app, actor, id).await?;
    let text = target.root(&script(hours)).await?.ok()?;
    Ok((view, Health::parse(&text)))
}

pub async fn json(app: &App, actor: &Actor, id: &str, hours: u32) -> AppResult<Value> {
    let (_, h) = read(app, actor, id, hours.clamp(1, 168)).await?;
    Ok(json!({
        "containers": {"containerCount": h.get("containers"), "serviceCount": h.get("services")},
        "resources": {"memTotalBytes": h.get("memory"), "memUsedBytes": h.get("memory_used"), "cpuCount": h.get("cpus")},
        "disk": {"totalBytes": h.get("disk"), "usedBytes": h.get("disk_used")},
        "inotify": {"maxWatches": h.get("watches"), "maxInstances": h.get("instances"), "currentInstances": h.get("instances_used")},
        "dockerNetworks": {"count": h.networks.len(), "usage": h.networks.iter().map(|n| json!({
            "name": n.name, "driver": n.driver, "subnet": n.subnet, "containersInUse": n.used, "capacity": n.room, "percentUsed": n.percent(),
        })).collect::<Vec<_>>()},
        "reservation": {"memoryReservedBytes": h.reserved_memory, "cpuReserved": h.reserved_cpus},
        "daemonErrors": h.errors,
    }))
}

#[derive(Deserialize, Default)]
#[serde(default)]
pub struct Span {
    hours: u32,
}

fn level(percent: u64) -> Html {
    let class = match percent {
        90.. => "badge bad",
        70.. => "badge plain",
        _ => "badge good",
    };
    html! { span class=(class) { (percent) "%" } }
}

pub async fn show(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Query(q): Query<Span>,
) -> AppResult<Html> {
    let hours = TIMES
        .iter()
        .find(|t| t.0 == q.hours)
        .map_or(24, |(hours, _)| *hours);
    let (view, h) = read(&app, &actor, &id, hours).await?;
    let share = |used: u64, all: u64| (used * 100).checked_div(all).unwrap_or(0);
    let row = |name: &str, used: u64, all: u64, text: String| {
        html! { tr { td { (name) } td { (level(share(used, all))) } td { (text) } } }
    };
    let bytes = |used, all| format!("{} of {}", human_size(used), human_size(all));
    let (memory, disk) = (h.get("memory"), h.get("disk"));
    let (watchers, most) = (h.get("instances_used"), h.get("instances"));
    let watch_problem = share(watchers, most) >= 70
        || h.errors.iter().any(|e| {
            let e = e.to_lowercase();
            e.contains("inotify") || e.contains("too many open")
        });
    Ok(ui::server_page(
        &actor,
        &view,
        "Health",
        html! {
            p { (h.get("containers")) " containers and " (h.get("services")) " Swarm services on " (h.get("cpus")) " CPUs." }
            (ui::table(&["Limit", "Used", ""], html! {
                (row("Memory", h.get("memory_used"), memory, bytes(h.get("memory_used"), memory)))
                (row("Disk", h.get("disk_used"), disk, bytes(h.get("disk_used"), disk)))
                (row("Memory reserved by services", h.reserved_memory, memory, bytes(h.reserved_memory, memory)))
                (row("File watchers", watchers, most, format!("{watchers} open on the whole server, {most} allowed for each user, {} watched files", h.get("watches"))))
            }))
            @if watch_problem {
                p { "Containers can fail with \"too many open files\" when the watchers run out. On the server, put these lines into " code { "/etc/sysctl.d/99-inotify.conf" } " and run " code { "sysctl --system" } ":" }
                pre.log { "fs.inotify.max_user_instances=1024\nfs.inotify.max_user_watches=524288" }
            }
            h2 { "Addresses in Docker networks" }
            p.muted { "New containers cannot start in a network that has no addresses left. Create a larger one in the Networks tab, for example with 10.20.0.0/16." }
            (ui::table(&["Network", "Type", "Range", "Used", ""], html! {
                @for n in &h.networks {
                    tr {
                        td { (n.name) } td { (n.driver) } td { (n.subnet) }
                        td { (n.used) @if let Some(room) = n.room { " of " (room) } }
                        td { @if let Some(percent) = n.percent() { (level(percent)) } }
                    }
                }
            }))
            h2 { "Problems in the log of Docker" }
            form method="get" {
                label { "Time" select name="hours" { @for (value, label) in TIMES { option value=(value) selected[value == hours] { (label) } } } }
                button.quiet { "Show" }
            }
            @if h.errors.is_empty() { p.muted { "Nothing found about memory, disk, addresses or open files." } }
            @else { pre.log { (h.errors.join("\n")) } }
        },
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn counts_addresses() {
        assert_eq!(room("10.0.0.0/24"), Some(253));
        assert_eq!(room("10.0.0.0/32"), Some(0));
        assert_eq!(room("10.0.0.0/33"), None);
        assert_eq!(room(""), None);
        let text = r#"memory=100
network={"Name":"a","Driver":"bridge","IPAM":{"Config":[{"Subnet":"fd00::/64"},{"Subnet":"10.0.0.0/29"}]},"Containers":{"x":{},"y":{}}}
network={"Name":"b","Driver":"overlay","IPAM":{"Config":[{"Subnet":"10.1.0.0/28"}]},"Containers":{"x":{}},"Services":{"s":{"VIP":"10.1.0.2","Tasks":[{},{},{}]}, "": {"VIP":"","Tasks":[{}]}}}
network=
service={"Mode":{"Replicated":{"Replicas":3}},"TaskTemplate":{"Resources":{"Reservations":{"MemoryBytes":10,"NanoCPUs":500000000}}}}
service={"Mode":{"Global":{}},"TaskTemplate":{"Resources":{}}}
error=no space left on device = bad"#;
        let h = Health::parse(text);
        assert_eq!((h.get("memory"), h.get("other")), (100, 0));
        let networks: Vec<_> = h
            .networks
            .iter()
            .map(|n| (n.name.as_str(), n.used, n.room))
            .collect();
        assert_eq!(networks, [("a", 2, Some(5)), ("b", 5, Some(13))]);
        assert_eq!((h.reserved_memory, h.reserved_cpus), (30, 1.5));
        assert_eq!(h.errors, ["no space left on device = bad"]);
    }
}
