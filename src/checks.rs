//! Security settings and graphics cards of a server.

use std::collections::HashMap;

use axum::extract::{Path, State};
use axum::response::Redirect;
use maud::{Html, html};
use serde_json::{Value, json};

use crate::access::Actor;
use crate::error::{AppError, AppResult, bad};
use crate::{App, jobs, servers, setup, ui};

/// `sshd -T` prints the settings in effect, whichever file they come from.
const FACTS: &str = r#"
has() { command -v "$1" >/dev/null 2>&1; }
has apt-get && echo apt=yes
if has ufw; then
  echo "firewall=$(LC_ALL=C ufw status verbose 2>/dev/null | awk '/^Status:/{print $2}')"
  echo "incoming=$(LC_ALL=C ufw status verbose 2>/dev/null | awk '/^Default:/{print $2}')"
elif has firewall-cmd; then echo "firewall=$(firewall-cmd --state 2>/dev/null)"; echo incoming=deny
else echo firewall=missing; fi
sshd=$(command -v sshd || echo /usr/sbin/sshd)
if [ -x "$sshd" ]; then
  mkdir -p /run/sshd 2>/dev/null
  "$sshd" -T 2>/dev/null | awk '$1=="permitrootlogin"||$1=="passwordauthentication"||$1=="pubkeyauthentication"||$1=="kbdinteractiveauthentication"{print $1"="$2}'
fi
if has fail2ban-client; then
  if fail2ban-client ping >/dev/null 2>&1; then
    echo fail2ban=active
    fail2ban-client status sshd >/dev/null 2>&1 && echo jail=yes
  else echo fail2ban=stopped; fi
else echo fail2ban=missing; fi
if [ -f /etc/apt/apt.conf.d/20auto-upgrades ]; then grep -q 'Unattended-Upgrade "1"' /etc/apt/apt.conf.d/20auto-upgrades && echo updates=yes; fi
echo "time=$(date -u '+%Y-%m-%d %H:%M:%S') UTC"
echo "zone=$(date '+%Z')"
if has nvidia-smi; then
  nvidia-smi --query-gpu=name,memory.total,driver_version --format=csv,noheader 2>/dev/null | sed 's/^/card=/'
  nvidia-smi 2>/dev/null | sed -n 's/.*CUDA Version: *\([0-9.]*\).*/cuda=\1/p'
fi
has nvidia-container-runtime && echo toolkit=yes
echo "runtime=$(docker info --format '{{.DefaultRuntime}}' 2>/dev/null)"
echo "resources=$(docker node inspect self --format '{{json .Description.Resources.GenericResources}}' 2>/dev/null)"
true
"#;

#[derive(Default)]
struct Facts {
    one: HashMap<String, String>,
    cards: Vec<String>,
}

impl Facts {
    fn parse(text: &str) -> Self {
        let mut facts = Self::default();
        for (key, value) in text.lines().filter_map(|l| l.split_once('=')) {
            if key == "card" {
                facts.cards.push(value.into());
            } else {
                facts.one.insert(key.into(), value.into());
            }
        }
        facts
    }

    fn get(&self, key: &str) -> &str {
        self.one.get(key).map_or("", String::as_str)
    }

    /// Graphics cards that Swarm hands out to services.
    fn shared_cards(&self) -> i64 {
        let resources: Value = serde_json::from_str(self.get("resources")).unwrap_or_default();
        let found = resources.as_array().into_iter().flatten().find_map(|r| {
            let r = &r["DiscreteResourceSpec"];
            r["Kind"]
                .as_str()?
                .eq_ignore_ascii_case("gpu")
                .then(|| r["Value"].as_i64())?
        });
        found.unwrap_or(0)
    }

    fn can_be_protected(&self) -> bool {
        self.get("apt") == "yes"
            && (!matches!(self.get("firewall"), "active" | "running")
                || self.get("jail") != "yes"
                || self.get("updates") != "yes")
    }

    fn takes_passwords(&self) -> bool {
        self.get("passwordauthentication") == "yes" && self.get("pubkeyauthentication") == "yes"
    }

