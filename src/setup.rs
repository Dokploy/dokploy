//! Gets a server ready for deployments and looks at what one holds already.
//!
//! Nothing here replaces or stops what somebody else set up: every step first checks whether its
//! part is there, and the firewall stays off while something listens that it would cut off.

use maud::{Html, html};

use crate::access::Actor;
use crate::error::AppResult;
use crate::exec::Target;
use crate::jobs::{self, Job};
use crate::{App, firewall, servers, traefik, ui};

/// Only for a server that was empty: a swap file for little memory, and limits for the log files
/// and the build cache of Docker, which fill a small disk otherwise.
const SMALL: &str = r#"set -e
if ! command -v docker >/dev/null && [ ! -e /etc/docker/daemon.json ]; then
  mkdir -p /etc/docker
  printf '%s\n' '{"log-driver":"json-file","log-opts":{"max-size":"10m","max-file":"3"},"builder":{"gc":{"enabled":true,"defaultKeepStorage":"3GB"}}}' > /etc/docker/daemon.json
fi
memory=$(awk '/^MemTotal/{print int($2/1024)}' /proc/meminfo)
swap=$(awk '/^SwapTotal/{print int($2/1024)}' /proc/meminfo)
free=$(df -Pm / | awk 'NR==2{print $4}')
if [ "$memory" -lt 2300 ] && [ "$swap" -lt 512 ] && [ "$free" -gt 6000 ] && [ ! -e /swapfile ]; then
  if (umask 077; fallocate -l 2G /swapfile) && mkswap /swapfile >/dev/null && swapon /swapfile 2>/dev/null; then
    grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
    echo 'vm.swappiness=10' > /etc/sysctl.d/99-opendeploy.conf
    sysctl -q -p /etc/sysctl.d/99-opendeploy.conf || true
    echo "This server has $memory MB of memory, so it got a swap file of 2 GB."
  else rm -f /swapfile; echo "This server has $memory MB of memory and does not allow a swap file. Large builds may fail."; fi
fi
"#;

const DOCKER: &str = r#"set -e
if command -v snap >/dev/null && snap list docker >/dev/null 2>&1; then
  echo "Docker is installed through snap, which OpenDeploy does not support. Remove it and try again." >&2; exit 1
fi
apt() {
  log=$(mktemp)
  if DEBIAN_FRONTEND=noninteractive PYTHONWARNINGS=ignore apt-get -q -o DPkg::Lock::Timeout=300 "$@" >"$log" 2>&1; then rm -f "$log"
  else tail -n 30 "$log" >&2; rm -f "$log"; return 1; fi
}
# A new server often still updates itself.
refresh() { n=0; until apt update; do n=$((n+1)); [ $n -lt 20 ] || return 1; echo "Waiting for another update to end."; sleep 10; done; }
if command -v docker >/dev/null; then echo "Docker is already installed."
else
  ID=; ID_LIKE=; VERSION_CODENAME=
  . /etc/os-release
  key=9DC858229FC7DD38854AE2D88D81803C0EBFCD88
  case "$ID" in
    ubuntu)
      echo "Installing Docker from the packages of Ubuntu."
      refresh
      apt install -y --no-install-recommends docker.io docker-compose-v2 docker-buildx ca-certificates curl git ;;
    debian)
      echo "Installing Docker from its own package source."
      refresh
      apt install -y --no-install-recommends ca-certificates curl gnupg git
      install -m 0755 -d /etc/apt/keyrings
      curl -fsSL https://download.docker.com/linux/debian/gpg -o /etc/apt/keyrings/docker.asc
      gpg --show-keys --with-colons /etc/apt/keyrings/docker.asc 2>/dev/null | grep -q "^fpr:*$key:" || {
        rm -f /etc/apt/keyrings/docker.asc; echo "The key of Docker's package source is not the known one, so nothing was installed." >&2; exit 1; }
      echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/debian $VERSION_CODENAME stable" > /etc/apt/sources.list.d/docker.list
      refresh
      apt install -y --no-install-recommends docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin ;;
    fedora|centos|rhel|rocky|almalinux)
      echo "Installing Docker from its own package source."
      from=centos; [ "$ID" != fedora ] || from=fedora
      command -v dnf >/dev/null || { echo "This version is too old. Install Docker yourself and try again." >&2; exit 1; }
      curl -fsSL "https://download.docker.com/linux/$from/docker-ce.repo" -o /etc/yum.repos.d/docker-ce.repo
      dnf install -y -q docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin git ;;
    *) echo "Docker cannot be installed on ${PRETTY_NAME:-this system} automatically. Install it yourself and try again." >&2; exit 1 ;;
  esac
