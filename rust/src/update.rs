//! Updates of Dokploy itself from the releases of its repository.

use std::cmp::Reverse;

use anyhow::Context;
use axum::Form;
use axum::extract::State;
use axum::response::Redirect;
use maud::{Html, html};
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use tokio::io::AsyncWriteExt;

use crate::access::Actor;
use crate::error::{AppError, AppResult, bad};
use crate::jobs;
use crate::self_backup::{Database, owner_only, start_again};
use crate::swarm;
use crate::uploads::Temporary;
use crate::util::{quote, random};
use crate::{App, servers, ui};

/// The release workflow sets both.
pub const VERSION: &str = match option_env!("DOKPLOY_VERSION") {
    Some(version) => version,
    None => env!("CARGO_PKG_VERSION"),
};
const REPOSITORY: Option<&str> = option_env!("DOKPLOY_REPOSITORY");

const TAG: &str = "rust-v";
const SUMS: &str = "SHA256SUMS";
const MAX_SIZE: usize = 512 << 20;
/// Not in /etc/dokploy, where every backup would carry it.
const BEFORE: &str = "/var/lib/dokploy-rs/before-update";

#[derive(Deserialize)]
struct Asset {
    name: String,
    #[serde(rename = "browser_download_url")]
    url: String,
}

#[derive(Deserialize)]
struct Release {
    tag_name: String,
    #[serde(default)]
    draft: bool,
    #[serde(default)]
    prerelease: bool,
    #[serde(default)]
    body: Option<String>,
    #[serde(default)]
    published_at: Option<String>,
    #[serde(default)]
    assets: Vec<Asset>,
}

type Number = (u32, u32, u32);

fn number(version: &str) -> Option<Number> {
    let mut parts = version.split('.').map(|p| p.parse().ok());
    let number = (parts.next()??, parts.next()??, parts.next()??);
    parts.next().is_none().then_some(number)
}

impl Release {
    fn version(&self) -> &str {
        self.tag_name.strip_prefix(TAG).unwrap_or("")
    }

    fn asset(&self, name: &str) -> Option<&str> {
        let asset = self.assets.iter().find(|a| a.name == name);
        asset.map(|a| a.url.as_str())
    }
}

fn file_name() -> String {
    format!("dokploy-rs-{}-linux", std::env::consts::ARCH)
}

/// The releases that are newer than `current` and have a program for this machine, newest first.
fn newer(releases: Vec<Release>, current: &str) -> Vec<Release> {
    let Some(current) = number(current) else {
        return Vec::new();
    };
    let mut found: Vec<_> = releases
        .into_iter()
        .filter(|r| !r.draft && !r.prerelease)
        .filter(|r| r.asset(&file_name()).is_some() && r.asset(SUMS).is_some())
        .filter_map(|r| Some((number(r.version())?, r)))
        .filter(|(number, _)| *number > current)
        .collect();
    found.sort_by_key(|(number, _)| Reverse(*number));
    found.into_iter().map(|(_, r)| r).collect()
}

/// The sum that belongs to a file, from lines as `sha256sum` writes them.
fn sum_of<'a>(sums: &'a str, file: &str) -> Option<&'a str> {
    sums.lines().find_map(|line| {
        let (sum, name) = line.split_once(char::is_whitespace)?;
        (name.trim_start().trim_start_matches('*') == file).then_some(sum)
    })
}

fn address() -> AppResult<String> {
    let set = |name: &str| std::env::var(name).ok().filter(|v| !v.is_empty());
    if let Some(url) = set("UPDATE_URL") {
        return Ok(url);
    }
    match set("DOKPLOY_REPOSITORY").or(REPOSITORY.map(String::from)) {
        Some(repository) => Ok(format!(
            "https://api.github.com/repos/{repository}/releases?per_page=50"
        )),
        None => bad(
            "This program was built from source, so it does not know where its releases are. Set DOKPLOY_REPOSITORY, such as owner/dokploy, to look for updates.",
        ),
    }
}