    /// What was checked, whether it is fine, and what it means.
    fn security(&self) -> Vec<(&'static str, bool, String)> {
        let mut rows = Vec::new();
        let on = matches!(self.get("firewall"), "active" | "running");
        rows.push(match self.get("firewall") {
            _ if on => ("Firewall", true, "Turned on.".into()),
            "missing" => (
                "Firewall",
                false,
                "Not installed. Turn it on in the Firewall tab.".into(),
            ),
            _ => (
                "Firewall",
                false,
                "Turned off. Turn it on in the Firewall tab.".into(),
            ),
        });
        if on {
            let closed = matches!(self.get("incoming"), "deny" | "reject");
            let text = match closed {
                true => {
                    "Ports without a rule are closed. Ports that Docker publishes are open all the same."
                }
                false => "Ports without a rule are open.",
            };
            rows.push(("Other ports", closed, text.into()));
        }
        let password = self.get("passwordauthentication");
        if password.is_empty() {
            rows.push(("SSH", false, "Its settings could not be read.".into()));
        } else {
            let keys = self.get("pubkeyauthentication") == "yes";
            let text = if keys { "Allowed." } else { "Not allowed." };
            rows.push(("SSH sign-in with a key", keys, text.into()));
            // PAM asks for the password through this second way when it is on.
            let password = password == "yes" || self.get("kbdinteractiveauthentication") == "yes";
            rows.push((
                "SSH sign-in with a password",
                !password,
                match password {
                    true => "Allowed, so passwords can be guessed.".into(),
                    false => "Not allowed.".into(),
                },
            ));
            let root = self.get("permitrootlogin");
            rows.push((
                "SSH sign-in as root",
                root != "yes" || !password,
                match root {
                    "no" => "Not allowed.".into(),
                    "yes" => "Allowed.".into(),
                    _ => "Allowed with a key only.".to_string(),
                },
            ));
        }
        rows.push(match (self.get("fail2ban"), self.get("jail")) {
            ("active", "yes") => (
                "Fail2ban",
                true,
                "Blocks addresses that guess SSH passwords.".into(),
            ),
            ("active", _) => ("Fail2ban", false, "Runs, but does not watch SSH.".into()),
            ("stopped", _) => ("Fail2ban", false, "Installed, but not running.".into()),
            _ => ("Fail2ban", false, "Not installed.".into()),
        });
        let updates = self.get("updates") == "yes";
        rows.push((
            "Automatic security updates",
            updates,
            match updates {
                true => "Turned on.".into(),
                false => {
                    "Not found. On Debian and Ubuntu the package unattended-upgrades does this."
                        .into()
                }
            },
        ));
        rows
    }
}

/// The same checks for the public API.
pub async fn json(app: &App, actor: &Actor, id: &str) -> AppResult<Value> {
    let (_, target) = servers::open(app, actor, id).await?;
    let facts = Facts::parse(&target.root(FACTS).await?.ok()?);
    let checks = facts.security().into_iter();
    let shared = facts.shared_cards();
    Ok(json!({
        "checks": checks.map(|(name, good, text)| json!({"name": name, "ok": good, "result": text})).collect::<Vec<_>>(),
        "time": facts.get("time"), "timezone": facts.get("zone"),
        "gpu": {
            "cards": facts.cards, "cudaVersion": facts.get("cuda"), "toolkitInstalled": facts.get("toolkit") == "yes",
            "runtimeConfigured": facts.get("runtime") == "nvidia", "sharedWithServices": shared,
        },
    }))
}

pub async fn protect(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
) -> AppResult<Redirect> {
    let (view, target) = servers::open(&app, &actor, &id).await?;
    let script = setup::protect_script(&target);
    let title = format!("Protect {}", view.name);
    let url = jobs::root_script(&app, &actor, target, title, script, None).await?;
    Ok(Redirect::to(&url))
}

pub async fn keys_only(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
) -> AppResult<Redirect> {
    let (view, target) = servers::open(&app, &actor, &id).await?;
    // OpenDeploy itself signs in with a key, so for other servers one is known to work.
    let works = if target.is_local() { "" } else { "yes" };
    let script = format!("SSH_KEY_WORKS={works}\n{}", setup::KEYS_ONLY);
    let title = format!("Turn off SSH passwords on {}", view.name);
    let url = jobs::root_script(&app, &actor, target, title, script, None).await?;
    Ok(Redirect::to(&url))
}

