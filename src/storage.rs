use axum::Form;
use axum::extract::{Path, State};
use axum::response::Redirect;
use maud::{Html, html};
use serde::Deserialize;
use serde_json::Value;

use crate::access::Actor;
use crate::error::{AppError, AppResult, bad};
use crate::orgs::clean_name;
use crate::util::{quote, random};
use crate::{App, servers, ui};

const IMAGE: &str = "rclone/rclone:1.74.0";
const PROVIDERS: [&str; 12] = [
    "AWS",
    "Cloudflare",
    "DigitalOcean",
    "Wasabi",
    "Minio",
    "Scaleway",
    "Linode",
    "IDrive",
    "Storj",
    "Hetzner",
    "Ceph",
    "Other",
];

/// An S3 bucket that receives backups.
pub struct Storage(Value);

pub async fn load(app: &App, actor: &Actor, id: &str) -> AppResult<Storage> {
    let row = sqlx::query_scalar(
        r#"select to_jsonb(d) from destination d where "destinationId" = $1 and "organizationId" = $2"#,
    )
    .bind(id)
    .bind(&actor.org_id)
    .fetch_one(&app.pool)
    .await?;
    Ok(Storage(row))
}

async fn all(app: &App, actor: &Actor) -> AppResult<Vec<Storage>> {
    let rows: Vec<Value> = sqlx::query_scalar(
        r#"select to_jsonb(d) from destination d where "organizationId" = $1 order by name"#,
    )
    .bind(&actor.org_id)
    .fetch_all(&app.pool)
    .await?;
    Ok(rows.into_iter().map(Storage).collect())
}

pub async fn options(app: &App, actor: &Actor) -> AppResult<Vec<(String, String)>> {
    let all = all(app, actor).await?;
    Ok(all
        .iter()
        .map(|s| (s.text("destinationId").into(), s.text("name").into()))
        .collect())
}

fn is_extra_flag(flag: &str) -> bool {
    let Some(rest) = flag.strip_prefix("--") else {
        return false;
    };
    let (name, value) = rest.split_once('=').unwrap_or((rest, "x"));
    let ok = |s: &str, extra: &str| {
        !s.is_empty()
            && s.chars()
                .all(|c| c.is_ascii_alphanumeric() || extra.contains(c))
    };
    ok(name, "-") && ok(value, "._:/@-")
}

fn is_plain(s: &str) -> bool {
    !s.is_empty() && !s.chars().any(|c| c.is_control() || c.is_whitespace())
}

fn is_bucket(s: &str) -> bool {
    is_plain(s) && !s.starts_with(['/', '-']) && !s.contains(':')
}

impl Storage {
    fn text(&self, key: &str) -> &str {
        self.0[key].as_str().unwrap_or("")
    }

    /// The rclone path of `key` inside the bucket.
    pub fn path(&self, key: &str) -> String {
        format!(":s3:{}/{key}", self.text("bucket"))
    }