fi
docker info >/dev/null 2>&1 || systemctl enable -q --now docker
docker info >/dev/null
"#;

const SWARM: &str = r#"command -v git >/dev/null || {
  if command -v apt-get >/dev/null; then refresh; apt install -y --no-install-recommends git
  elif command -v dnf >/dev/null; then dnf install -y -q git
  else echo "Install git, or applications cannot be fetched."; fi; }
state=$(docker info --format '{{.Swarm.LocalNodeState}}')
if [ "$state" = active ]; then echo "Swarm mode is already on."
else
  addr=$(ip route get 1.1.1.1 2>/dev/null | sed -n 's/.* src \([^ ]*\).*/\1/p')
  docker swarm init --advertise-addr "${addr:-127.0.0.1}" >/dev/null
  echo "Swarm mode is on."
fi
if docker network inspect dokploy-network >/dev/null 2>&1; then echo "The network already exists."
else docker network create --driver overlay --attachable dokploy-network >/dev/null; echo "Network created."; fi
echo "Docker is ready."
"#;

/// Docker, Swarm mode and the network, each only if it is missing.
pub fn prepare_script() -> String {
    format!("{DOCKER}{SWARM}")
}

const PROTECT: &str = r#"set -e
apt() {
  log=$(mktemp)
  if DEBIAN_FRONTEND=noninteractive PYTHONWARNINGS=ignore apt-get -q -o DPkg::Lock::Timeout=300 "$@" >"$log" 2>&1; then rm -f "$log"
  else tail -n 30 "$log" >&2; rm -f "$log"; return 1; fi
}
command -v apt-get >/dev/null || { echo "This is set up by itself only on Ubuntu and Debian. Use the Firewall tab."; exit 0; }
missing=
for package in ufw fail2ban unattended-upgrades python3-systemd; do
  dpkg -s $package >/dev/null 2>&1 || missing="$missing $package"
done
if [ -n "$missing" ]; then
  echo "Installing$missing."
  apt update; apt install -y --no-install-recommends $missing
fi
ssh=$( { echo "@SSH@"; @SSH_PORTS@; } | tr ' ' '\n' | grep -E '^[0-9]+$' | sort -un)
[ -n "$ssh" ] || { echo "The SSH port could not be found, so nothing was changed." >&2; exit 1; }

if [ ! -e /etc/fail2ban/jail.d/opendeploy.conf ]; then
  printf '[sshd]\nenabled = true\nbackend = systemd\nport = %s\nmaxretry = 6\nfindtime = 10m\nbantime = 1h\n' "$(echo $ssh | tr ' ' ',')" > /etc/fail2ban/jail.d/opendeploy.conf
fi
systemctl enable -q fail2ban 2>/dev/null && systemctl restart fail2ban && echo "Addresses that guess SSH passwords are blocked for an hour." || echo "Fail2ban could not be started."

if [ ! -e /etc/apt/apt.conf.d/20auto-upgrades ]; then
  printf 'APT::Periodic::Update-Package-Lists "1";\nAPT::Periodic::Unattended-Upgrade "1";\n' > /etc/apt/apt.conf.d/20auto-upgrades
fi
echo "Security updates install themselves."

if LC_ALL=C ufw status | grep -q '^Status: active'; then echo "The firewall is on already, and its rules stay as they are."; exit 0; fi
# Ports that Docker publishes work with and without ufw, so they do not matter here.
used=$(ss -Hlntup | awk '{print $1, $5, $7}' | grep -vE ' (127\.|\[::1\]|\[::ffff:127\.)' | grep -v 'docker-proxy' |
  while read -r protocol address process; do
    port=${address##*:}
    case " $(echo $ssh) 80 443 @PANEL@ " in *" $port "*) continue ;; esac
    case "$protocol $port" in "udp 68"|"udp 546"|"udp 323") continue ;; esac
    case "$port" in 2377|7946|4789) [ "$(docker node ls -q 2>/dev/null | wc -l)" -gt 1 ] || continue ;; esac
    name=${process#*\"}; echo "$port/$protocol (${name%%\"*})"
  done | sort -u | tr '\n' ' ')
if [ -n "$used" ]; then
  echo "The firewall was left off, because it would close ports that are in use: $used"
  echo "Add rules for those that must stay open in the Firewall tab, then turn it on there."
  exit 0
