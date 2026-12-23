use std::net::IpAddr;

use axum::Form;
use axum::extract::{Path, State};
use axum::response::Redirect;
use maud::{Html, html};
use serde::Deserialize;

use crate::access::Actor;
use crate::error::{AppResult, bad};
use crate::exec::Target;
use crate::util::quote;
use crate::{App, jobs, servers, ui};

const LOCKOUT: &str =
    "That change would block the port OpenDeploy uses to reach this server, so it was not made.";

/// One line of `ufw show added`, without the leading "ufw".
#[derive(Clone, Debug, PartialEq)]
struct Rule {
    tokens: Vec<String>,
}

impl Rule {
    fn parse(line: &str) -> Option<Self> {
        let line = line.trim().strip_prefix("ufw ")?;
        let line = line.split(" comment ").next()?;
        Some(Self {
            tokens: line.split_whitespace().map(str::to_string).collect(),
        })
    }

    fn new(line: &str) -> Self {
        Self {
            tokens: line.split_whitespace().map(str::to_string).collect(),
        }
    }

    fn text(&self) -> String {
        self.tokens.join(" ")
    }

    fn shell(&self) -> String {
        self.tokens
            .iter()
            .map(|t| quote(t))
            .collect::<Vec<_>>()
            .join(" ")
    }

    fn after(&self, word: &str) -> Option<&str> {
        let i = self.tokens.iter().position(|t| t == word)?;
        self.tokens.get(i + 1).map(String::as_str)
    }

    fn is_incoming(&self) -> bool {
        self.tokens.first().is_none_or(|t| t != "route")
            && self.tokens.get(1).is_none_or(|t| t != "out")
    }

    fn allows(&self) -> bool {
        matches!(
            self.tokens.first().map(String::as_str),
            Some("allow" | "limit")
        )
    }

    /// Whether the rule applies to TCP traffic from `client` to `port`. None means it cannot be told.
    fn applies(&self, client: Option<IpAddr>, port: u16) -> Option<bool> {
        if !self.is_incoming() {
            return Some(false);
        }
        let known = [
            "allow", "deny", "reject", "limit", "in", "log", "log-all", "from", "to", "port",
            "proto",
        ];
        let mut simple_port = None;
        let mut i = 0;
        while i < self.tokens.len() {
            let token = self.tokens[i].as_str();
            match token {
                "from" | "to" | "port" | "proto" => i += 1,
                "on" | "app" => return None,
                t if known.contains(&t) => {}
                t => simple_port = Some(t),
            }
            i += 1;
        }
        if self.after("to").is_some_and(|d| d != "any") {
            return None;
        }
        let source_matches = match (self.after("from"), client) {
            (None | Some("any"), _) => true,
            (Some(source), Some(ip)) => contains(source, ip)?,
            // Without a client address, a rule for one source says nothing about the others.
            (Some(_), None) => false,
        };
        let (ports, proto) = match simple_port {
            Some(spec) => match spec.split_once('/') {
                Some((ports, proto)) => (Some(ports), Some(proto)),
                None => (Some(spec), None),
            },
            None => (self.after("port"), self.after("proto")),
        };
        let port_matches = match ports {
            None => true,
            Some(ports) => port_in(ports, port)?,
        };
        Some(source_matches && port_matches && proto.is_none_or(|p| p == "tcp" || p == "any"))
    }
}

fn port_in(spec: &str, port: u16) -> Option<bool> {
    let mut found = false;
    for part in spec.split(',') {
        let (low, high) = part.split_once(':').unwrap_or((part, part));
        let (low, high): (u16, u16) = (low.parse().ok()?, high.parse().ok()?);
        found |= (low..=high).contains(&port);
    }
    Some(found)
}

