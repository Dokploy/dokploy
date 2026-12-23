//! One action for several services of a project.

use axum::Form;
use axum::extract::{Path, State};
use axum::response::Redirect;
use maud::{Html, html};
use serde_json::json;
use sqlx::AssertSqlSafe;

use crate::access::Actor;
use crate::api::form;
use crate::error::{AppError, AppResult, bad};
use crate::projects::service_url;
use crate::runs::{SERVICES, table};
use crate::{App, apps, compose, databases, icons, ui};

const ACTIONS: [(&str, &str); 5] = [
    ("deploy", "Deploy"),
    ("start", "Start"),
    ("restart", "Restart"),
    ("stop", "Stop"),
    ("delete", "Delete"),
];

pub struct Row {
    pub kind: String,
    pub id: String,
    pub name: String,
    pub status: String,
    pub icon: bool,
}

/// The services of one environment with a form to choose from them.
pub fn list(actor: &Actor, project: &str, rows: &[Row]) -> Html {
    html! {
        form.services method="post" action=(format!("/projects/{project}/services")) data-confirm="Do this with all chosen services?" {
            div.grid {
                @for s in rows {
                    @let url = service_url(&s.kind, s.id.clone());
                    div.tile {
                        div.tile-head {
                            a href=(url) { (s.name) }
                            @if s.icon { (icons::image(&url)) } @else { (icons::of_kind(&s.kind)) }
                        }
                        div.tile-foot {
                            input type="checkbox" name="service" value=(format!("{}:{}", s.kind, s.id)) aria-label=(format!("Choose {}", s.name));
                            span.muted { (s.kind) }
                            (ui::badge(&s.status))
                        }
                    }
                }
            }
            details {
                summary { "Change several at once" }
                label { "With the chosen services" select name="action" {
                    @for (value, name) in ACTIONS { @if value != "delete" || actor.may("delete_services") { option value=(value) { (name) } } }
                } }
                @if actor.may("delete_services") {
                    label.check { input type="checkbox" name="volumes" value="yes"; "When deleting, also delete their volumes with all data" }
                }
                button { "Apply" }
            }
        }
    }
}

async fn act(
    app: &App,
    actor: &Actor,
    kind: &str,
    id: &str,
    action: &str,
    volumes: bool,
) -> AppResult<Redirect> {
    let (state, actor) = (State(app.clone()), actor.clone());
    let delete = match volumes {
        true => json!({"volumes": "yes"}),
        false => json!({}),
    };
    if action == "delete" {
        actor.check(false, "/applications/{id}/delete", id)?;
    }
    let path = Path(id.to_string());
    match (table(kind)?, action) {
        ("application", "deploy") => apps::deploy(state, actor, path).await,
        ("application", "start") => apps::start_service(state, actor, path).await,
        ("application", "restart") => apps::restart(state, actor, path).await,
        ("application", "stop") => apps::stop_service(state, actor, path).await,
        ("application", "delete") => apps::delete(state, actor, path, form(delete)?).await,
        ("compose", "deploy") => compose::deploy(state, actor, path).await,
        ("compose", "start") => compose::start(state, actor, path).await,
        ("compose", "restart") => compose::restart(state, actor, path).await,
        ("compose", "stop") => compose::stop(state, actor, path).await,
        ("compose", "delete") => compose::delete(state, actor, path, form(delete)?).await,
        (kind, action) => {
            let path = Path((kind.to_string(), id.to_string()));
            match action {
                "deploy" | "start" => databases::deploy(state, actor, path).await,
                "restart" => databases::restart(state, actor, path).await,
                "stop" => databases::stop(state, actor, path).await,
                "delete" => databases::delete(state, actor, path, form(delete)?).await,
                _ => bad("Choose what to do."),
            }
        }
    }
}

pub async fn apply(
    State(app): State<App>,
    actor: Actor,
    Path(project): Path<String>,
    Form(fields): Form<Vec<(String, String)>>,
) -> AppResult<Html> {
    let field = |name: &str| fields.iter().find(|(n, _)| n == name);
    let action = field("action").map_or("", |(_, v)| v.as_str());
    if !ACTIONS.iter().any(|(value, _)| *value == action) {
        return bad("Choose what to do.");
    }
    let chosen: Vec<(&str, &str)> = fields
        .iter()
        .filter(|(name, _)| name == "service")
        .filter_map(|(_, value)| value.split_once(':'))
        .collect();
    if chosen.is_empty() {
        return bad("Choose at least one service.");
    }
    let mut results = Vec::new();
    for (kind, id) in chosen {
        let name: Option<String> = sqlx::query_scalar(AssertSqlSafe(format!(
            r#"select svc.name from ({SERVICES}) svc join environment e using ("environmentId")
               where svc.kind = $1 and svc.id = $2 and e."projectId" = $3 and svc."organizationId" = $4 and ($5::text[] is null or svc.id = any($5))"#
        )))
        .bind(kind)
        .bind(id)
        .bind(&project)
        .bind(&actor.org_id)
        .bind(actor.services())
        .fetch_optional(&app.pool)
        .await?;
        let name = name.ok_or(AppError::NotFound)?;
        // One service that cannot do it must not keep the others from doing it.
        let volumes = field("volumes").is_some();
        let result = match Box::pin(act(&app, &actor, kind, id, action, volumes)).await {
            Ok(to) => Ok(to.location().to_string()),
            Err(AppError::BadRequest(m) | AppError::Remote(m)) => Err(m),
            Err(AppError::Forbidden(m)) => Err(m.to_string()),
            Err(e) => return Err(e),
        };
        results.push((name, result));
    }
    let title = ACTIONS.iter().find(|(value, _)| *value == action);
    Ok(ui::page(
        &actor,
        &format!(
            "{} {} services",
            title.map_or("", |(_, t)| t),
            results.len()
        ),
        html! {
            p { a href=(format!("/projects/{project}")) { "Back to the project" } }
            (ui::table(&["Service", ""], html! {
                @for (name, result) in &results {
                    tr {
                        td { (name) }
                        td { @match result {
                            Ok(to) if to.starts_with("/jobs/") => { "Started. " a href=(to) { "Watch" } },
                            Ok(_) => "Done",
                            Err(m) => { (ui::badge("error")) " " (m) },
                        } }
                    }
                }
            }))
        },
    ))
}
