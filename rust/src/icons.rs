//! Icons of applications and Compose services, and logos of organizations. They are stored as data
//! addresses, as the TypeScript build does.

use std::sync::LazyLock;

use axum::Form;
use axum::extract::{Multipart, Path, Query, State};
use axum::http::header;
use axum::response::{IntoResponse, Redirect, Response};
use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use maud::{Html, html};
use serde::Deserialize;
use serde_json::json;
use sqlx::{AssertSqlSafe, Row};

use crate::access::Actor;
use crate::error::{AppError, AppResult, bad};
use crate::{App, swarm, ui};

const MAX_FILE: usize = 1 << 20;
/// Above the largest file, so that a file that is too large gets a message.
pub const UPLOAD_LIMIT: usize = 4 << 20;
const MAX_STORED: usize = 2 << 20;

struct Picture {
    slug: &'static str,
    title: &'static str,
    color: &'static str,
    path: &'static str,
}

/// From Simple Icons, which are in the public domain (CC0).
static PICTURES: LazyLock<Vec<Picture>> = LazyLock::new(|| {
    include_str!("../assets/icons/simple-icons.tsv")
        .lines()
        .filter_map(|line| {
            let [slug, title, color, path] =
                line.split('\t').collect::<Vec<_>>().try_into().ok()?;
            Some(Picture {
                slug,
                title,
                color,
                path,
            })
        })
        .collect()
});

fn kind_of(data: &[u8]) -> Option<&'static str> {
    let text = std::str::from_utf8(data).unwrap_or("").trim_start();
    let text = text.trim_start_matches('\u{feff}');
    match data {
        [0x89, b'P', b'N', b'G', ..] => Some("image/png"),
        [0xff, 0xd8, 0xff, ..] => Some("image/jpeg"),
        [
            b'R',
            b'I',
            b'F',
            b'F',
            _,
            _,
            _,
            _,
            b'W',
            b'E',
            b'B',
            b'P',
            ..,
        ] => Some("image/webp"),
        _ if text.starts_with('<') && text.contains("<svg") => Some("image/svg+xml"),
        _ => None,
    }
}

pub fn encode(data: &[u8]) -> AppResult<String> {
    if data.len() > MAX_FILE {
        return bad("The picture is larger than 1 MB.");
    }
    match kind_of(data) {
        Some(kind) => Ok(format!("data:{kind};base64,{}", STANDARD.encode(data))),
        None => bad("Choose a PNG, JPEG, WebP or SVG picture."),
    }
}

/// The type is taken from the content, because the stored one can be anything.
fn decode(stored: &str) -> Option<(&'static str, Vec<u8>)> {
    let (head, data) = stored.strip_prefix("data:image/")?.split_once(',')?;
    let data = STANDARD
        .decode(head.ends_with(";base64").then_some(data)?)
        .ok()?;
    Some((kind_of(&data)?, data))
}

/// A value for the column from the public API: a data address, or nothing to remove the picture.
pub fn from_api(value: &str) -> AppResult<Option<String>> {
    match value {
        "" => Ok(None),
        v if v.len() <= MAX_STORED && decode(v).is_some() => Ok(Some(v.into())),
        _ => bad(
            "Send the picture as a data address with base64: PNG, JPEG, WebP or SVG, up to 2 MB.",
        ),
    }
}

pub fn image(base: &str) -> Html {
    html! { img.icon src=(format!("{base}/icon/image")) alt="" loading="lazy"; }
}

/// The picture of a kind of service: the mark of the database, or a plain symbol.
pub fn of_kind(kind: &str) -> Html {
    let slug = match kind {
        "postgres" => "postgresql",
        "mongo" => "mongodb",
        other => other,
    };
    match PICTURES.iter().find(|p| p.slug == slug) {
        Some(p) => {
            html! { svg.mark viewBox="0 0 24 24" aria-hidden="true" { path fill=(format!("#{}", p.color)) d=(p.path) {} } }
        }
        None => match kind {
            "application" => crate::ui::icon("globe"),
            "compose" => crate::ui::icon("circuit-board"),
            _ => crate::ui::icon("database"),
        },
    }
}

/// For the page of a service.
pub fn link(base: &str, stored: &str) -> Html {
    html! {
        @if !stored.is_empty() { (image(base)) " " }
        a href=(format!("{base}/icon")) { @if stored.is_empty() { "Add an icon" } @else { "Change icon" } }
    }
}

