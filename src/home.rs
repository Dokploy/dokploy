use std::net::SocketAddr;

use axum::extract::{ConnectInfo, State};
use axum::http::HeaderMap;
use maud::{Html, html};
use sqlx::{AssertSqlSafe, Row};

use crate::access::Actor;
use crate::error::AppResult;
use crate::overview::STATUSES;
use crate::runs::SERVICES;
use crate::{App, jobs, quick_connect, ui};

fn count(n: i64, one: &str, many: &str) -> String {
    format!("{n} {}", if n == 1 { one } else { many })
}

pub async fn show(
    State(app): State<App>,
    actor: Actor,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
) -> AppResult<Html> {
    let s = sqlx::query(AssertSqlSafe(format!(
        r#"with svc as ({SERVICES}), statuses as ({STATUSES})
           select count(*), count(*) filter (where kind = 'application'), count(*) filter (where kind = 'compose'),
             count(*) filter (where status = 'done'), count(*) filter (where status = 'running'),
             count(*) filter (where status = 'error'), count(distinct "serverId")
           from svc left join statuses t on t.id = svc.id
           where "organizationId" = $1 and ($2::text[] is null or svc.id = any($2))"#
    )))
    .bind(&actor.org_id)
    .bind(actor.services())
    .fetch_one(&app.pool)
    .await?;
    let n = |i: usize| s.get::<i64, _>(i);
    let (services, apps, compose) = (n(0), n(1), n(2));
    let (deployed, deploying, failed) = (n(3), n(4), n(5));
    let p = sqlx::query(
        r#"select count(distinct p."projectId"), count(e."environmentId") from project p
           left join environment e on e."projectId" = p."projectId" and ($3::text[] is null or e."environmentId" = any($3))
           where p."organizationId" = $1 and ($2::text[] is null or p."projectId" = any($2))"#,
    )
    .bind(&actor.org_id)
    .bind(actor.projects())
    .bind(actor.environments())
    .fetch_one(&app.pool)
    .await?;
    let projects: i64 = p.get(0);
    let remote: i64 = if actor.is_admin() {
        sqlx::query_scalar(r#"select count(*) from server where "organizationId" = $1"#)
            .bind(&actor.org_id)
            .fetch_one(&app.pool)
            .await?
    } else {
        n(6)
    };
    let servers = remote + i64::from(actor.local);
    let recent = jobs::recent(&app, &actor, 10).await?;

    Ok(ui::page(
        &actor,
        "Welcome back",
        html! {
            @if actor.local && !quick_connect::confidential(peer, &headers) {
                p.muted { "This connection is not encrypted. " a href="/servers/local/web" { "Open OpenDeploy with HTTPS" } }
            }
            div.stats {
                a.stat href="/projects" { span { "Projects" } strong { (projects) } small { (count(p.get(1), "environment", "environments")) } }
                a.stat href="/overview" { span { "Services" } strong { (services) }
                    small { (count(apps, "app", "apps")) ", " (compose) " compose, " (count(services - apps - compose, "database", "databases")) } }
                @if actor.is_admin() {
                    a.stat href="/servers" { span { "Servers" } strong { (servers) } small { (remote) " remote" } }
                }
                div.stat { span { "Status" }
                    ul {
                        li.good { strong { (deployed) } " deployed" }
                        @if deploying > 0 { li.busy { strong { (deploying) } " deploying" } }
                        li.bad { strong { (failed) } " failed" }
                        li { strong { (services - deployed - deploying - failed) } " idle" }
                    }
                }
            }
            @if services == 0 && (actor.may("create_services") || actor.may("create_projects")) {
                div.card {
                    h2 { "Put your first service online" }
                    @if servers == 0 && actor.is_admin() { p { a.button href="/servers" { "Connect a server" } } p.muted { "Your applications run there. Any VPS will do." } }
                    @else if actor.may("create_services") { p { a.button href="/deploy" { "Deploy a repository" } } p.muted { "Paste a Git address. OpenDeploy finds the framework, builds it, sets up its databases and gives it an address." } }
                    ol.steps {
                        @if actor.is_admin() && !actor.local { li.done[servers > 0] { a href="/servers" { "Add a server" } p.muted { "Any VPS, with its IP address and password." } } }
                        li.done[projects > 0] { a href="/projects" { "Create a project" } p.muted { "It keeps services that belong together in one place." } }
                        li { a href="/applications" { "Deploy an application" } ", " a href="/databases" { "a database" } " or " a href="/templates" { "a template" } p.muted { "From Git, a Docker image or a zip file." } }
                    }
                }
            }
            h2 { "Recent activity" }
            (recent)
        },
    ))
}