pub async fn show(State(app): State<App>, actor: Actor, Path(id): Path<String>) -> AppResult<Html> {
    let (view, target) = servers::open(&app, &actor, &id).await?;
    let facts = Facts::parse(&target.root(FACTS).await?.ok()?);
    let (cards, shared) = (facts.cards.len() as i64, facts.shared_cards());
    let toolkit = facts.get("toolkit") == "yes";
    let ready = cards > 0 && shared == cards && facts.get("runtime") == "nvidia";
    Ok(ui::server_page(
        &actor,
        &view,
        "Security",
        html! {
            (ui::table(&["Check", "", "Result"], html! {
                @for (name, good, text) in facts.security() {
                    tr { td { (name) } td { @if good { span class="badge good" { "OK" } } @else { span class="badge bad" { "Check" } } } td { (text) } }
                }
            }))
            @if facts.can_be_protected() {
                (ui::main_action(&format!("/servers/{id}/security/protect"), "Turn on protection", Some("Set up the firewall, SSH protection and security updates on this server?")))
                p.muted { "Installs ufw, fail2ban and unattended-upgrades where they are missing. The firewall keeps SSH, 80 and 443 open, and stays off if another port is in use." }
            }
            @if facts.takes_passwords() {
                (ui::action(&format!("/servers/{id}/security/keys-only"), "Turn off SSH passwords",
                    Some("From now on SSH accepts only keys, for you as well. If you have no key of your own, only the console of your provider lets you in without OpenDeploy. Continue?"), &[]))
            }
            p { "Clock of the server: " (facts.get("time")) ". Its time zone is " (facts.get("zone")) "." }
            h2 { "Graphics cards" }
            @if cards == 0 {
                p.muted { "No NVIDIA card with a working driver was found. Install the driver first if this server has one." }
            } @else {
                ul { @for card in &facts.cards { li { (card) } } }
                @if !facts.get("cuda").is_empty() { p { "CUDA " (facts.get("cuda")) } }
                @if ready { p { "Services on this server can use " (shared) " of them." } }
                @else if !toolkit { p { "Install the package nvidia-container-toolkit first, so that containers can use them." } }
                @else {
                    p { "Services cannot use them yet." }
                    (ui::action(&format!("/servers/{id}/gpu"), "Let services use them",
                        Some("Change the Docker settings and restart Docker? All containers on this server go offline for a moment."), &[]))
                }
            }
        },
    ))
}

/// Keeps the other settings of Docker.
fn docker_settings(old: &str, cards: usize) -> Result<String, String> {
    let old = if old.trim().is_empty() { "{}" } else { old };
    let mut config: Value = serde_json::from_str(old)
        .map_err(|e| format!("/etc/docker/daemon.json is not valid: {e}. Correct it first."))?;
    if !config.is_object() {
        return Err("/etc/docker/daemon.json is not valid. Correct it first.".into());
    }
    config["runtimes"]["nvidia"] = json!({"path": "nvidia-container-runtime", "args": []});
    config["default-runtime"] = json!("nvidia");
    let others = config["node-generic-resources"].as_array().cloned();
    let mut resources: Vec<Value> = others.unwrap_or_default();
    resources.retain(|r| {
        let name = r.as_str().and_then(|r| r.split('=').next()).unwrap_or("");
        !name.eq_ignore_ascii_case("gpu") && !name.eq_ignore_ascii_case("nvidia-gpu")
    });
    resources.push(json!(format!("GPU={cards}")));
    config["node-generic-resources"] = resources.into();
    Ok(format!("{config:#}\n"))
}