fn contains(source: &str, ip: IpAddr) -> Option<bool> {
    let (base, bits) = match source.split_once('/') {
        Some((base, bits)) => (base, Some(bits.parse::<u32>().ok()?)),
        None => (source, None),
    };
    let base: IpAddr = base.parse().ok()?;
    let (a, b, width) = match (base, ip.to_canonical()) {
        (IpAddr::V4(a), IpAddr::V4(b)) => (u128::from(a.to_bits()), u128::from(b.to_bits()), 32),
        (IpAddr::V6(a), IpAddr::V6(b)) => (a.to_bits(), b.to_bits(), 128),
        _ => return Some(false),
    };
    let bits = bits.unwrap_or(width);
    if bits > width {
        return None;
    }
    let shift = width - bits;
    Some(shift >= 128 || a >> shift == b >> shift)
}

/// The traffic that must keep working after any change.
#[derive(Clone, Debug)]
struct Access {
    client: Option<IpAddr>,
    ports: Vec<u16>,
}

impl Access {
    /// ufw uses the first matching rule. Rules that cannot be understood count against us.
    fn survives(&self, rules: &[Rule]) -> bool {
        self.ports.iter().all(|&port| {
            for rule in rules {
                match (rule.applies(self.client, port), rule.allows()) {
                    (Some(true), allows) => return allows,
                    (None, false) => return false,
                    _ => {}
                }
            }
            false
        })
    }
}

struct Firewall {
    installed: bool,
    active: bool,
    status: String,
    rules: Vec<Rule>,
    access: Access,
    ssh_known: bool,
}

/// Prints the ports on which SSH listens. sshd does not answer without its folder, which is missing
/// until the first login where systemd starts it on demand.
pub const SSH_PORTS: &str = r#"{ mkdir -p /run/sshd 2>/dev/null; sshd=$(command -v sshd || echo /usr/sbin/sshd)
"$sshd" -T 2>/dev/null | awk '$1=="port"{print $2}'
if systemctl -q is-active ssh.socket 2>/dev/null; then systemctl show -p Listen --value ssh.socket | sed -n 's/^.*:\([0-9]*\) (Stream)$/\1/p'; fi; }"#;

pub fn panel_port() -> u16 {
    std::env::var("PORT")
        .ok()
        .and_then(|p| p.parse().ok())
        .unwrap_or(3000)
}

pub fn panel_is_closed() -> bool {
    std::env::var("HOST").is_ok_and(|h| h.parse::<IpAddr>().is_ok_and(|ip| ip.is_loopback()))
}

async fn load(target: &Target) -> AppResult<Firewall> {
    let connection = target.user("echo \"$SSH_CONNECTION\"").await?.ok()?;
    let mut parts = connection.split_whitespace();
    let client = parts.next().and_then(|ip| ip.parse().ok());
    let mut ports: Vec<u16> = parts
        .nth(2)
        .and_then(|p| p.parse().ok())
        .into_iter()
        .collect();
    let text = target
        .root(&format!(
            "{SSH_PORTS} | sort -un | tr '\\n' ' '; echo
command -v ufw >/dev/null || {{ echo missing; exit 0; }}
echo installed; ufw status verbose || exit 1; echo '--rules--'; ufw show added"
        ))
        .await?
        .ok()?;
    let (sshd, rest) = text.split_once('\n').unwrap_or(("", &text));
    let sshd: Vec<u16> = sshd
        .split_whitespace()
        .filter_map(|p| p.parse().ok())
        .collect();
    let ssh_known = !ports.is_empty() || !sshd.is_empty();
    let client = if target.is_local() {
        ports = sshd.clone();
        // A panel that only this machine can reach needs no open port.
        if !panel_is_closed() {
            ports.push(panel_port());
        }
        None
    } else {
        client
    };
    if !target.is_local() && ports.is_empty() {
        ports = sshd;
    }
    let (status, rules) = rest.split_once("--rules--").unwrap_or((rest, ""));
    let status = status.strip_prefix("installed\n").unwrap_or("");
    Ok(Firewall {
        installed: rest.starts_with("installed"),
        active: status.starts_with("Status: active"),
        status: status.trim().into(),
        rules: rules.lines().filter_map(Rule::parse).collect(),
        access: Access { client, ports },
        ssh_known,
    })
}

