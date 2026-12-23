//! Finds projects and services by name, in everything the caller may see.

use axum::extract::{Query, State};
use maud::{Html, html};
use serde::Deserialize;
use sqlx::{AssertSqlSafe, Row};

use crate::access::Actor;
use crate::error::AppResult;
use crate::runs::SERVICES;
use crate::{App, ui};

#[derive(Deserialize)]
pub struct Wanted {
    #[serde(default)]
    q: String,
}

const SHOWN: usize = 100;

pub async fn show(
    State(app): State<App>,
    actor: Actor,
    Query(i): Query<Wanted>,
) -> AppResult<Html> {
    let q = i.q.trim();
    let projects = sqlx::query(
        r#"select "projectId", name, coalesce(description, '') from project
           where "organizationId" = $1 and ($2::text[] is null or "projectId" = any($2))
             and position(lower($3) in lower(concat_ws(' ', name, description))) > 0
           order by name limit 100"#,
    )
    .bind(&actor.org_id)
    .bind(actor.projects())
    .bind(q)
    .fetch_all(&app.pool)
    .await?;
    let services = sqlx::query(AssertSqlSafe(format!(
        r#"select s.kind, s.id, s.name, s."appName", p.name, e.name
           from ({SERVICES}) s join environment e using ("environmentId") join project p using ("projectId")
           where s."organizationId" = $1 and ($2::text[] is null or s.id = any($2))
             and (position(lower($3) in lower(concat_ws(' ', s.name, s."appName", s.id))) > 0
               or exists (select 1 from domain d where s.id in (d."applicationId", d."composeId") and position(lower($3) in lower(d.host)) > 0))
           order by s.name, s.id limit 100"#
    )))
    .bind(&actor.org_id)
    .bind(actor.services())
    .bind(q)
    .fetch_all(&app.pool)
    .await?;
    let cut = projects.len() == SHOWN || services.len() == SHOWN;
    Ok(ui::page(
        &actor,
        "Search",
        html! {
            form.filter method="get" {
                label { "Name, domain or ID" input name="q" type="search" value=(q) autofocus autocapitalize="off"; }
                button { "Search" }
            }
            @if projects.is_empty() && services.is_empty() { p.muted { "Nothing found." } }
            @if cut { p.muted { "Only the first " (SHOWN) " of each kind are shown." } }
            @if !projects.is_empty() {
                h2 { "Projects" }
                (ui::table(&["Name", "Description"], html! {
                    @for r in &projects {
                        tr {
                            td { a href=(format!("/projects/{}", r.get::<&str, _>(0))) { (r.get::<&str, _>(1)) } }
                            td { (r.get::<&str, _>(2)) }
                        }
                    }
                }))
            }
            @if !services.is_empty() {
                h2 { "Services" }
                (ui::table(&["Name", "Kind", "Project", "Environment"], html! {
                    @for r in &services {
                        @let (kind, id): (&str, &str) = (r.get(0), r.get(1));
                        @let link = match kind {
                            "application" => format!("/applications/{id}"),
                            "compose" => format!("/compose/{id}"),
                            kind => format!("/databases/{kind}/{id}"),
                        };
                        tr {
                            td { a href=(link) { (r.get::<&str, _>(2)) } div.muted { (r.get::<&str, _>(3)) } }
                            td { (kind) }
                            td { (r.get::<&str, _>(4)) }
                            td { (r.get::<&str, _>(5)) }
                        }
                    }
                }))
            }
        },
    ))
}
