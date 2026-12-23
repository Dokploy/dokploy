pub mod api;

use std::sync::Arc;
use std::time::Duration;

use axum::Form;
use axum::body::{Body, Bytes};
use axum::extract::{Multipart, Path, Query, State};
use axum::http::header;
use axum::response::{IntoResponse, Redirect, Response};
use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use futures_util::{Stream, StreamExt, TryStreamExt};
use maud::{Html, html};
use serde::Deserialize;
use sha2::{Digest, Sha256};
use tokio::io::AsyncReadExt;

use crate::access::Actor;
use crate::apps::check;
use crate::error::{AppError, AppResult, bad};
use crate::exec::{Event, Feed, Input, QUICK, Target, as_root};
use crate::servers::{self, ServerView};
use crate::storage::human_size;
use crate::util::{is_docker_name, quote, random};
use crate::{App, ui};

const EDIT_LIMIT: u64 = 512 * 1024;
/// Every byte of a file can take three in a submitted form.
pub const FORM_LIMIT: usize = 3 * EDIT_LIMIT as usize + 64 * 1024;

#[derive(Deserialize)]
pub struct At {
    #[serde(default)]
    container: String,
    #[serde(default)]
    path: String,
}

/// A file or folder on a server or inside one of its containers.
struct Place {
    view: ServerView,
    target: Arc<Target>,
    container: String,
    path: String,
}

/// Makes a path absolute and removes `.`, `..` and extra slashes.
fn normal(path: &str) -> AppResult<String> {
    if path.contains('\0') || path.len() > 4096 {
        return bad("That path is not valid.");
    }
    let mut parts = Vec::new();
    for part in path.split('/') {
        match part {
            "" | "." => {}
            ".." => {
                parts.pop();
            }
            part => parts.push(part),
        }
    }
    Ok(format!("/{}", parts.join("/")))
}

fn parent(path: &str) -> &str {
    match path.rsplit_once('/') {
        Some(("", _)) | None => "/",
        Some((parent, _)) => parent,
    }
}

fn base_name(path: &str) -> &str {
    path.rsplit('/').next().unwrap_or("")
}

fn join(folder: &str, name: &str) -> String {
    format!("{}/{name}", folder.trim_end_matches('/'))
}

fn check_name(name: &str) -> AppResult<&str> {
    if name.is_empty()
        || name == "."
        || name == ".."
        || name.contains(['/', '\0'])
        || name.len() > 255
    {
        return bad("Enter a name without slashes.");
    }
    Ok(name)
}

fn encode(s: &str) -> String {
    s.bytes()
        .map(|b| match b {
            b'a'..=b'z' | b'A'..=b'Z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' | b'/' => {
                (b as char).to_string()
            }
            b => format!("%{b:02X}"),
        })
        .collect()
}

impl Place {
    async fn open(app: &App, actor: &Actor, id: &str, at: &At) -> AppResult<Self> {
        if !at.container.is_empty() && !is_docker_name(&at.container) {
            return bad("That is not a valid container.");
        }
        let (view, target) = servers::open(app, actor, id).await?;
        Ok(Self {
            view,
            target: Arc::new(target),
            container: at.container.clone(),
            path: normal(&at.path)?,
        })
    }

    /// The command that runs `script` as root where the files are.
    fn command(&self, script: &str) -> String {
        if self.container.is_empty() {
            return as_root(script);
        }
        as_root(&format!(
            "exec docker exec -i -u 0 {} sh -c {}",
            quote(&self.container),
            quote(script)
        ))
    }

    async fn run(&self, script: &str, stdin: Input<'_>) -> AppResult<String> {
        let out = self
            .target
            .run(&self.command(script), stdin, None, QUICK)
            .await?;
        if !self.container.is_empty() && matches!(out.code, 126 | 127) {
            return Err(AppError::Remote(
                "This container's image has no shell, so its files cannot be shown.".into(),
            ));
        }
        if out.code != 0 && !out.stderr.trim().is_empty() {
            return Err(AppError::Remote(out.stderr.trim().into()));
        }
        out.ok()
    }

    fn url(&self, action: &str, path: &str) -> String {
        let container = match self.container.as_str() {
            "" => String::new(),
            c => format!("&container={c}"),
        };
        format!(
            "/servers/{}/files{action}?path={}{container}",
            self.view.id,
            encode(path)
        )
    }
}

