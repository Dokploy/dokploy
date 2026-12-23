//! Volumes, folders and files of applications and databases, and files of Compose services.

use axum::Form;
use axum::extract::{Path, State};
use axum::response::Redirect;
use maud::{Html, html};
use serde::Deserialize;
use serde_json::Value;
use sqlx::AssertSqlSafe;

use crate::access::Actor;
use crate::apps::code;
use crate::databases::Kind;
use crate::error::{AppError, AppResult, bad};
use crate::swarm::{self, Service};
use crate::util::{is_docker_name, random};
use crate::{App, compose, ui};

/// The table of a service and the address of its page.
fn place(area: &str, id: &str) -> AppResult<(&'static str, String)> {
    match area {
        "application" => Ok(("application", format!("/applications/{id}"))),
        "compose" => Ok(("compose", format!("/compose/{id}"))),
        kind => {
            let kind = Kind::parse(kind)?;
            Ok((kind.slug(), format!("/databases/{}/{id}", kind.slug())))
        }
    }
}

fn source(m: &Value) -> &str {
    ["volumeName", "hostPath", "filePath"]
        .iter()
        .find_map(|k| m[k].as_str())
        .unwrap_or("")
}

/// The volume with the data of a database, without which it would start empty.
pub fn is_data(table: &str, s: &Service, m: &Value) -> bool {
    let Ok(kind) = Kind::parse(table) else {
        return false;
    };
    let own = s.app_name().map(|name| format!("{name}-data"));
    m["volumeName"]
        .as_str()
        .is_some_and(|v| own.is_ok_and(|own| own == v))
        || m["mountPath"] == kind.mount_path(s.text("dockerImage"))
}

/// The storage of an application or a database.
pub fn section(table: &'static str, s: &Service, base: &str) -> Html {
    html! {
        h2 { "Storage" }
        @if !s.mounts.is_empty() {
            (ui::table(&["Type", "Source", "Path in the container", ""], html! {
                @for m in &s.mounts {
                    @let id = m["mountId"].as_str().unwrap_or("");
                    tr {
                        td { (m["type"].as_str().unwrap_or("")) }
                        td { (source(m)) }
                        td { (m["mountPath"].as_str().unwrap_or("")) }
                        td {
                            @if is_data(table, s, m) { "Holds the data" } @else {
                                a href=(format!("{base}/mounts/{id}")) { "Change" } " "
                                (ui::action(&format!("{base}/mounts/delete"), "Detach", Some("Detach this storage? The data itself is kept."), &[("id", id)]))
                            }
                        }
                    }
                }
            }))
        }
        details { summary { "Add storage" }
            form method="post" action=(format!("{base}/mounts")) { (fields(table, None)) button { "Add storage" } }
        }
        p.muted { "Changes to settings take effect with the next deployment." }
    }
}

const KINDS: [(&str, &str); 3] = [
    ("volume", "Docker volume"),
    ("bind", "Folder on the server"),
    ("file", "File with the content below"),
];

pub fn fields(table: &str, m: Option<&Value>) -> Html {
    let text = |key: &str| m.and_then(|m| m[key].as_str()).unwrap_or("");
    html! {
        @if table == "compose" {
            input type="hidden" name="kind" value="file";
            input type="hidden" name="target" value="";
            label { "File name" input name="source" required value=(text("filePath")) placeholder="config/app.conf" autocapitalize="off"; }
        } @else {
            label { "Type" select name="kind" {
                @for (kind, label) in KINDS { option value=(kind) selected[text("type") == kind] { (label) } }
            } }
            label { "Volume name, server folder or file name" input name="source" required value=(m.map_or("", source)) autocapitalize="off"; }
            label { "Path in the container" input name="target" required value=(text("mountPath")) placeholder="/data" autocapitalize="off"; }
        }
        (code("content", text("content"), "File content"))
    }
}

#[derive(Deserialize)]
pub struct MountInput {
    kind: String,
    source: String,
    target: String,
    content: String,
}

/// Adds storage, or changes the one in `old`.
async fn save(
    app: &App,
    table: &'static str,
    s: &Service,
    old: Option<&str>,
    i: &MountInput,
) -> AppResult<()> {
    let (source, target) = (i.source.trim(), i.target.trim());
    let plain = |p: &str| !p.contains(char::is_control) && !p.split('/').any(|x| x == "..");
    let compose = table == "compose";
    if compose && (i.kind != "file" || !compose::is_file_name(source)) {
        return bad("Enter a relative file name such as config/app.conf.");
    }
    if !compose && (!target.starts_with('/') || !plain(target)) {
        return bad("The path in the container must start with a slash.");
    }
    let column = match i.kind.as_str() {
        "volume" if is_docker_name(source) => "volumeName",
        "bind" if source.starts_with('/') && plain(source) => "hostPath",
        "file" if !source.starts_with('/') && !source.is_empty() && plain(source) => "filePath",
        _ => {
            return bad(
                "Enter a valid volume name, an absolute server folder, or a relative file name.",
            );
        }
    };
    let others = || s.mounts.iter().filter(|m| m["mountId"].as_str() != old);
    if !compose && others().any(|m| m["mountPath"] == target) {
        return bad("Other storage already uses this path in the container.");
    }
    if column == "filePath" && others().any(|m| m["filePath"] == source) {
        return bad("A file with this name already exists.");
    }
    let content = (i.kind == "file").then(|| i.content.replace('\r', ""));
    let query = match old {
        None => format!(
            r#"insert into mount ("mountId", type, "{column}", "mountPath", content, "serviceType", "{table}Id")
               values ($1, $2::"mountType", $3, $4, $5, '{table}', $6)"#
        ),
        Some(_) => {
            let column = |c: &str| if c == column { "$3" } else { "null" };
            format!(
                r#"update mount set type = $2::"mountType", "volumeName" = {}, "hostPath" = {}, "filePath" = {},
                     "mountPath" = $4, content = $5 where "mountId" = $1 and "{table}Id" = $6"#,
                column("volumeName"),
                column("hostPath"),
                column("filePath")
            )
        }
    };
    let done = sqlx::query(AssertSqlSafe(query))
        .bind(old.map_or_else(|| random(21), str::to_string))
        .bind(&i.kind)
        .bind(source)
        .bind(target)
        .bind(content)
        .bind(&s.id)
        .execute(&app.pool)
        .await?;
    if done.rows_affected() == 0 {
        return Err(AppError::NotFound);
    }
    Ok(())
}