pub async fn show(State(app): State<App>, actor: Actor, Path(id): Path<String>) -> AppResult<Html> {
    let (view, target) = servers::open(&app, &actor, &id).await?;
    let fw = load(&target).await?;
    let base = format!("/servers/{id}/firewall");
    Ok(ui::server_page(
        &actor,
        &view,
        "Firewall",
        html! {
            @if !fw.installed {
                p { "ufw is not installed on this server." }
                (ui::action(&format!("{base}/install"), "Install ufw", None, &[]))
            } @else {
                p { "Firewall: " (ui::badge(if fw.active { "active" } else { "off" })) }
                @if fw.active {
                    (ui::action(&format!("{base}/disable"), "Turn off", Some("Turn the firewall off? Every open port becomes reachable."), &[]))
                } @else {
                    p.muted { "Turning it on also allows SSH, HTTP and HTTPS, so you keep access. Everything else is blocked unless a rule allows it." }
                    (ui::action(&format!("{base}/enable"), "Turn on", Some("Turn the firewall on? Incoming traffic without an allow rule is blocked."), &[]))
                }
                p.muted { "Ports that Docker publishes are not filtered by ufw. To close one, stop the container or remove its published port." }
                h2 { "Rules" }
                @if fw.rules.is_empty() { p.muted { "No rules yet." } } @else {
                    (ui::table(&["Rule", ""], html! {
                        @for rule in &fw.rules {
                            @let text = rule.text();
                            tr {
                                td { code { (text) } }
                                td { (ui::action(&format!("{base}/delete"), "Delete", Some(&format!("Delete the rule \"{text}\"?")), &[("rule", &text)])) }
                            }
                        }
                    }))
                }
                h2 { "Add a rule" }
                form method="post" action=(format!("{base}/add")) {
                    label { "Action" select name="action" {
                        option value="allow" { "Allow" }
                        option value="deny" { "Deny" }
                        option value="reject" { "Reject" }
                        option value="limit" { "Limit repeated connections" }
                    } }
                    label { "Port or range, such as 8080 or 6000:6010 (empty for all ports)" input name="port" inputmode="numeric"; }
                    label { "Protocol" select name="proto" {
                        option value="tcp" { "TCP" } option value="udp" { "UDP" } option value="any" { "Both" }
                    } }
                    label { "From IP or CIDR (empty for anyone)" input name="source"; }
                    button { "Add rule" }
                }
                @if fw.active { details { summary { "Full status" } pre.log { (fw.status) } } }
            }
        },
    ))
}

pub async fn install(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
) -> AppResult<Redirect> {
    let (view, target) = servers::open(&app, &actor, &id).await?;
    let script = "command -v apt-get >/dev/null || { echo 'Automatic installation needs apt (Debian or Ubuntu).' >&2; exit 1; }
export DEBIAN_FRONTEND=noninteractive
apt-get update && apt-get -y -o DPkg::Lock::Timeout=120 install ufw";
    let url = jobs::root_script(
        &app,
        &actor,
        target,
        format!("{}: install ufw", view.name),
        script.into(),
        None,
    )
    .await?;
    Ok(Redirect::to(&url))
}

async fn apply(
    app: &App,
    actor: &Actor,
    id: &str,
    title: &str,
    plan: impl FnOnce(&Firewall) -> AppResult<String>,
) -> AppResult<Redirect> {
    let (view, target) = servers::open(app, actor, id).await?;
    let fw = load(&target).await?;
    if !fw.installed {
        return bad("ufw is not installed on this server.");
    }
    let script = plan(&fw)?;
    let url = jobs::root_script(
        app,
        actor,
        target,
        format!("{}: firewall {title}", view.name),
        script,
        None,
    )
    .await?;
    Ok(Redirect::to(&url))
}

pub async fn enable(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
) -> AppResult<Redirect> {
    apply(&app, &actor, &id, "on", |fw| {
        if !fw.ssh_known {
            return bad("The SSH port could not be found, so turning the firewall on could lock you out.");
        }
        let mut rules = fw.rules.clone();
        let mut script = String::from("set -e\n");
        for port in fw.access.ports.iter().chain(&[80, 443]) {
            let rule = Rule::new(&format!("allow {port}/tcp"));
            script += &format!("ufw {}\n", rule.shell());
            rules.push(rule);
        }
        if id == "local" && panel_is_closed() {
            let port = panel_port();
            script += &format!("ufw allow from 172.16.0.0/12 to any port {port} proto tcp\n");
        }
        if !fw.access.survives(&rules) {
            return bad("An existing rule blocks the port OpenDeploy uses to reach this server. Delete that rule first.");
        }
        Ok(script + "ufw --force enable\n")
    })
    .await
}