fi
for port in $ssh 80 443; do ufw allow "$port/tcp" >/dev/null; done
ufw allow 443/udp >/dev/null
[ -z "@PANEL@" ] || ufw allow from @VISITORS@ to any port "@PANEL@" proto tcp >/dev/null
ufw default deny incoming >/dev/null
ufw default allow outgoing >/dev/null
ufw --force enable >/dev/null
echo "The firewall is on. Open: SSH ($(echo $ssh)), 80, 443@MORE@."
"#;

/// Firewall, SSH protection and security updates.
pub fn protect_script(target: &Target) -> String {
    let closed = firewall::panel_is_closed();
    let visitors = if closed { "172.16.0.0/12" } else { "any" };
    let (ssh, panel) = match target {
        Target::Remote(remote) => (remote.port.to_string(), String::new()),
        Target::Local => (String::new(), firewall::panel_port().to_string()),
    };
    let more = match closed || panel.is_empty() {
        true => String::new(),
        false => format!(" and {panel} for OpenDeploy"),
    };
    PROTECT
        .replace("@SSH_PORTS@", firewall::SSH_PORTS)
        .replace("@SSH@", &ssh)
        .replace("@PANEL@", &panel)
        .replace("@VISITORS@", visitors)
        .replace("@MORE@", &more)
}

async fn protect(target: &Target, job: &Job) -> AppResult<()> {
    let done = target.root_job(&protect_script(target), None, job).await;
    if done.is_err() {
        job.line("\nThe server can be used, but its protection is not complete. Press \"Turn on protection\" on its Security tab to try again.");
    }
    done
}

/// Everything for a server on which nothing ran before.
pub async fn fresh(target: &Target, email: &str, web: bool, job: &Job) -> AppResult<()> {
    target.root_job(SMALL, None, job).await?;
    missing(target, email, web, job).await?;
    protect(target, job).await?;
    job.line("\nThe server is ready.");
    Ok(())
}

/// Adds what deployments need and leaves the rest alone.
pub async fn missing(target: &Target, email: &str, web: bool, job: &Job) -> AppResult<()> {
    target.root_job(&prepare_script(), None, job).await?;
    if !web {
        return Ok(());
    }
    let found = Found::read(target).await?;
    match found.web() {
        Web::Own => job.line("The web server is there already."),
        Web::Other(who) => job.line(&format!(
            "Port 80 or 443 is used by {who}, so no web server was added. Applications run here, but OpenDeploy cannot give them domains."
        )),
        Web::Missing => traefik::set_up(target, email, job).await?,
    }
    Ok(())
}

/// What is left to do on this machine once somebody owns the install.
pub async fn first_steps(app: App, actor: Actor) {
    let email = actor.email.clone();
    let result = async {
        let (_, target) = servers::open(&app, &actor, "local").await?;
        let inner = app.clone();
        jobs::spawn(
            &app,
            &actor,
            "Set up this machine".into(),
            |job| async move {
                missing(&target, &email, true, &job).await?;
                traefik::learn_address(&inner, &target, &job).await?;
                if is_server(&target).await? {
                    protect(&target, &job).await?;
                } else {
                    job.line("This looks like your own computer or a machine behind a router, so its firewall stays as it is. The Security tab can turn protection on.");
                }
                job.line("\nEverything is ready.");
                Ok(())
            },
        )
        .await
    };
    if let Err(e) = result.await {
        tracing::warn!("this machine was not set up: {e:?}");
    }
}

/// A machine with a public address of its own and no desktop.
async fn is_server(target: &Target) -> AppResult<bool> {
    let out = target
        .root(&format!(
            "grep -qi microsoft /proc/version && exit 1; [ \"$(systemctl get-default 2>/dev/null)\" != graphical.target ] || ! command -v Xorg gnome-shell plasmashell >/dev/null 2>&1 || exit 1; own=$({}); case \"$own\" in ''|{}) exit 1 ;; esac",
            traefik::OWN_ADDRESS,
            traefik::PRIVATE
        ))
        .await?;
    Ok(out.code == 0)
}