fn find<'a>(table: &str, s: &'a Service, id: &str) -> AppResult<&'a Value> {
    let found = s.mounts.iter().find(|m| m["mountId"] == id);
    let m = found.ok_or(AppError::NotFound)?;
    if is_data(table, s, m) {
        return bad("This storage holds the data of the database and must stay as it is.");
    }
    Ok(m)
}

async fn show(app: App, actor: Actor, area: &str, id: String, mount: String) -> AppResult<Html> {
    let (table, base) = place(area, &id)?;
    let s = swarm::load(&app, &actor, table, &id).await?;
    let m = find(table, &s, &mount)?;
    Ok(ui::page(
        &actor,
        s.name(),
        html! {
            p { a href=(base) { "Back" } }
            h2 { "Change storage" }
            form method="post" action=(format!("{base}/{}/{mount}", if table == "compose" { "files" } else { "mounts" })) { (fields(table, Some(m))) button { "Save" } }
            p.muted { "The change takes effect with the next deployment. Data is not moved to a new place." }
        },
    ))
}

pub async fn write(
    app: App,
    actor: Actor,
    area: &str,
    id: String,
    old: Option<String>,
    input: MountInput,
) -> AppResult<Redirect> {
    let (table, base) = place(area, &id)?;
    let s = swarm::load(&app, &actor, table, &id).await?;
    if let Some(old) = &old {
        find(table, &s, old)?;
    }
    save(&app, table, &s, old.as_deref(), &input).await?;
    Ok(Redirect::to(&base))
}

#[derive(Deserialize)]
pub struct IdInput {
    id: String,
}

pub async fn remove(
    app: App,
    actor: Actor,
    area: &str,
    id: String,
    mount: String,
) -> AppResult<Redirect> {
    let (table, base) = place(area, &id)?;
    let s = swarm::load(&app, &actor, table, &id).await?;
    find(table, &s, &mount)?;
    sqlx::query(r#"delete from mount where "mountId" = $1"#)
        .bind(&mount)
        .execute(&app.pool)
        .await?;
    Ok(Redirect::to(&base))
}

/// The handlers for services whose kind is not part of the address.
macro_rules! fixed {
    ($module:ident, $area:literal) => {
        pub mod $module {
            use super::*;

            pub async fn add(
                State(app): State<App>,
                actor: Actor,
                Path(id): Path<String>,
                Form(input): Form<MountInput>,
            ) -> AppResult<Redirect> {
                write(app, actor, $area, id, None, input).await
            }

            pub async fn show(
                State(app): State<App>,
                actor: Actor,
                Path((id, mount)): Path<(String, String)>,
            ) -> AppResult<Html> {
                super::show(app, actor, $area, id, mount).await
            }

            pub async fn change(
                State(app): State<App>,
                actor: Actor,
                Path((id, mount)): Path<(String, String)>,
                Form(input): Form<MountInput>,
            ) -> AppResult<Redirect> {
                write(app, actor, $area, id, Some(mount), input).await
            }

            pub async fn delete(
                State(app): State<App>,
                actor: Actor,
                Path(id): Path<String>,
                Form(input): Form<IdInput>,
            ) -> AppResult<Redirect> {
                remove(app, actor, $area, id, input.id).await
            }
        }
    };
}

fixed!(application, "application");
fixed!(composed, "compose");

pub mod database {
    use super::*;

    pub async fn add(
        State(app): State<App>,
        actor: Actor,
        Path((kind, id)): Path<(String, String)>,
        Form(input): Form<MountInput>,
    ) -> AppResult<Redirect> {
        write(app, actor, &kind, id, None, input).await
    }

    pub async fn show(
        State(app): State<App>,
        actor: Actor,
        Path((kind, id, mount)): Path<(String, String, String)>,
    ) -> AppResult<Html> {
        super::show(app, actor, &kind, id, mount).await
    }

    pub async fn change(
        State(app): State<App>,
        actor: Actor,
        Path((kind, id, mount)): Path<(String, String, String)>,
        Form(input): Form<MountInput>,
    ) -> AppResult<Redirect> {
        write(app, actor, &kind, id, Some(mount), input).await
    }

    pub async fn delete(
        State(app): State<App>,
        actor: Actor,
        Path((kind, id)): Path<(String, String)>,
        Form(input): Form<IdInput>,
    ) -> AppResult<Redirect> {
        remove(app, actor, &kind, id, input.id).await
    }
}