pub async fn disable(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
) -> AppResult<Redirect> {
    apply(&app, &actor, &id, "off", |_| Ok("ufw disable".into())).await
}

#[derive(Deserialize)]
pub struct RuleInput {
    action: String,
    port: String,
    proto: String,
    source: String,
}

fn build_rule(input: &RuleInput) -> Result<Rule, &'static str> {
    if !matches!(input.action.as_str(), "allow" | "deny" | "reject" | "limit") {
        return Err("Unknown action.");
    }
    if !matches!(input.proto.as_str(), "tcp" | "udp" | "any") {
        return Err("Unknown protocol.");
    }
    let (port, source) = (input.port.trim(), input.source.trim());
    if !port.is_empty() {
        let (low, high) = port.split_once(':').unwrap_or((port, port));
        match (low.parse::<u16>(), high.parse::<u16>()) {
            (Ok(low), Ok(high)) if low > 0 && low <= high => {}
            _ => return Err("Enter a port from 1 to 65535, or a range such as 6000:6010."),
        }
        if port.contains(':') && input.proto == "any" {
            return Err("Choose TCP or UDP for a port range.");
        }
    }
    if source.is_empty() {
        if port.is_empty() {
            return Err("Enter a port, a source address, or both.");
        }
        let proto = if input.proto == "any" {
            String::new()
        } else {
            format!("/{}", input.proto)
        };
        return Ok(Rule::new(&format!("{} {port}{proto}", input.action)));
    }
    let probe = "127.0.0.1".parse().expect("valid address");
    if contains(source, probe).is_none() {
        return Err("Enter a valid IP address or CIDR range.");
    }
    let mut text = format!("{} from {source}", input.action);
    if !port.is_empty() {
        text += &format!(" to any port {port}");
        if input.proto != "any" {
            text += &format!(" proto {}", input.proto);
        }
    }
    Ok(Rule::new(&text))
}

pub async fn add(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(input): Form<RuleInput>,
) -> AppResult<Redirect> {
    let rule = match build_rule(&input) {
        Ok(rule) => rule,
        Err(message) => return bad(message),
    };
    let title = format!("add {}", rule.text());
    apply(&app, &actor, &id, &title, |fw| {
        let mut rules = fw.rules.clone();
        // A block placed after a broader allow rule would never match, so blocks go first.
        let place = if rule.allows() {
            rules.push(rule.clone());
            ""
        } else {
            rules.insert(0, rule.clone());
            "prepend "
        };
        if fw.active && !fw.access.survives(&rules) {
            return bad(LOCKOUT);
        }
        Ok(format!("ufw {place}{}", rule.shell()))
    })
    .await
}

#[derive(Deserialize)]
pub struct DeleteInput {
    rule: String,
}

fn delete_command(rule: &Rule) -> String {
    match rule.tokens.split_first() {
        Some((first, rest)) if first == "route" => {
            format!(
                "ufw route delete {}",
                Rule {
                    tokens: rest.to_vec()
                }
                .shell()
            )
        }
        _ => format!("ufw delete {}", rule.shell()),
    }
}