fn answer(stored: Option<String>) -> AppResult<Response> {
    let (kind, data) = stored
        .as_deref()
        .and_then(decode)
        .ok_or(AppError::NotFound)?;
    // An SVG file can hold scripts, which would run if somebody opened its address directly.
    let policy = "default-src 'none'; style-src 'unsafe-inline'; sandbox";
    Ok((
        [
            (header::CONTENT_TYPE, kind),
            (header::CONTENT_SECURITY_POLICY, policy),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
            (header::CACHE_CONTROL, "private, max-age=60"),
        ],
        data,
    )
        .into_response())
}

async fn file_of(mut form: Multipart) -> AppResult<Vec<u8>> {
    let lost = |_| AppError::BadRequest("The picture is too large or did not arrive.".into());
    while let Some(field) = form.next_field().await.map_err(lost)? {
        if field.name() == Some("file") {
            let data = field.bytes().await.map_err(lost)?;
            if !data.is_empty() {
                return Ok(data.to_vec());
            }
        }
    }
    bad("Choose a picture.")
}

#[derive(Deserialize)]
pub struct Search {
    #[serde(default)]
    q: String,
}

#[derive(Deserialize)]
pub struct Choice {
    /// Empty removes the icon.
    #[serde(default)]
    icon: String,
}

async fn page(
    app: App,
    actor: Actor,
    table: &'static str,
    area: &str,
    id: String,
    q: String,
) -> AppResult<Html> {
    let s = swarm::load(&app, &actor, table, &id).await?;
    let base = format!("/{area}/{id}");
    let wanted = q.trim().to_lowercase();
    let found = PICTURES
        .iter()
        .filter(|p| p.title.to_lowercase().contains(&wanted) || p.slug.contains(&wanted));
    let found: Vec<_> = found.collect();
    Ok(ui::page(
        &actor,
        &format!("Icon of {}", s.name()),
        html! {
            p { a href=(base) { "Back" } }
            @if !s.text("icon").is_empty() {
                p { (image(&base)) " " (ui::action(&format!("{base}/icon"), "Remove icon", None, &[("icon", "")])) }
            }
            h2 { "Choose one" }
            form.filter method="get" {
                label { "Search" input type="search" name="q" value=(q); }
                button { "Search" }
            }
            @if found.is_empty() { p.muted { "Nothing found." } }
            form.icons method="post" action=(format!("{base}/icon")) {
                @for p in &found {
                    button.quiet name="icon" value=(p.slug) {
                        svg viewBox="0 0 24 24" fill=(format!("#{}", p.color)) aria-hidden="true" { path d=(p.path) {} }
                        (p.title)
                    }
                }
            }
            h2 { "Or upload a picture" }
            form method="post" enctype="multipart/form-data" action=(format!("{base}/icon/upload")) {
                label { "PNG, JPEG, WebP or SVG, up to 1 MB" input type="file" name="file" accept=".png,.jpg,.jpeg,.webp,.svg" required; }
                button { "Upload" }
            }
        },
    ))
}

async fn choose(
    app: App,
    actor: Actor,
    table: &'static str,
    area: &str,
    id: String,
    slug: &str,
) -> AppResult<Redirect> {
    let s = swarm::load(&app, &actor, table, &id).await?;
    let icon = match PICTURES.iter().find(|p| p.slug == slug) {
        Some(p) => Some(encode(
            format!(
                r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="#{}"><path d="{}"/></svg>"##,
                p.color, p.path
            )
            .as_bytes(),
        )?),
        None if slug.is_empty() => None,
        None => return bad("There is no such icon."),
    };
    swarm::update(&app, table, &s.id, &json!({ "icon": icon })).await?;
    Ok(Redirect::to(&format!("/{area}/{id}")))
}

async fn upload(
    app: App,
    actor: Actor,
    table: &'static str,
    area: &str,
    id: String,
    form: Multipart,
) -> AppResult<Redirect> {
    let s = swarm::load(&app, &actor, table, &id).await?;
    let icon = encode(&file_of(form).await?)?;
    swarm::update(&app, table, &s.id, &json!({ "icon": icon })).await?;
    Ok(Redirect::to(&format!("/{area}/{id}")))
}