struct Entry {
    kind: u32,
    size: u64,
    mode: String,
    owner: String,
    modified: i64,
    name: String,
}

const FOLDER: u32 = 0o040000;
const LINK: u32 = 0o120000;

/// The format is the same for GNU and BusyBox `stat`. The name comes last because it can hold
/// any character.
const STAT: &str = "stat -c '\x1e%f|%s|%a|%U:%G|%Y|%n'";

fn entries(text: &str) -> Vec<Entry> {
    text.split('\x1e')
        .skip(1)
        .filter_map(|record| {
            let mut parts = record.strip_suffix('\n').unwrap_or(record).splitn(6, '|');
            Some(Entry {
                kind: u32::from_str_radix(parts.next()?, 16).ok()? & 0o170000,
                size: parts.next()?.parse().ok()?,
                mode: parts.next()?.into(),
                owner: parts.next()?.into(),
                modified: parts.next()?.parse().ok()?,
                name: parts.next()?.trim_start_matches("./").into(),
            })
        })
        .collect()
}

enum Shown {
    Folder(Vec<Entry>),
    /// The content, unless the file is too large or not text.
    File(Option<Vec<u8>>),
    Other,
}

async fn inspect(place: &Place) -> AppResult<(Entry, Shown)> {
    let script = format!(
        "p={}
[ -e \"$p\" ] || [ -L \"$p\" ] || {{ echo 'There is nothing at this path.' >&2; exit 1; }}
{STAT} -L -- \"$p\" 2>/dev/null || {STAT} -- \"$p\"
printf '\\035'
if [ -d \"$p\" ]; then printf 'd'; cd \"$p\" && find . -mindepth 1 -maxdepth 1 -exec {STAT} {{}} + 2>/dev/null || :
elif [ -f \"$p\" ]; then printf 'f'; [ \"$(wc -c <\"$p\")\" -gt {EDIT_LIMIT} ] || base64 <\"$p\"
else printf 'o'; fi",
        quote(&place.path)
    );
    let text = place.run(&script, Input::None).await?;
    // Only a path that itself contains this character could confuse the split.
    let (head, body) = text.rsplit_once('\x1d').unwrap_or((&text, "o"));
    let Some(entry) = entries(head).pop() else {
        return Err(AppError::Remote(
            "The server gave an unexpected answer.".into(),
        ));
    };
    let shown = match body.split_at_checked(1) {
        Some(("d", list)) => {
            let mut list = entries(list);
            list.sort_by_cached_key(|e| (e.kind != FOLDER, e.name.to_lowercase()));
            Shown::Folder(list)
        }
        Some(("f", _)) if entry.size > EDIT_LIMIT => Shown::File(None),
        Some(("f", data)) => {
            let data: String = data.split_whitespace().collect();
            Shown::File(STANDARD.decode(data).ok())
        }
        _ => Shown::Other,
    };
    Ok((entry, shown))
}

fn time(seconds: i64) -> String {
    chrono::DateTime::from_timestamp(seconds, 0)
        .map(|t| t.format("%Y-%m-%d %H:%M").to_string())
        .unwrap_or_default()
}

fn hidden(place: &Place, action: &str) -> Html {
    html! {
        input type="hidden" name="container" value=(place.container);
        input type="hidden" name="path" value=(place.path);
        input type="hidden" name="action" value=(action);
    }
}

fn crumbs(place: &Place) -> Html {
    let mut path = String::new();
    let parts: Vec<(String, String)> = place
        .path
        .split('/')
        .filter(|p| !p.is_empty())
        .map(|part| {
            path = format!("{path}/{part}");
            (part.to_string(), place.url("", &path))
        })
        .collect();
    html! {
        p {
            @if !place.container.is_empty() { "Inside the container " (place.container) ": " }
            a href=(place.url("", "/")) { "/" }
            @for (n, (name, url)) in parts.iter().enumerate() {
                @if n > 0 { "/" }
                a href=(url) { (name) }
            }
        }
    }
}

/// Whole system folders such as /etc, where one wrong click would break the server.
fn is_protected(path: &str) -> bool {
    parent(path) == "/"
}

fn manage(place: &Place, entry: &Entry, act: &str, folder: bool) -> Html {
    let everything = html! { @if folder { (check("deep", false, "Also everything inside")) } };
    html! {
        h2 { @if folder { "This folder" } @else { "This file" } }
        p { "Owner " (entry.owner) ", permissions " (entry.mode) ", changed " (time(entry.modified)) " UTC" }
        p { a href=(place.url("/download", &place.path)) { @if folder { "Download as .tar.gz" } @else { "Download" } } }
        details {
            summary { "Rename or move" }
            form method="post" action=(act) {
                (hidden(place, "move"))
                label { "New path" input name="value" required value=(place.path) autocapitalize="off"; }
                button { "Move" }
            }
        }
        details {
            summary { "Permissions and owner" }
            form method="post" action=(act) {
                (hidden(place, "chmod"))
                label { "Permissions" input name="value" required pattern="[0-7]{3,4}" value=(entry.mode); }
                (everything)
                button { "Change permissions" }
            }
            form method="post" action=(act) {
                (hidden(place, "chown"))
                label { "Owner and group" input name="value" required value=(entry.owner) autocapitalize="off"; }
                (everything)
                button { "Change owner" }
            }
        }
        @if !is_protected(&place.path) {
            form method="post" action=(act) data-confirm=(format!("Delete {}{}? This cannot be undone.", place.path, if folder { " and everything in it" } else { "" })) {
                (hidden(place, "delete"))
                button.danger { "Delete" }
            }
        }
    }
}

pub async fn show(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Query(at): Query<At>,
) -> AppResult<Html> {
    let place = Place::open(&app, &actor, &id, &at).await?;
    let (entry, shown) = inspect(&place).await?;
    let act = format!("/servers/{id}/files/act");
    let body = match shown {
        Shown::Folder(list) => html! {
            @if list.is_empty() { p.muted { "This folder is empty." } } @else {
                (ui::table(&["Name", "Size", "Owner", "Permissions", "Changed (UTC)"], html! {
                    @for e in &list {
                        tr {
                            td { a href=(place.url("", &join(&place.path, &e.name))) { (e.name) @if e.kind == FOLDER { "/" } } @if e.kind == LINK { " (link)" } }
                            td { @if e.kind != FOLDER { (human_size(e.size)) } }
                            td { (e.owner) }
                            td { (e.mode) }
                            td { (time(e.modified)) }
                        }
                    }
                }))
            }
            h2 { "Upload" }
            form method="post" enctype="multipart/form-data" action=(place.url("/upload", &place.path)) {
                (check("replace", false, "Replace a file with the same name"))
                label { "File" input type="file" name="file" required; }
                button { "Upload" }
            }
            h2 { "New" }
            @for (action, label) in [("mkdir", "New folder"), ("touch", "New file")] {
                form method="post" action=(act) {
                    (hidden(&place, action))
                    label { (label) input name="value" required maxlength="255" autocapitalize="off"; }
                    button { "Create" }
                }
            }
            @if place.path != "/" { (manage(&place, &entry, &act, true)) }
        },
        Shown::File(content) => {
            let text = content.as_ref().and_then(|c| std::str::from_utf8(c).ok());
            html! {
                p { (human_size(entry.size)) }
                @if let (Some(content), Some(text)) = (&content, text.filter(|t| !t.contains('\0'))) {
                    form method="post" action=(place.url("", &place.path)) {
                        input type="hidden" name="seen" value=(hex::encode(Sha256::digest(content)));
                        input type="hidden" name="crlf" value=(if text.contains("\r\n") { "yes" } else { "" });
                        // A browser drops the first line break of a text area.
                        label { "Content" textarea.file name="content" spellcheck="false" autocapitalize="off" { "\n" (text) } }
                        button { "Save" }
                    }
                } @else {
                    p.muted { "This file is too large or is not text, so it can only be downloaded." }
                }
                (manage(&place, &entry, &act, false))
            }
        }
        Shown::Other => {
            html! { p { "This is not a file or folder that can be opened." } (manage(&place, &entry, &act, false)) }
        }
    };
    let tab = if place.container.is_empty() {
        "Files"
    } else {
        "Docker"
    };
    Ok(ui::server_page(
        &actor,
        &place.view,
        tab,
        html! { (crumbs(&place)) (body) },
    ))
}

#[derive(Deserialize)]
pub struct SaveInput {
    seen: String,
    crlf: String,
    content: String,
}

/// Puts the finished file `$t` at `$p`. A file that is mounted into a container by itself cannot
/// be replaced, only overwritten.
const REPLACE: &str = "mv -f \"$t\" \"$p\" 2>/dev/null || cat \"$t\" >\"$p\"";

pub async fn save(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Query(at): Query<At>,
    Form(input): Form<SaveInput>,
) -> AppResult<Redirect> {
    let place = Place::open(&app, &actor, &id, &at).await?;
    if input.seen.len() != 64 || !input.seen.chars().all(|c| c.is_ascii_hexdigit()) {
        return bad("Open the file again before saving it.");
    }
    let mut content = input.content.replace("\r\n", "\n");
    if input.crlf == "yes" {
        content = content.replace('\n', "\r\n");
    }
    let script = format!(
        "set -e
p=$(readlink -f {})
[ -f \"$p\" ] || {{ echo 'The file no longer exists.' >&2; exit 1; }}
[ \"$(sha256sum <\"$p\" | cut -c1-64)\" = {} ] || {{ echo 'Someone changed this file after you opened it. Open it again and repeat your change.' >&2; exit 1; }}
t=$(mktemp \"$p.XXXXXX\"); trap 'rm -f \"$t\"' EXIT
cp -p \"$p\" \"$t\"
cat >\"$t\"
[ \"$(wc -c <\"$t\")\" -eq {} ] || {{ echo 'The content did not arrive completely. Nothing was changed.' >&2; exit 1; }}
{REPLACE}",
        quote(&place.path),
        input.seen,
        content.len()
    );
    place.run(&script, Input::Data(content.as_bytes())).await?;
    Ok(Redirect::to(&place.url("", &place.path)))
}

#[derive(Deserialize)]
pub struct ActInput {
    container: String,
    path: String,
    action: String,
    #[serde(default)]
    value: String,
    deep: Option<String>,
}

const TAKEN: &str = "{ echo 'Something with this name already exists.' >&2; exit 1; }";

pub async fn act(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(input): Form<ActInput>,
) -> AppResult<Redirect> {
    let at = At {
        container: input.container,
        path: input.path,
    };
    let place = Place::open(&app, &actor, &id, &at).await?;
    let here = quote(&place.path);
    let deep = if input.deep.is_some() { "-R " } else { "" };
    let (script, next) = match input.action.as_str() {
        "mkdir" | "touch" => {
            let path = join(&place.path, check_name(&input.value)?);
            let make = if input.action == "mkdir" {
                "mkdir"
            } else {
                ": >"
            };
            let script = format!(
                "p={}; [ ! -e \"$p\" ] && [ ! -L \"$p\" ] || {TAKEN}
{make} \"$p\" && chown \"$(stat -c %u:%g {here})\" \"$p\"",
                quote(&path)
            );
            (script, path)
        }
        "move" => {
            if is_protected(&place.path) {
                return bad("Folders at the top level cannot be moved here.");
            }
            let path = normal(&input.value)?;
            let script = format!(
                "p={}; [ ! -e \"$p\" ] && [ ! -L \"$p\" ] || {TAKEN}
mv {here} \"$p\"",
                quote(&path)
            );
            (script, path)
        }
        "chmod" => {
            let mode = input.value.trim();
            if !matches!(mode.len(), 3 | 4) || !mode.chars().all(|c| ('0'..='7').contains(&c)) {
                return bad("Enter permissions as three or four digits, such as 644.");
            }
            if input.deep.is_some() && is_protected(&place.path) {
                return bad("Permissions of a whole top-level folder cannot be changed here.");
            }
            (format!("chmod {deep}{mode} {here}"), place.path.clone())
        }
        "chown" => {
            let owner = input.value.trim();
            let ok = |s: &str| {
                !s.is_empty()
                    && !s.starts_with('-')
                    && s.chars()
                        .all(|c| c.is_ascii_alphanumeric() || "_.-".contains(c))
            };
            let (user, group) = owner.split_once(':').unwrap_or((owner, "0"));
            if !ok(user) || !ok(group) {
                return bad("Enter an owner such as root:root or 1000:1000.");
            }
            if input.deep.is_some() && is_protected(&place.path) {
                return bad("The owner of a whole top-level folder cannot be changed here.");
            }
            (format!("chown {deep}{owner} {here}"), place.path.clone())
        }
        "delete" => {
            if is_protected(&place.path) {
                return bad("Folders at the top level cannot be deleted here.");
            }
            (format!("rm -rf {here}"), parent(&place.path).to_string())
        }
        _ => return bad("Unknown action."),
    };
    place.run(&script, Input::None).await?;
    Ok(Redirect::to(&place.url("", &next)))
}

pub async fn download(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Query(at): Query<At>,
) -> AppResult<Response> {
    let place = Place::open(&app, &actor, &id, &at).await?;
    let q = quote(&place.path);
    let kind = place
        .run(
            &format!("if [ -d {q} ]; then echo d; elif [ -f {q} ]; then wc -c <{q}; else echo 'There is no file at this path.' >&2; exit 1; fi"),
            Input::None,
        )
        .await?;
    let size: Option<u64> = kind.trim().parse().ok();
    let (script, name) = match size {
        // A log may grow during the download, and the length has already been announced.
        Some(size) => (
            format!("head -c {size} <{q}"),
            base_name(&place.path).to_string(),
        ),
        None if place.path == "/" => return bad("Choose a folder to download."),
        None => (
            format!(
                "tar -C {} -czf - {}",
                quote(parent(&place.path)),
                quote(&format!("./{}", base_name(&place.path)))
            ),
            format!("{}.tar.gz", base_name(&place.path)),
        ),
    };
    let session = place.target.start(&place.command(&script), None).await?;
    let ended_early = || std::io::Error::other("the command failed");
    let stream = futures_util::stream::unfold(Some(session), move |session| async move {
        let mut session = session?;
        loop {
            match session.output.recv().await {
                Some(Event::Data(data)) => return Some((Ok::<Bytes, _>(data), Some(session))),
                Some(Event::Error(_)) => {}
                Some(Event::Exit(0)) => return None,
                // tar uses 1 for files that changed while it read them.
                Some(Event::Exit(1)) if size.is_none() => return None,
                _ => return Some((Err(ended_early()), None)),
            }
        }
    });
    let mut response = Response::builder()
        .header(header::CONTENT_TYPE, "application/octet-stream")
        .header(
            header::CONTENT_DISPOSITION,
            format!("attachment; filename*=UTF-8''{}", encode(&name)),
        );
    if let Some(size) = size {
        response = response.header(header::CONTENT_LENGTH, size);
    }
    let body = Body::from_stream(stream);
    Ok(response
        .body(body)
        .map_err(anyhow::Error::from)?
        .into_response())
}

/// Removes an unfinished upload, also when the browser goes away in the middle.
struct Unfinished {
    target: Arc<Target>,
    command: Option<String>,
}

impl Drop for Unfinished {
    fn drop(&mut self) {
        if let Some(command) = self.command.take() {
            let target = self.target.clone();
            tokio::spawn(async move { target.user(&command).await });
        }
    }
}

pub async fn upload(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Query(at): Query<At>,
    mut form: Multipart,
) -> AppResult<Redirect> {
    let result = receive(&app, &actor, &id, &at, &mut form).await;
    if result.is_err() {
        // A browser that is still sending would show a broken connection instead of the message.
        let rest = async { while let Ok(Some(_)) = form.next_field().await {} };
        let _ = tokio::time::timeout(Duration::from_secs(60), rest).await;
    }
    result
}

async fn receive(
    app: &App,
    actor: &Actor,
    id: &str,
    at: &At,
    form: &mut Multipart,
) -> AppResult<Redirect> {
    let lost = |_| AppError::BadRequest("The upload was interrupted.".into());
    let place = Place::open(app, actor, id, at).await?;
    let mut replace = false;
    while let Some(field) = form.next_field().await.map_err(lost)? {
        match field.name() {
            Some("replace") => replace = true,
            Some("file") => {
                let name = field.file_name().unwrap_or("").to_string();
                store(&place, &name, replace, field.map_err(lost)).await?;
                return Ok(Redirect::to(&place.url("", &place.path)));
            }
            _ => {}
        }
    }
    bad("Choose a file to upload.")
}

/// Puts a file into a container, for the public API. Like `docker cp`, a path that is a folder
/// takes the file under its own name, and an existing file is replaced.
pub async fn put(
    app: &App,
    actor: &Actor,
    server: &str,
    container: &str,
    to: &str,
    name: &str,
    file: std::path::PathBuf,
) -> AppResult<()> {
    let at = At {
        container: container.into(),
        path: to.into(),
    };
    let mut place = Place::open(app, actor, server, &at).await?;
    let is_folder = format!("[ -d {} ] && echo yes || true", quote(&place.path));
    let mut name = name.to_string();
    if place.run(&is_folder, Input::None).await?.trim() != "yes" {
        if to.ends_with('/') {
            return bad("There is no such folder in the container.");
        }
        let (folder, last) = place.path.rsplit_once('/').unwrap_or(("", ""));
        name = last.to_string();
        place.path = normal(&format!("/{folder}"))?;
    }
    let file = tokio::fs::File::open(file).await?;
    let pieces = futures_util::stream::try_unfold(file, |mut file| async move {
        let mut piece = vec![0; 64 * 1024];
        let size = file.read(&mut piece).await?;
        piece.truncate(size);
        Ok::<_, AppError>((size > 0).then_some((Bytes::from(piece), file)))
    });
    store(&place, &name, true, pieces).await
}

async fn store(
    place: &Place,
    name: &str,
    replace: bool,
    pieces: impl Stream<Item = AppResult<Bytes>>,
) -> AppResult<()> {
    let mut pieces = std::pin::pin!(pieces);
    let path = join(&place.path, check_name(name)?);
    let guard = if replace {
        ""
    } else {
        "[ ! -e \"$p\" ] && [ ! -L \"$p\" ] || "
    };
    let taken = if replace { "" } else { TAKEN };
    let refuse = format!(
        "p={}; {guard}{taken}
[ ! -d \"$p\" ] || {TAKEN}",
        quote(&path)
    );
    place.run(&refuse, Input::None).await?;

    let temporary = quote(&join(
        &place.path,
        &format!(".opendeploy-upload-{}", random(12)),
    ));
    let mut unfinished = Unfinished {
        target: place.target.clone(),
        command: Some(place.command(&format!("rm -f {temporary}"))),
    };
    let write = place.command(&format!("umask 077; cat >{temporary}"));
    let mut session = place.target.start(&write, None).await?;
    let mut size = 0;
    while let Some(piece) = pieces.next().await {
        let piece = piece?;
        size += piece.len();
        if session.input.send(Feed::Data(piece)).await.is_err() {
            break;
        }
    }
    let _ = session.input.send(Feed::End).await;
    let mut errors = String::new();
    let code = loop {
        match session.output.recv().await {
            Some(Event::Exit(code)) => break code,
            Some(Event::Error(text)) if errors.len() < 4096 => {
                errors += &String::from_utf8_lossy(&text)
            }
            Some(_) => {}
            None => break 255,
        }
    };
    if code != 0 {
        return Err(AppError::Remote(format!(
            "The upload failed.\n{}",
            errors.trim()
        )));
    }
    let finish = format!(
        "set -e
{refuse}
t={temporary}
[ \"$(wc -c <\"$t\")\" -eq {size} ] || {{ echo 'The file did not arrive completely.' >&2; exit 1; }}
if [ -f \"$p\" ]; then
  p=$(readlink -f \"$p\")
  chown \"$(stat -c %u:%g \"$p\")\" \"$t\"; chmod \"$(stat -c %a \"$p\")\" \"$t\"
else
  chown \"$(stat -c %u:%g {})\" \"$t\"; chmod 644 \"$t\"
fi
{REPLACE}
rm -f \"$t\"",
        quote(&place.path)
    );
    place.run(&finish, Input::None).await?;
    unfinished.command = None;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn paths_become_absolute_and_plain() {
        assert_eq!(normal("").unwrap(), "/");
        assert_eq!(normal("a//b/./c/").unwrap(), "/a/b/c");
        assert_eq!(normal("/a/../../etc").unwrap(), "/etc");
        assert!(normal("/a\0b").is_err());
        assert_eq!(parent("/etc"), "/");
        assert_eq!(parent("/etc/x"), "/etc");
        assert!(is_protected("/") && is_protected("/etc") && !is_protected("/etc/x"));
    }

    #[test]
    fn listings_survive_odd_names() {
        let text = "\x1e41ed|4096|755|root:root|0|./a|b\n\x1e81a4|5|644|root:root|0|./new\nline\n";
        let list = entries(text);
        assert_eq!(list.len(), 2);
        assert_eq!((list[0].kind, list[0].name.as_str()), (FOLDER, "a|b"));
        assert_eq!(list[1].name, "new\nline");
    }
}