async fn fetch(url: &str) -> AppResult<Vec<u8>> {
    let load = async {
        let client = reqwest::Client::builder()
            .user_agent("dokploy-rs")
            .connect_timeout(std::time::Duration::from_secs(10))
            .read_timeout(std::time::Duration::from_secs(60))
            .build()?;
        let mut response = client.get(url).send().await?.error_for_status()?;
        let mut data = Vec::new();
        while let Some(piece) = response.chunk().await? {
            data.extend_from_slice(&piece);
            anyhow::ensure!(data.len() <= MAX_SIZE, "the answer is too large");
        }
        anyhow::Ok(data)
    };
    load.await
        .map_err(|e| AppError::Remote(format!("The releases could not be loaded: {e:#}")))
}

async fn releases() -> AppResult<Vec<Release>> {
    let data = fetch(&address()?).await?;
    let releases = serde_json::from_slice(&data)
        .map_err(|e| AppError::Remote(format!("The list of releases is not valid: {e}")))?;
    Ok(newer(releases, VERSION))
}

pub async fn page(State(_): State<App>, actor: Actor) -> AppResult<Html> {
    owner_only(&actor)?;
    let found = releases().await;
    Ok(ui::page(
        &actor,
        "Update Dokploy",
        html! {
            p { "This is version " strong { (VERSION) } "." }
            @match &found {
                Err(e) => p.error { (match e { AppError::BadRequest(m) | AppError::Remote(m) => m.as_str(), _ => "The releases could not be loaded." }) },
                Ok(found) if found.is_empty() => p { "There is no newer version." },
                Ok(found) => {
                    p.muted { "Dokploy starts again during the update and does not answer for a few seconds. Your services keep running. The program and the database from before are kept in " code { (BEFORE) } "." }
                    @for (i, r) in found.iter().enumerate() {
                        h2 { "Version " (r.version()) }
                        @if let Some(day) = r.published_at.as_deref().and_then(|t| t.get(..10)) { p.muted { "From " (day) } }
                        @if let Some(text) = r.body.as_deref().filter(|t| !t.trim().is_empty()) { pre.log { (text) } }
                        @if i == 0 {
                            (ui::action("/dokploy-update", &format!("Update to {}", r.version()), Some("Update Dokploy now?"), &[("version", r.version())]))
                        }
                    }
                }
            }
        },
    ))
}

pub async fn data(actor: &Actor) -> AppResult<Value> {
    owner_only(actor)?;
    let found = releases().await?;
    let latest = found.first().map(Release::version);
    Ok(json!({"latestVersion": latest, "updateAvailable": latest.is_some()}))
}

#[derive(Deserialize)]
pub struct Start {
    version: String,
}

pub async fn start(
    State(app): State<App>,
    actor: Actor,
    Form(i): Form<Start>,
) -> AppResult<Redirect> {
    Ok(Redirect::to(&run(&app, &actor, Some(&i.version)).await?))
}