pub async fn delete(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(input): Form<DeleteInput>,
) -> AppResult<Redirect> {
    let rule = Rule::new(&input.rule);
    let title = format!("delete {}", rule.text());
    apply(&app, &actor, &id, &title, |fw| {
        let Some(index) = fw.rules.iter().position(|r| *r == rule) else {
            return bad("That rule no longer exists.");
        };
        let mut rules = fw.rules.clone();
        rules.remove(index);
        if fw.active && !fw.access.survives(&rules) {
            return bad(LOCKOUT);
        }
        Ok(delete_command(&rule))
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rules(lines: &[&str]) -> Vec<Rule> {
        lines
            .iter()
            .map(|l| Rule::parse(&format!("ufw {l}")).unwrap())
            .collect()
    }

    fn reachable(lines: &[&str]) -> bool {
        let access = Access {
            client: Some("203.0.113.7".parse().unwrap()),
            ports: vec![22],
        };
        access.survives(&rules(lines))
    }

    #[test]
    fn detects_when_ssh_stays_open() {
        assert!(reachable(&["allow 22/tcp"]));
        assert!(reachable(&["allow 22"]));
        assert!(reachable(&["limit 22/tcp"]));
        assert!(reachable(&["allow 20:25/tcp"]));
        assert!(reachable(&["allow 22,80/tcp"]));
        assert!(reachable(&[
            "allow from 203.0.113.0/24 to any port 22 proto tcp"
        ]));
        assert!(reachable(&["deny from 198.51.100.1", "allow 22/tcp"]));
        assert!(reachable(&["deny out 22/tcp", "allow 22/tcp"]));
        assert!(reachable(&["allow 22/tcp comment 'deny 22'"]));
    }

    #[test]
    fn detects_lockout() {
        assert!(!reachable(&[]));
        assert!(!reachable(&["allow 80/tcp"]));
        assert!(!reachable(&["allow 22/udp"]));
        assert!(!reachable(&["deny 22/tcp", "allow 22/tcp"]));
        assert!(!reachable(&["deny from 203.0.113.0/24", "allow 22/tcp"]));
        assert!(!reachable(&["deny from 0.0.0.0/0", "allow 22/tcp"]));
        assert!(!reachable(&["allow from 198.51.100.1 to any port 22"]));
        assert!(!reachable(&[
            "deny in on eth0 to any port 22",
            "allow 22/tcp"
        ]));
        assert!(!reachable(&["reject OpenSSH", "allow 22/tcp"]));
        assert!(!reachable(&["route allow from any to any port 22"]));
    }

    #[test]
    fn local_access_needs_every_port_open_to_anyone() {
        let access = Access {
            client: None,
            ports: vec![22, 3000],
        };
        assert!(access.survives(&rules(&["allow 22/tcp", "allow 3000/tcp"])));
        assert!(!access.survives(&rules(&["allow 22/tcp"])));
        assert!(!access.survives(&rules(&[
            "allow from 10.0.0.1 to any port 22",
            "allow 3000"
        ])));
    }

    #[test]
    fn builds_and_rejects_rules() {
        let input = |action: &str, port: &str, proto: &str, source: &str| RuleInput {
            action: action.into(),
            port: port.into(),
            proto: proto.into(),
            source: source.into(),
        };
        let text = |i: RuleInput| build_rule(&i).map(|r| r.text());
        assert_eq!(
            text(input("allow", "8080", "tcp", "")).unwrap(),
            "allow 8080/tcp"
        );
        assert_eq!(text(input("allow", "53", "any", "")).unwrap(), "allow 53");
        assert_eq!(
            text(input("deny", "443", "tcp", "10.0.0.0/8")).unwrap(),
            "deny from 10.0.0.0/8 to any port 443 proto tcp"
        );
        assert_eq!(
            text(input("deny", "", "any", "2001:db8::/32")).unwrap(),
            "deny from 2001:db8::/32"
        );
        for bad in [
            input("allow", "", "tcp", ""),
            input("allow", "0", "tcp", ""),
            input("allow", "70000", "tcp", ""),
            input("allow", "10:5", "tcp", ""),
            input("allow", "1:5", "any", ""),
            input("allow", "22;reboot", "tcp", ""),
            input("allow", "22", "tcp", "$(id)"),
            input("allow", "22", "tcp", "10.0.0.0/40"),
            input("enable", "22", "tcp", ""),
        ] {
            assert!(build_rule(&bad).is_err());
        }
    }

    #[test]
    fn deletes_route_rules_with_the_right_word_order() {
        assert_eq!(
            delete_command(&Rule::new("allow 22/tcp")),
            "ufw delete 'allow' '22/tcp'"
        );
        assert_eq!(
            delete_command(&Rule::new("route allow 80")),
            "ufw route delete 'allow' '80'"
        );
    }
}