async fn show(app: App, actor: Actor, table: &'static str, id: String) -> AppResult<Response> {
    let icon = sqlx::query_scalar(AssertSqlSafe(format!(
        r#"select t.icon from "{table}" t join environment e using ("environmentId") join project p using ("projectId")
           where t."{table}Id" = $1 and p."organizationId" = $2 and ($3::text[] is null or t."{table}Id" = any($3))"#
    )))
    .bind(&id)
    .bind(&actor.org_id)
    .bind(actor.services())
    .fetch_one(&app.pool)
    .await?;
    answer(icon)
}

macro_rules! handlers {
    ($module:ident, $table:literal, $area:literal) => {
        pub mod $module {
            use super::*;

            pub async fn page(
                State(app): State<App>,
                actor: Actor,
                Path(id): Path<String>,
                Query(search): Query<Search>,
            ) -> AppResult<Html> {
                super::page(app, actor, $table, $area, id, search.q).await
            }

            pub async fn choose(
                State(app): State<App>,
                actor: Actor,
                Path(id): Path<String>,
                Form(choice): Form<Choice>,
            ) -> AppResult<Redirect> {
                super::choose(app, actor, $table, $area, id, &choice.icon).await
            }

            pub async fn upload(
                State(app): State<App>,
                actor: Actor,
                Path(id): Path<String>,
                form: Multipart,
            ) -> AppResult<Redirect> {
                super::upload(app, actor, $table, $area, id, form).await
            }

            pub async fn show(
                State(app): State<App>,
                actor: Actor,
                Path(id): Path<String>,
            ) -> AppResult<Response> {
                super::show(app, actor, $table, id).await
            }
        }
    };
}

handlers!(application, "application", "applications");
handlers!(compose, "compose", "compose");

pub async fn logo(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
) -> AppResult<Response> {
    let logo = sqlx::query(
        "select o.logo from organization o join member m on m.organization_id = o.id
         where o.id = $1 and m.user_id = $2",
    )
    .bind(&id)
    .bind(&actor.id)
    .fetch_one(&app.pool)
    .await?;
    answer(logo.get(0))
}

pub async fn set_logo(
    app: &App,
    actor: &Actor,
    id: &str,
    logo: Option<String>,
) -> AppResult<Redirect> {
    let changed = sqlx::query("update organization set logo = $1 where id = $2 and owner_id = $3")
        .bind(logo)
        .bind(id)
        .bind(&actor.id)
        .execute(&app.pool)
        .await?;
    match changed.rows_affected() {
        0 => Err(AppError::NotFound),
        _ => Ok(Redirect::to("/organizations")),
    }
}

pub async fn upload_logo(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    form: Multipart,
) -> AppResult<Redirect> {
    let logo = encode(&file_of(form).await?)?;
    set_logo(&app, &actor, &id, Some(logo)).await
}

pub async fn remove_logo(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
) -> AppResult<Redirect> {
    set_logo(&app, &actor, &id, None).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn all_pictures_are_read() {
        let lines = include_str!("../assets/icons/simple-icons.tsv").lines();
        assert_eq!(PICTURES.len(), lines.count());
        for p in PICTURES.iter() {
            assert!(p.color.len() == 6 && p.path.to_lowercase().starts_with('m'));
            assert!(!p.path.contains(['"', '<']));
        }
    }

    #[test]
    fn only_pictures_are_stored() {
        let svg = "<?xml version=\"1.0\"?><svg xmlns=\"http://www.w3.org/2000/svg\"/>";
        let stored = encode(svg.as_bytes()).unwrap();
        assert!(stored.starts_with("data:image/svg+xml;base64,"));
        assert_eq!(
            decode(&stored).unwrap(),
            ("image/svg+xml", svg.as_bytes().to_vec())
        );
        assert!(encode(b"<html><script>").is_err());
        assert!(encode(&vec![0; MAX_FILE + 1]).is_err());
        assert_eq!(from_api("").unwrap(), None);
        for wrong in [
            "https://example.com/a.png",
            "data:text/html;base64,PGh0bWw+",
            "data:image/png;base64,PGh0bWw+",
            "data:image/svg+xml,<svg/>",
        ] {
            assert!(from_api(wrong).is_err(), "{wrong}");
        }
    }
}