pub async fn run(app: &App, actor: &Actor, version: Option<&str>) -> AppResult<String> {
    owner_only(actor)?;
    let release = releases()
        .await?
        .into_iter()
        .find(|r| version.is_none_or(|v| r.version() == v));
    let Some(release) = release else {
        return bad("There is no such newer version.");
    };
    let own = std::env::current_exe().context("this program cannot find its own file")?;
    if !own.exists() {
        return bad("The file of this program was replaced. Restart Dokploy first.");
    }
    if !app.jobs.lock().unwrap().is_empty() {
        return bad(
            "Something is still running. Wait until it has finished, because Dokploy starts again during the update.",
        );
    }
    let lock = swarm::lock(app, "backup:dokploy")?;
    let db = Database::new(app).await?;
    let (_, target) = servers::open(app, actor, "local").await?;
    let state = app.clone();
    let title = format!("Update Dokploy to {}", release.version());
    jobs::spawn(app, actor, title, move |job| async move {
        let _lock = lock;
        let name = file_name();
        job.line(&format!("Downloading version {}.", release.version()));
        let url = |name: &str| release.asset(name).map(str::to_string).unwrap_or_default();
        let sums = fetch(&url(SUMS)).await?;
        let program = fetch(&url(&name)).await?;
        let sum = hex::encode(Sha256::digest(&program));
        if sum_of(&String::from_utf8_lossy(&sums), &name) != Some(sum.as_str()) {
            return bad("The download does not match its checksum, so nothing was changed.");
        }
        let path = std::env::temp_dir().join(format!("dokploy-update-{}", random(20)));
        let mut options = tokio::fs::OpenOptions::new();
        options.write(true).create_new(true).mode(0o600);
        let mut file = options.open(&path).await?;
        let downloaded = Temporary(path);
        file.write_all(&program).await?;
        file.flush().await?;
        drop(file);

        let own = own.display().to_string();
        let new = format!("{own}.new");
        let prepare = format!(
            "set -e
trap 'rm -f {new}' EXIT
install -m 755 {from} {new}
[ \"$({new} version)\" = {version} ] || {{ echo 'The new program does not run on this machine.' >&2; exit 1; }}
{client}echo 'Keeping the program and the database from before.'
mkdir -p {BEFORE}; chmod 700 {BEFORE}
pg pg_dump -Fc --no-password {database} </dev/null >{BEFORE}/database.dump.part
mv {BEFORE}/database.dump.part {BEFORE}/database.dump
cp {own} {BEFORE}/dokploy-rs
trap - EXIT",
            new = quote(&new),
            own = quote(&own),
            from = quote(&downloaded.0.display().to_string()),
            version = quote(release.version()),
            client = db.client(),
            database = quote(&db.name),
        );
        target.root_secret_job(&prepare, &job).await?;
        if state.jobs.lock().unwrap().len() > 1 {
            target.root(&format!("rm -f {}", quote(&new))).await?;
            return bad("Something else was started meanwhile, so nothing was changed. Try again when it has finished.");
        }
        job.line("\nDokploy starts again now. This page is back in a moment.");
        // Leaves the page that shows this log the time to fetch the last line.
        tokio::time::sleep(std::time::Duration::from_secs(4)).await;
        target
            .root(&format!("mv -f {} {}", quote(&new), quote(&own)))
            .await?
            .ok()?;
        drop(downloaded);
        jobs::finish_early(&state, &job).await?;
        Err(start_again(Some(own.into())).into())
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn release(tag: &str, extra: Value) -> Release {
        let url = "https://example.com/";
        let mut value = json!({"tag_name": tag, "assets": [
            {"name": file_name(), "browser_download_url": url},
            {"name": SUMS, "browser_download_url": url},
        ]});
        for (name, v) in extra.as_object().unwrap() {
            value[name] = v.clone();
        }
        serde_json::from_value(value).unwrap()
    }

    #[test]
    fn only_newer_releases_for_this_machine_are_offered() {
        let all = vec![
            release("rust-v0.9.0", json!({})),
            release("rust-v0.10.0", json!({"body": null})),
            release("rust-v0.2.0", json!({})),
            release("v0.29.0", json!({})),
            release("rust-v0.11.0", json!({"draft": true})),
            release("rust-v0.12.0", json!({"prerelease": true})),
            release("rust-v0.13.0", json!({"assets": []})),
            release("rust-v1.0", json!({})),
        ];
        let found = newer(all, "0.2.0");
        let found: Vec<_> = found.iter().map(Release::version).collect();
        assert_eq!(found, ["0.10.0", "0.9.0"]);
        assert!(number(VERSION).is_some());
    }

    #[test]
    fn sums_are_found_by_the_whole_name() {
        let sums = "aa  dokploy-rs-x86_64-linux.old\nbb  dokploy-rs-x86_64-linux\ncc *other\n";
        assert_eq!(sum_of(sums, "dokploy-rs-x86_64-linux"), Some("bb"));
        assert_eq!(sum_of(sums, "other"), Some("cc"));
        assert_eq!(sum_of(sums, "nothing"), None);
    }
}