const FOUND: &str = r#"
has() { command -v "$1" >/dev/null 2>&1; }
echo "docker=$(docker version --format '{{.Server.Version}}' 2>/dev/null)"
echo "swarm=$(docker info --format '{{.Swarm.LocalNodeState}} {{.Swarm.ControlAvailable}}' 2>/dev/null)"
echo "network=$(docker network inspect dokploy-network --format '{{.Driver}}' 2>/dev/null)"
if docker service inspect dokploy-traefik >/dev/null 2>&1; then echo web=own
elif [ "$(docker container inspect -f '{{.State.Running}}' dokploy-traefik 2>/dev/null)" = true ]; then echo web=own; fi
if has ss; then
  for port in 80 443; do
    who=$(ss -Hlntp "sport = :$port" | sed -n 's/.*users:(("\([^"]*\)".*/\1/p' | head -n1)
    [ -n "$(ss -Hlnt "sport = :$port")" ] || [ -n "$(docker ps -q --filter "publish=$port" 2>/dev/null)" ] || continue
    container=$(docker ps --filter "publish=$port" --format '{{.Names}}' 2>/dev/null | head -n1)
    [ -n "$container" ] || container=$(docker service ls --format '{{.Name}} {{.Ports}}' 2>/dev/null | grep -F ":$port->" | cut -d' ' -f1 | head -n1)
    echo "holder=${container:-${who:-another program}}"
  done
  ss -Hlntp | awk '{print $4, $6}' | grep -vE '^(127\.|\[::1\]|\[::ffff:127\.)' | grep -v docker-proxy |
    while read -r address process; do name=${process#*\"}; echo "port=${address##*:} ${name%%\"*}"; done | sort -u
fi
docker ps -a --format 'container={{.Names}}	{{.Image}}	{{.Status}}	{{.Ports}}' 2>/dev/null | head -n 60
docker volume ls -q 2>/dev/null | sed 's/^/volume=/' | head -n 60
true
"#;

#[derive(Default, Debug)]
pub struct Found {
    docker: String,
    swarm: String,
    network: String,
    own_web: bool,
    holders: Vec<String>,
    ports: Vec<String>,
    containers: Vec<[String; 4]>,
    volumes: Vec<String>,
}

enum Web {
    Own,
    Missing,
    Other(String),
}

impl Found {
    pub async fn read(target: &Target) -> AppResult<Self> {
        Ok(Self::parse(&target.root(FOUND).await?.ok()?))
    }

    pub fn script() -> &'static str {
        FOUND
    }

    pub fn parse(text: &str) -> Self {
        let mut found = Self::default();
        for (key, value) in text.lines().filter_map(|l| l.split_once('=')) {
            let text = value.trim().to_string();
            match key {
                "docker" => found.docker = text,
                "swarm" => found.swarm = text,
                "network" => found.network = text,
                "web" => found.own_web = true,
                "holder" if !found.holders.contains(&text) => found.holders.push(text),
                "port" => found.ports.push(text),
                "volume" => found.volumes.push(text),
                "container" => {
                    let mut parts = value.split('\t').map(str::to_string);
                    found
                        .containers
                        .push(std::array::from_fn(|_| parts.next().unwrap_or_default()));
                }
                _ => {}
            }
        }
        found
    }

    fn web(&self) -> Web {
        if self.own_web {
            Web::Own
        } else if self.holders.is_empty() {
            Web::Missing
        } else {
            Web::Other(self.holders.join(" and "))
        }
    }

    /// What deployments need, whether it is there, and what that means.
    fn needs(&self, builds: bool) -> Vec<(&'static str, bool, String)> {
        let docker = !self.docker.is_empty();
        let mut rows = vec![(
            "Docker",
            docker,
            match docker {
                true => format!("Version {}.", self.docker),
                false => "Not installed, or not running.".into(),
            },
        )];
        if builds {
            return rows;
        }
        let (on, manager) = (
            self.swarm.starts_with("active"),
            self.swarm.ends_with("true"),
        );
        rows.push((
            "Swarm mode",
            on && manager,
            match (on, manager) {
                (true, true) => "On.",
                (true, false) => {
                    "This server is only a worker of a Swarm. Add the manager of that Swarm instead."
                }
                _ => "Off.",
            }
            .into(),
        ));
        rows.push((
            "Shared network",
            self.network == "overlay",
            match self.network.as_str() {
                "overlay" => "There.".into(),
                "" => "Missing.".into(),
                other => format!(
                    "dokploy-network exists as a {other} network. It has to be an overlay network."
                ),
            },
        ));
        rows.push(match self.web() {
            Web::Own => ("Web server", true, "Traefik runs.".into()),
            Web::Missing => (
                "Web server",
                false,
                "Missing. Applications need it for domains and HTTPS.".into(),
            ),
            Web::Other(who) => (
                "Web server",
                false,
                format!("Ports 80 and 443 belong to {who}. OpenDeploy leaves it alone, so applications can use their own ports here but get no domains."),
            ),
        });
        rows
    }

    pub fn ready(&self, builds: bool) -> bool {
        self.needs(builds).iter().all(|(_, good, _)| *good)
    }

    /// Whether the button that adds the missing parts would change anything.
    pub fn can_be_completed(&self, builds: bool) -> bool {
        let web = matches!(self.web(), Web::Other(_));
        self.needs(builds)
            .iter()
            .any(|(name, good, _)| !good && !(web && *name == "Web server"))
    }

    pub fn needs_table(&self, builds: bool) -> Html {
        ui::table(
            &["Needed", "", "Found"],
            html! {
                @for (name, good, text) in self.needs(builds) {
                    tr { td { (name) } td { @if good { span class="badge good" { "OK" } } @else { span class="badge bad" { "Missing" } } } td { (text) } }
                }
            },
        )
    }

    /// The containers, volumes and ports that somebody else may depend on.
    pub fn inventory(&self) -> Html {
        html! {
            h2 { "Containers on it" }
            @if self.containers.is_empty() { p.muted { "None." } }
            @else {
                (ui::table(&["Name", "Image", "State", "Ports"], html! {
                    @for [name, image, state, ports] in &self.containers {
                        tr { td { (name) } td { (image) } td { (state) } td { (ports) } }
                    }
                }))
            }
            h2 { "Volumes" }
            @if self.volumes.is_empty() { p.muted { "None." } } @else { p { (self.volumes.join(", ")) } }
            h2 { "Other programs that listen for connections" }
            @if self.ports.is_empty() { p.muted { "None." } }
            @else { ul { @for port in &self.ports { li { (port) } } } }
        }
    }
}