    /// Defines a shell function `rclone` that talks to this bucket. The keys are handed over as
    /// environment variables, so they never appear in a process list.
    pub fn script(&self) -> AppResult<String> {
        if !is_bucket(self.text("bucket")) {
            return bad("The bucket name of this storage is not valid.");
        }
        let mut variables = vec![
            ("ACCESS_KEY_ID", self.text("accessKey")),
            ("SECRET_ACCESS_KEY", self.text("secretAccessKey")),
            ("REGION", self.text("region")),
            ("ENDPOINT", self.text("endpoint")),
            ("NO_CHECK_BUCKET", "true"),
            ("FORCE_PATH_STYLE", "true"),
            // S3 allows 10000 parts, so rclone's default of 5 MB would limit a backup to 48 GB.
            ("CHUNK_SIZE", "32Mi"),
            ("UPLOAD_CONCURRENCY", "2"),
        ];
        if !self.text("provider").is_empty() {
            variables.push(("PROVIDER", self.text("provider")));
        }
        let mut exports = String::new();
        let mut names = String::new();
        for (name, value) in variables {
            exports += &format!("export RCLONE_S3_{name}={}\n", quote(value));
            names += &format!(" -e RCLONE_S3_{name}");
        }
        let mut flags = String::new();
        for flag in self.0["additionalFlags"].as_array().into_iter().flatten() {
            let flag = flag.as_str().unwrap_or("");
            if !is_extra_flag(flag) {
                return bad("An additional option of this storage is not valid.");
            }
            flags += &format!(" {}", quote(flag));
        }
        Ok(format!(
            "command -v docker >/dev/null || {{ echo 'Docker is not installed on this server.' >&2; exit 1; }}
docker image inspect {IMAGE} >/dev/null 2>&1 || docker pull -q {IMAGE} >/dev/null
{exports}rclone() {{ docker run --rm -i --network host{names} {IMAGE} --log-level ERROR{flags} \"$@\"; }}
"
        ))
    }
}

fn fields(s: Option<&Storage>) -> Html {
    let get = |key: &str| s.map(|s| s.text(key)).unwrap_or("");
    let flags = s.and_then(|s| s.0["additionalFlags"].as_array()).map(|f| {
        f.iter()
            .filter_map(|f| f.as_str())
            .collect::<Vec<_>>()
            .join(" ")
    });
    html! {
        label { "Name" input name="name" required maxlength="100" value=(get("name")); }
        label { "Provider" select name="provider" {
            @let current = get("provider");
            @if !current.is_empty() && !PROVIDERS.contains(&current) { option selected { (current) } }
            @for p in PROVIDERS { option selected[p == current] { (p) } }
        } }
        label { "Endpoint" input name="endpoint" required value=(get("endpoint")) placeholder="https://s3.eu-central-1.amazonaws.com" autocapitalize="off"; }
        label { "Region" input name="region" value=(get("region")) placeholder="eu-central-1" autocapitalize="off"; }
        label { "Bucket" input name="bucket" required value=(get("bucket")) autocapitalize="off"; }
        label { "Access key" input name="access" required value=(get("accessKey")) autocomplete="off" autocapitalize="off"; }
        label { "Secret key" @if s.is_some() { " (empty keeps the saved one)" }
            input name="secret" type="password" required[s.is_none()] autocomplete="new-password"; }
        details {
            summary { "Additional rclone options" }
            label { "Separated by spaces" input name="flags" value=(flags.unwrap_or_default()) placeholder="--s3-sign-accept-encoding=false" autocapitalize="off"; }
        }
    }
}

pub async fn list(State(app): State<App>, actor: Actor) -> AppResult<Html> {
    let all = all(&app, &actor).await?;
    let servers = servers::options(&app, &actor).await?;
    Ok(ui::page(
        &actor,
        "S3 Destinations",
        html! {
            p { a href="/backups" { "Back to backups" } }
            p.muted { "Backups go to an S3 bucket, for example at AWS, Cloudflare R2, Wasabi or your own MinIO." }
            @for s in &all {
                @let base = format!("/storage/{}", s.text("destinationId"));
                section {
                    h2 { (s.text("name")) }
                    p { (s.text("bucket")) " at " (s.text("endpoint")) }
                    @if !servers.is_empty() {
                        form.inline method="post" action=(format!("{base}/test")) {
                            select name="server" aria-label="Server" { @for (id, name) in &servers { option value=(id) { (name) } } }
                            button.quiet { "Test connection" }
                        }
                    }
                    (ui::action(&format!("{base}/delete"), "Delete", Some("Delete this storage and every backup plan that uses it? Files in the bucket are kept."), &[]))
                    details { summary { "Edit" } form method="post" action=(base) { (fields(Some(s))) button { "Save storage" } } }
                }
            }
            h2 { "Add storage" }
            form method="post" action="/storage" { (fields(None)) button { "Add storage" } }
        },
    ))
}

#[derive(Deserialize)]
pub struct StorageInput {
    name: String,
    provider: String,
    endpoint: String,
    region: String,
    bucket: String,
    access: String,
    secret: String,
    flags: String,
}

async fn save(app: App, actor: Actor, id: Option<String>, i: StorageInput) -> AppResult<Redirect> {
    let name = clean_name(&i.name)?;
    let (endpoint, bucket) = (i.endpoint.trim(), i.bucket.trim().trim_matches('/'));
    if !is_plain(endpoint) || !(endpoint.starts_with("https://") || endpoint.starts_with("http://"))
    {
        return bad("The endpoint must start with https:// or http://.");
    }
    if !is_bucket(bucket) || !is_plain(i.provider.trim()) || !is_plain(i.access.trim()) {
        return bad("Enter the bucket name and the access key.");
    }
    let flags: Vec<String> = i.flags.split_whitespace().map(str::to_string).collect();
    if !flags.iter().all(|f| is_extra_flag(f)) {
        return bad("Additional options must look like --s3-sign-accept-encoding=false.");
    }
    if i.secret.trim().is_empty() {
        let Some(id) = &id else {
            return bad("Enter the secret key.");
        };
        // Otherwise a new address would receive the key that was saved for the old one.
        if load(&app, &actor, id).await?.0["endpoint"] != endpoint {
            return bad("Enter the secret key again, because the endpoint has changed.");
        }
    }
    let saved = sqlx::query(
        r#"insert into destination ("destinationId", name, provider, endpoint, region, bucket, "accessKey", "secretAccessKey", "additionalFlags", "organizationId")
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
           on conflict ("destinationId") do update set name = $2, provider = $3, endpoint = $4, region = $5, bucket = $6,
             "accessKey" = $7, "secretAccessKey" = coalesce(nullif($8, ''), destination."secretAccessKey"), "additionalFlags" = $9
           where destination."organizationId" = $10"#,
    )
    .bind(match &id {
        Some(id) => {
            load(&app, &actor, id).await?;
            id.clone()
        }
        None => random(21),
    })
    .bind(name)
    .bind(i.provider.trim())
    .bind(endpoint)
    .bind(i.region.trim())
    .bind(bucket)
    .bind(i.access.trim())
    .bind(i.secret.trim())
    .bind(flags)
    .bind(&actor.org_id)
    .execute(&app.pool)
    .await?;
    if saved.rows_affected() == 0 {
        return Err(AppError::NotFound);
    }
    Ok(Redirect::to("/storage"))
}

pub async fn create(
    State(app): State<App>,
    actor: Actor,
    Form(i): Form<StorageInput>,
) -> AppResult<Redirect> {
    save(app, actor, None, i).await
}

pub async fn update(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(i): Form<StorageInput>,
) -> AppResult<Redirect> {
    save(app, actor, Some(id), i).await
}

pub async fn delete(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
) -> AppResult<Redirect> {
    load(&app, &actor, &id).await?;
    sqlx::query(r#"delete from destination where "destinationId" = $1"#)
        .bind(&id)
        .execute(&app.pool)
        .await?;
    Ok(Redirect::to("/storage"))
}

#[derive(Deserialize)]
pub struct TestInput {
    server: String,
}

pub async fn test(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(i): Form<TestInput>,
) -> AppResult<Html> {
    let storage = load(&app, &actor, &id).await?;
    let (view, target) = servers::open(&app, &actor, &i.server).await?;
    let probe = quote(&storage.path(&format!("opendeploy-test-{}", random(8))));
    let script = format!(
        "set -e\n{}flags='--retries 1 --low-level-retries 2 --contimeout 5s --timeout 10s'
echo test | rclone rcat $flags {probe}
[ \"$(rclone cat $flags {probe})\" = test ]
rclone deletefile $flags {probe}",
        storage.script()?
    );
    target.root_secret(&script).await?.ok()?;
    Ok(ui::page(
        &actor,
        "S3 Destinations",
        html! {
            p role="status" { "The connection from " (view.name) " works: a test file was written, read and deleted." }
            p { a href="/storage" { "Back to storage" } }
        },
    ))
}

/// Shell lines that keep only the newest `keep` files in `folder` that match `include`.
/// A failure here is reported but does not fail the backup itself.
pub fn retention(storage: &Storage, folder: &str, include: &str, keep: Option<i64>) -> String {
    let Some(keep) = keep.filter(|k| *k > 0) else {
        return String::new();
    };
    let list = quote(&storage.path(folder));
    format!(
        "if rclone lsf --files-only --include {} --format tp --separator ';' --use-server-modtime {list} </dev/null >\"$work/files\"; then
  sort -r \"$work/files\" | tail -n +{} | cut -d';' -f2- >\"$work/old\"
  while IFS= read -r name; do
    echo \"Removing the old backup $name.\"
    rclone deletefile {list}\"$name\" </dev/null || echo 'It could not be removed.'
  done <\"$work/old\"
else
  echo 'Old backups could not be listed, so none were removed.'
fi
",
        quote(include),
        keep + 1
    )
}

/// Shell lines that download `key` to `file`, a path that may use shell variables.
pub fn download(storage: &Storage, key: &str, file: &str) -> String {
    let source = quote(&storage.path(key));
    // For a folder, `rclone cat` would join every file in it.
    format!(
        "echo 'Downloading the backup.'
rclone lsjson --stat {source} </dev/null 2>/dev/null | grep -q '\"IsDir\": *false' || {{ echo 'This file was not found in the storage. Nothing was changed.' >&2; exit 1; }}
rclone cat {source} </dev/null >\"{file}\"
"
    )
}

/// An address from which anyone can download the file for the next 15 minutes.
pub async fn link(target: &crate::exec::Target, storage: &Storage, key: &str) -> AppResult<String> {
    let path = quote(&storage.path(key));
    // The address could be made for a file that does not exist, too.
    let script = format!(
        "{}rclone lsjson --stat {path} </dev/null 2>/dev/null | grep -q '\"IsDir\": *false' || {{ echo 'This file was not found in the storage.' >&2; exit 1; }}
rclone link --expire 15m {path}",
        storage.script()?
    );
    let out = target.root_secret(&script).await?.ok()?;
    let url = out.trim().lines().last().unwrap_or("");
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return bad("The storage gave no address for the download.");
    }
    Ok(url.into())
}

/// Files below `folder`, newest first: time, size, and path relative to the folder.
pub async fn files(
    target: &crate::exec::Target,
    storage: &Storage,
    folder: &str,
    include: &str,
) -> AppResult<Vec<(String, String, String)>> {
    let script = format!(
        "{}rclone lsf -R --files-only --include {} --format tsp --separator ';' --use-server-modtime {}",
        storage.script()?,
        quote(include),
        quote(&storage.path(folder))
    );
    let out = target.root_secret(&script).await?.ok()?;
    let mut files: Vec<(String, String, String)> = out
        .lines()
        .filter_map(|l| {
            let mut parts = l.splitn(3, ';');
            let (time, size, name) = (parts.next()?, parts.next()?, parts.next()?);
            Some((time.into(), human_size(size.parse().ok()?), name.into()))
        })
        .collect();
    files.sort();
    files.reverse();
    files.truncate(500);
    Ok(files)
}

pub fn human_size(bytes: u64) -> String {
    let mut size = bytes as f64;
    for unit in ["B", "KB", "MB", "GB"] {
        if size < 1024.0 {
            return format!("{size:.0} {unit}");
        }
        size /= 1024.0;
    }
    format!("{size:.1} TB")
}

/// A key that a person typed or picked. It is always quoted, so only the shape matters.
pub fn is_key(key: &str) -> bool {
    !key.is_empty()
        && !key.starts_with('/')
        && !key.split('/').any(|p| p == "..")
        && !key.chars().any(char::is_control)
}

/// Trims slashes the way the TypeScript build does: empty, or ending in exactly one slash.
pub fn folder_of(service: &str, prefix: &str) -> String {
    match prefix.trim().trim_matches('/') {
        "" => format!("{service}/"),
        prefix => format!("{service}/{prefix}/"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extra_flags_cannot_carry_shell_syntax() {
        assert!(is_extra_flag("--s3-sign-accept-encoding=false"));
        assert!(is_extra_flag("--s3-no-head"));
        for bad in ["-v", "--a b", "--a=$(id)", "--a=b;c", "--", "--=x", "--a="] {
            assert!(!is_extra_flag(bad), "{bad}");
        }
    }

    #[test]
    fn folders_match_the_typescript_build() {
        assert_eq!(folder_of("db-1", "/"), "db-1/");
        assert_eq!(folder_of("db-1", "/daily/x/"), "db-1/daily/x/");
    }
}
