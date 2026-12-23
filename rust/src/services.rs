use std::collections::BTreeMap;

use axum::Form;
use axum::extract::{Path, State};
use axum::response::Redirect;
use maud::{Html, html};
use serde::Deserialize;

use crate::access::Actor;
use crate::error::{AppResult, bad};
use crate::util::{is_unit, quote};
use crate::{App, jobs, servers, ui};

#[derive(Debug, PartialEq)]
struct Unit<'a> {
    name: &'a str,
    state: &'a str,
    description: String,
    /// Empty for services that have no file of their own.
    at_boot: &'a str,
}

/// systemd lists only what it has loaded, and it forgets a service that is stopped and disabled. The
/// files of the services fill that gap.
fn merge<'a>(units: &'a str, files: &'a str) -> Vec<Unit<'a>> {
    let mut at_boot: BTreeMap<&str, &str> = files
        .lines()
        .filter_map(|line| {
            let mut parts = line.split_whitespace();
            Some((parts.next()?, parts.next()?))
        })
        // An alias is another name of a service that is listed anyway, and a template needs a name.
        .filter(|(name, state)| *state != "alias" && !name.contains("@."))
        .collect();
    let mut all: Vec<_> = units
        .lines()
        .filter_map(|line| {
            let mut parts = line.split_whitespace();
            let (name, load, state) = (parts.next()?, parts.next()?, parts.next()?);
            let at_boot = at_boot.remove(name).unwrap_or("");
            (load == "loaded").then(|| Unit {
                name,
                state,
                description: parts.skip(1).collect::<Vec<_>>().join(" "),
                at_boot,
            })
        })
        .collect();
    let rest = at_boot.into_iter().filter(|(_, state)| *state != "masked");
    all.extend(rest.map(|(name, at_boot)| Unit {
        name,
        state: "inactive",
        description: String::new(),
        at_boot,
    }));
    all.sort_by_key(|u| u.name);
    all
}

pub async fn show(State(app): State<App>, actor: Actor, Path(id): Path<String>) -> AppResult<Html> {
    let (view, target) = servers::open(&app, &actor, &id).await?;
    let text = target
        .root("command -v systemctl >/dev/null || { echo 'This server does not use systemd.' >&2; exit 1; }
systemctl list-units --type=service --all --no-legend --plain --no-pager
echo ---
systemctl list-unit-files --type=service --no-legend --no-pager")
        .await?
        .ok()?;
    let (units, files) = text.split_once("---\n").unwrap_or((&text, ""));
    let url = format!("/servers/{id}/services");
    Ok(ui::server_page(
        &actor,
        &view,
        "Services",
        ui::table(
            &["Service", "State", "Starts at boot", "Description", ""],
            html! {
                @for u in merge(units, files) {
                    @let unit = u.name;
                    tr {
                        td { (unit) }
                        td { (ui::badge(u.state)) }
                        td { @match u.at_boot { "enabled" => "Yes", "disabled" => "No", _ => "" } }
                        td { (u.description) }
                        td {
                            @if u.state == "active" {
                                (ui::action(&url, "Restart", Some(&format!("Restart {unit}?")), &[("action", "restart"), ("unit", unit)]))
                                @if !is_ssh(unit) {
                                    (ui::action(&url, "Stop", Some(&format!("Stop {unit}?")), &[("action", "stop"), ("unit", unit)]))
                                }
                            } @else {
                                (ui::action(&url, "Start", None, &[("action", "start"), ("unit", unit)]))
                            }
                            @if u.at_boot == "enabled" && !is_ssh(unit) {
                                (ui::action(&url, "Disable at boot", Some(&format!("Stop {unit} from starting at boot?")), &[("action", "disable"), ("unit", unit)]))
                            }
                            @if u.at_boot == "disabled" {
                                (ui::action(&url, "Enable at boot", None, &[("action", "enable"), ("unit", unit)]))
                            }
                        }
                    }
                }
            },
        ),
    ))
}

fn is_ssh(unit: &str) -> bool {
    matches!(unit.split('.').next(), Some("ssh" | "sshd"))
}

#[derive(Deserialize)]
pub struct ServiceInput {
    action: String,
    unit: String,
}

pub async fn act(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(input): Form<ServiceInput>,
) -> AppResult<Redirect> {
    if !is_unit(&input.unit) {
        return bad("That is not a valid service name.");
    }
    if !matches!(
        input.action.as_str(),
        "start" | "stop" | "restart" | "enable" | "disable"
    ) {
        return bad("Unknown action.");
    }
    if is_ssh(&input.unit) && matches!(input.action.as_str(), "stop" | "disable") {
        return bad("Stopping SSH would cut you off from the server.");
    }
    let (view, target) = servers::open(&app, &actor, &id).await?;
    let unit = quote(&input.unit);
    let script = format!(
        "systemctl {} {unit} && echo \"State: $(systemctl is-active {unit}), at boot: $(systemctl is-enabled {unit} 2>/dev/null)\"",
        input.action
    );
    let title = format!("{}: {} {}", view.name, input.action, input.unit);
    let url = jobs::root_script(&app, &actor, target, title, script, None).await?;
    Ok(Redirect::to(&url))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stopped_services_are_listed_too() {
        let units = "ssh.service loaded active running OpenBSD server\ngone.service not-found inactive dead gone\ngetty@tty1.service loaded active running Getty\n";
        let files = "app.service disabled enabled\nssh.service enabled enabled\nsshd.service alias -\ngetty@.service enabled enabled\nold.service masked enabled\n";
        let all = merge(units, files);
        let short: Vec<_> = all.iter().map(|u| (u.name, u.state, u.at_boot)).collect();
        assert_eq!(
            short,
            [
                ("app.service", "inactive", "disabled"),
                ("getty@tty1.service", "active", ""),
                ("ssh.service", "active", "enabled"),
            ]
        );
        assert_eq!(all[2].description, "OpenBSD server");
    }
}