/// Refuses sign-in by password over SSH. It goes back to how it was if the server does not accept
/// the new settings.
pub const KEYS_ONLY: &str = r#"set -e
sshd=$(command -v sshd || echo /usr/sbin/sshd)
[ -d /etc/ssh/sshd_config.d ] && grep -qiE '^[[:space:]]*Include[[:space:]]+/etc/ssh/sshd_config.d/' /etc/ssh/sshd_config || {
  echo "This server keeps its SSH settings in one file. Set PasswordAuthentication and KbdInteractiveAuthentication to no in /etc/ssh/sshd_config yourself." >&2; exit 1; }
if [ -z "$SSH_KEY_WORKS" ]; then
  found=
  for home in $(getent passwd | awk -F: '$7 !~ /(nologin|false)$/{print $6}'); do [ ! -s "$home/.ssh/authorized_keys" ] || found=yes; done
  [ -n "$found" ] || { echo "Nobody has an SSH key on this machine yet, so you would lock yourself out." >&2; exit 1; }
fi
file=/etc/ssh/sshd_config.d/00-opendeploy.conf
printf 'PasswordAuthentication no\nKbdInteractiveAuthentication no\n' > "$file"
if ! "$sshd" -t || ! "$sshd" -T | grep -qi '^passwordauthentication no'; then
  rm -f "$file"; echo "SSH did not accept the new settings, so nothing was changed." >&2; exit 1
fi
systemctl reload ssh 2>/dev/null || systemctl reload sshd
echo "SSH accepts only keys now."
"#;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tells_what_a_server_lacks() {
        let empty = Found::parse("docker=\nswarm=\nnetwork=\nport=22 sshd\n");
        assert!(!empty.ready(false) && empty.can_be_completed(false));
        assert!(matches!(empty.web(), Web::Missing));

        let ready =
            "docker=28.2\nswarm=active true\nnetwork=overlay\nweb=own\nholder=dokploy-traefik\n";
        assert!(Found::parse(ready).ready(false));

        let busy = Found::parse(
            "docker=28.2\nswarm=active true\nnetwork=overlay\nholder=nginx\nholder=nginx\ncontainer=db\tpostgres:17\tUp 2 days\t\nvolume=data\n",
        );
        assert!(!busy.ready(false) && !busy.can_be_completed(false));
        assert!(matches!(busy.web(), Web::Other(who) if who == "nginx"));
        assert_eq!(busy.containers[0][1], "postgres:17");

        let worker = Found::parse("docker=28.2\nswarm=active false\nnetwork=overlay\nweb=own\n");
        assert!(!worker.ready(false) && worker.ready(true));
    }

    #[test]
    fn scripts_are_valid_shell() {
        let scripts = [
            SMALL.to_string(),
            prepare_script(),
            protect_script(&Target::Local),
            FOUND.to_string(),
            KEYS_ONLY.to_string(),
        ];
        for script in scripts {
            let out = std::process::Command::new("sh")
                .args(["-n", "-c", &script])
                .output()
                .unwrap();
            assert!(
                out.status.success(),
                "{}",
                String::from_utf8_lossy(&out.stderr)
            );
        }
    }
}
