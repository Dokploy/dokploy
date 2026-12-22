use axum::Form;
use axum::extract::{Path, State};
use axum::response::Redirect;
use maud::{Html, html};
use serde::Deserialize;

use crate::access::Actor;
use crate::error::{AppResult, bad};
use crate::util::{is_unit, quote};
use crate::{App, jobs, servers, ui};

pub async fn show(State(app): State<App>, actor: Actor, Path(id): Path<String>) -> AppResult<Html> {
    let (view, target) = servers::open(&app, &actor, &id).await?;
    let text = target
        .root("command -v systemctl >/dev/null || { echo 'This server does not use systemd.' >&2; exit 1; }
systemctl list-units --type=service --all --no-legend --plain --no-pager")
        .await?
        .ok()?;
    let url = format!("/servers/{id}/services");
    Ok(ui::server_page(
        &actor,
        &view,
        "Services",
        ui::table(
            &["Service", "State", "Description", ""],
            html! {
                @for line in text.lines() {
                    @let mut parts = line.split_whitespace();
                    @let unit = parts.next().unwrap_or("");
                    @let load = parts.next().unwrap_or("");
                    @let state = parts.next().unwrap_or("");
                    @let description = parts.skip(1).collect::<Vec<_>>().join(" ");
                    @if load == "loaded" {
                        tr {
                            td { (unit) }
                            td { (ui::badge(state)) }
                            td { (description) }
                            td {
                                @if state == "active" {
                                    (ui::action(&url, "Restart", Some(&format!("Restart {unit}?")), &[("action", "restart"), ("unit", unit)]))
                                    @if !is_ssh(unit) {
                                        (ui::action(&url, "Stop", Some(&format!("Stop {unit}?")), &[("action", "stop"), ("unit", unit)]))
                                    }
                                } @else {
                                    (ui::action(&url, "Start", None, &[("action", "start"), ("unit", unit)]))
                                }
                                @if !is_ssh(unit) {
                                    (ui::action(&url, "Disable at boot", Some(&format!("Stop {unit} from starting at boot?")), &[("action", "disable"), ("unit", unit)]))
                                }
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
