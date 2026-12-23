use axum::Form;
use axum::extract::{Path, State};
use axum::response::Redirect;
use maud::{Html, html};
use serde::Deserialize;

use crate::access::Actor;
use crate::error::{AppResult, bad};
use crate::util::is_package;
use crate::{App, jobs, servers, ui};

const DETECT: &str = "
export DEBIAN_FRONTEND=noninteractive NEEDRESTART_MODE=a
if command -v apt-get >/dev/null; then PM=apt
elif command -v dnf >/dev/null; then PM=dnf
elif command -v yum >/dev/null; then PM=yum
elif command -v apk >/dev/null; then PM=apk
else echo 'No supported package manager (apt, dnf, yum, apk) was found.' >&2; exit 1; fi
APT='apt-get -y -o DPkg::Lock::Timeout=120 -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold'
";

const PENDING: &str = "
echo $PM
case $PM in
  apt) apt list --upgradable 2>/dev/null | grep / ;;
  dnf|yum) $PM -q check-update 2>/dev/null | awk 'NF==3' ;;
  apk) apk version -l '<' 2>/dev/null | tail -n +2 ;;
esac
true
";

pub async fn show(State(app): State<App>, actor: Actor, Path(id): Path<String>) -> AppResult<Html> {
    let (view, target) = servers::open(&app, &actor, &id).await?;
    let text = target.root(&format!("{DETECT}{PENDING}")).await?.ok()?;
    let (manager, pending) = text.split_once('\n').unwrap_or((&text, ""));
    let count = pending.lines().count();
    let url = format!("/servers/{id}/packages");
    Ok(ui::server_page(
        &actor,
        &view,
        "Updates and packages",
        html! {
            p { "Package manager: " (manager) ". "
                @if count == 0 { "No pending updates in the current package lists." }
                @else { (count) " packages can be updated." } }
            (ui::action(&url, "Refresh package lists", None, &[("action", "update"), ("names", "")]))
            (ui::action(&url, "Install all updates", Some("Install all pending updates? Services may restart."),
                &[("action", "upgrade"), ("names", "")]))
            (ui::action(&url, "Remove unused packages", Some("Remove packages that nothing depends on any more?"),
                &[("action", "autoremove"), ("names", "")]))
            @if count > 0 { details { summary { "Pending updates" } pre.log { (pending) } } }
            h2 { "Install or remove packages" }
            form method="post" action=(url) {
                label { "Package names, separated by spaces" input name="names" required autocapitalize="off"; }
                label { "Action" select name="action" {
                    option value="install" { "Install" }
                    option value="remove" { "Remove" }
                } }
                button { "Run" }
            }
        },
    ))
}

#[derive(Deserialize)]
pub struct PackageInput {
    action: String,
    names: String,
}

fn script(action: &str, names: &[&str]) -> Option<String> {
    // Every name has passed is_package, so none needs quoting.
    let names = names.join(" ");
    let (apt, dnf, apk) = match action {
        "update" => (
            "apt-get -o DPkg::Lock::Timeout=120 update".into(),
            "$PM makecache".into(),
            "apk update".into(),
        ),
        "upgrade" => (
            "apt-get update && $APT upgrade".into(),
            "$PM -y upgrade".into(),
            "apk upgrade --update-cache".into(),
        ),
        "autoremove" => (
            "$APT autoremove".into(),
            "$PM -y autoremove".into(),
            "echo 'apk removes unused packages by itself.'".into(),
        ),
        "install" => (
            format!("$APT install {names}"),
            format!("$PM -y install {names}"),
            format!("apk add {names}"),
        ),
        "remove" => (
            format!("$APT remove {names}"),
            format!("$PM -y remove {names}"),
            format!("apk del {names}"),
        ),
        _ => return None,
    };
    let (apt, dnf, apk): (String, String, String) = (apt, dnf, apk);
    Some(format!(
        "{DETECT}case $PM in\napt) {apt} ;;\ndnf|yum) {dnf} ;;\napk) {apk} ;;\nesac\n"
    ))
}

pub async fn act(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(input): Form<PackageInput>,
) -> AppResult<Redirect> {
    let names: Vec<&str> = input.names.split_whitespace().collect();
    if names.iter().any(|n| !is_package(n)) {
        return bad("One of the package names is not valid.");
    }
    if names.is_empty() && matches!(input.action.as_str(), "install" | "remove") {
        return bad("Enter at least one package name.");
    }
    if input.action == "remove"
        && names
            .iter()
            .any(|n| matches!(*n, "openssh-server" | "sudo"))
    {
        return bad("Removing that package would cut OpenDeploy off from the server.");
    }
    let Some(script) = script(&input.action, &names) else {
        return bad("Unknown action.");
    };
    let (view, target) = servers::open(&app, &actor, &id).await?;
    let title = format!(
        "{}: packages {} {}",
        view.name,
        input.action,
        names.join(" ")
    );
    let url = jobs::root_script(&app, &actor, target, title.trim().into(), script, None).await?;
    Ok(Redirect::to(&url))
}