const GPU_SCRIPT: &str = r#"set -e
file=/etc/docker/daemon.json
toolkit=/etc/nvidia-container-runtime/config.toml
cat > "$file.new"
command -v systemctl >/dev/null || { rm "$file.new"; echo 'Docker can only be restarted here with systemd, which this server does not use.' >&2; exit 1; }
if ! dockerd --validate --config-file "$file.new"; then rm "$file.new"; exit 1; fi
mkdir -p "${toolkit%/*}"
[ ! -f "$file" ] || cp -p "$file" "$file.previous"
[ ! -f "$toolkit" ] || cp -p "$toolkit" "$toolkit.previous"
# Must stand above the first table of the file.
{ echo 'swarm-resource = "DOCKER_RESOURCE_GPU"'; [ ! -f "$toolkit" ] || sed '/^#* *swarm-resource/d' "$toolkit"; } > "$toolkit.new"
mv "$toolkit.new" "$toolkit"; mv "$file.new" "$file"
echo 'Restarting Docker.'
if ! systemctl restart docker; then
  echo 'Docker did not start with these settings. The previous ones are put back.' >&2
  if [ -f "$file.previous" ]; then mv "$file.previous" "$file"; else rm "$file"; fi
  if [ -f "$toolkit.previous" ]; then mv "$toolkit.previous" "$toolkit"; else rm "$toolkit"; fi
  systemctl reset-failed docker || true
  systemctl restart docker
  exit 1
fi
i=0; until docker node inspect self >/dev/null 2>&1; do i=$((i+1)); [ $i -lt 30 ] || { echo 'Docker runs, but Swarm mode does not answer.' >&2; exit 1; }; sleep 1; done
docker node update --label-add gpu=true "$(docker info --format '{{.Swarm.NodeID}}')" >/dev/null
docker node inspect self --format '{{json .Description.Resources.GenericResources}}' | grep -qi gpu || { echo 'Swarm does not list the graphics cards.' >&2; exit 1; }
echo 'Services on this server can use the graphics cards. The server also has the label gpu=true to place services on it.'
"#;

pub async fn set_up_gpu(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
) -> AppResult<Redirect> {
    let (view, target) = servers::open(&app, &actor, &id).await?;
    let facts = Facts::parse(&target.root(FACTS).await?.ok()?);
    if facts.cards.is_empty() || facts.get("toolkit") != "yes" {
        return bad(
            "The NVIDIA driver and the package nvidia-container-toolkit must be installed first.",
        );
    }
    let old = target
        .root("cat /etc/docker/daemon.json 2>/dev/null || true")
        .await?
        .ok()?;
    let config = docker_settings(&old, facts.cards.len()).map_err(AppError::BadRequest)?;
    let title = format!("Let services on {} use the graphics cards", view.name);
    let url = jobs::root_script(
        &app,
        &actor,
        target,
        title,
        GPU_SCRIPT.into(),
        Some(config.into_bytes()),
    )
    .await?;
    Ok(Redirect::to(&url))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn docker_settings_keep_what_is_there() {
        let old = r#"{"log-opts":{"max-size":"10m"},"runtimes":{"x":{"path":"y"}},"node-generic-resources":["GPU=1","disk=2"]}"#;
        let new: Value = serde_json::from_str(&docker_settings(old, 2).unwrap()).unwrap();
        assert_eq!(new["log-opts"]["max-size"], "10m");
        assert_eq!(new["runtimes"]["x"]["path"], "y");
        assert_eq!(new["default-runtime"], "nvidia");
        assert_eq!(new["node-generic-resources"], json!(["disk=2", "GPU=2"]));
        assert!(docker_settings("", 1).is_ok());
        assert!(docker_settings("[]", 1).is_err() && docker_settings("{", 1).is_err());
    }

    #[test]
    fn judges_the_security() {
        let good = |text: &str, name: &str| {
            let rows = Facts::parse(text).security();
            rows.iter().find(|r| r.0 == name).map(|r| r.1)
        };
        assert_eq!(
            good("firewall=active\nincoming=allow", "Firewall"),
            Some(true)
        );
        assert_eq!(
            good("firewall=active\nincoming=allow", "Other ports"),
            Some(false)
        );
        assert_eq!(good("firewall=inactive", "Other ports"), None);
        let ssh =
            "passwordauthentication=no\nkbdinteractiveauthentication=yes\npermitrootlogin=yes";
        assert_eq!(good(ssh, "SSH sign-in with a password"), Some(false));
        assert_eq!(good(ssh, "SSH sign-in as root"), Some(false));
        let cards = r#"resources=[{"DiscreteResourceSpec":{"Kind":"GPU","Value":2}}]"#;
        assert_eq!(Facts::parse(cards).shared_cards(), 2);
        assert_eq!(Facts::parse("resources=null").shared_cards(), 0);
    }
}
