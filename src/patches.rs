//! Changes to files of a repository that are made again after every fetch.

pub mod api;

use axum::Form;
use axum::extract::{Path, Query, State};
use axum::response::Redirect;
use maud::{Html, html};
use serde::Deserialize;
use sqlx::{AssertSqlSafe, Row};

use crate::access::Actor;
use crate::build::is_repo_path;
use crate::error::{AppError, AppResult, bad};
use crate::exec::Target;
use crate::swarm::{self, Service};
use crate::util::{now_iso, quote, random};
use crate::{App, servers, ui};

const MAX_FILE: usize = 1 << 20;
const MAX_LISTED: usize = 5000;

fn clean_path(path: &str) -> AppResult<String> {
    let parts: Vec<&str> = path
        .trim()
        .split('/')
        .filter(|p| !p.is_empty() && *p != ".")
        .collect();
    // Git runs programs that are named in its own folder.
    let git = parts.iter().any(|p| p.eq_ignore_ascii_case(".git"));
    if parts.is_empty() || git || !is_repo_path(&parts.join("/")) {
        return bad("Enter the path of a file in the repository.");
    }
    Ok(parts.join("/"))
}

/// Shell lines that change the fetched code. The code may contain symlinks that lead out of it,
/// and the script runs as root.
fn script(code: &str, patches: &[(String, String, String)]) -> AppResult<String> {
    let mut script = String::new();
    for (kind, file, content) in patches {
        let file = clean_path(file)?;
        let path = quote(&format!("{code}/{file}"));
        script += &format!(
            "case \"$(realpath -m \"$(dirname {path})\")/\" in \"$(realpath {})\"/*) ;; *) echo {} >&2; exit 1 ;; esac\n",
            quote(code),
            quote(&format!("{file} is outside the repository."))
        );
        if kind == "delete" {
            script += &format!(
                "echo {}\nrm -f {path}\n",
                quote(&format!("Patch: removing {file}."))
            );
        } else {
            script += &format!(
                "echo {}
mode=644; if [ -f {path} ] && [ ! -L {path} ]; then mode=$(stat -c %a {path}); fi
mkdir -p \"$(dirname {path})\"; rm -f {path}; printf %s {} > {path}; chmod \"$mode\" {path}
",
                quote(&format!("Patch: writing {file}.")),
                quote(content)
            );
        }
    }
    Ok(script)
}

pub async fn apply_script(app: &App, table: &str, s: &Service) -> AppResult<String> {
    let rows = sqlx::query(AssertSqlSafe(format!(
        r#"select type::text, "filePath", content from patch where "{table}Id" = $1 and enabled order by "filePath""#
    )))
    .bind(&s.id)
    .fetch_all(&app.pool)
    .await?;
    let patches: Vec<_> = rows
        .iter()
        .map(|r| (r.get(0), r.get(1), r.get(2)))
        .collect();
    script(&format!("{}/code", s.dir()?), &patches)
}

fn has_repository(s: &Service) -> bool {
    !matches!(s.text("sourceType"), "docker" | "raw" | "drop")
}

pub fn link(s: &Service, base: &str) -> Html {
    html! {
        @if has_repository(s) {
            p { a href=(format!("{base}/patches")) { "Change files of the repository" } " with every deployment, without a commit." }
        }
    }
}

/// Reads the last fetched commit, so files show up as they are without any patches.
async fn git(target: &Target, s: &Service, command: &str) -> AppResult<Option<String>> {
    let dir = quote(&format!("{}/code", s.dir()?));
    let out = target
        .root(&format!(
            "[ -d {dir}/.git ] || exit 3\ngit -c safe.directory='*' -C {dir} {command}"
        ))
        .await?;
    match out.code {
        0 => Ok(Some(out.stdout)),
        _ => Ok(None),
    }
}

#[derive(Deserialize)]
pub struct FileQuery {
    file: Option<String>,
}

struct Editor {
    file: String,
    content: String,
    crlf: bool,
    known: bool,
}

async fn editor(
    app: &App,
    table: &str,
    s: &Service,
    target: &Target,
    file: &str,
) -> AppResult<Editor> {
    let file = clean_path(file)?;
    let saved: Option<String> = sqlx::query_scalar(AssertSqlSafe(format!(
        r#"select content from patch where "{table}Id" = $1 and "filePath" = $2 and type <> 'delete'"#
    )))
    .bind(&s.id)
    .bind(&file)
    .fetch_optional(&app.pool)
    .await?;
    let object = quote(&format!("HEAD:{file}"));
    let content = match saved {
        Some(content) => Some(content),
        None => {
            let command = format!("cat-file blob {object} | head -c {}", MAX_FILE + 1);
            git(target, s, &command)
                .await?
                .filter(|text| !text.is_empty())
        }
    };
    let text = content.as_deref().unwrap_or("");
    if text.len() > MAX_FILE || text.contains(['\0', '\u{fffd}']) {
        return bad("Only text files of up to 1 MB can be changed here.");
    }
    Ok(Editor {
        crlf: text.contains("\r\n"),
        known: content.is_some(),
        content: text.replace("\r\n", "\n"),
        file,
    })
}

async fn show(
    app: App,
    actor: Actor,
    table: &'static str,
    base: String,
    id: String,
    q: FileQuery,
) -> AppResult<Html> {
    let s = swarm::load(&app, &actor, table, &id).await?;
    let server = Some(s.text("buildServerId"))
        .filter(|b| !b.is_empty())
        .unwrap_or(s.server_id());
    let (_, target) = servers::open(&app, &actor, server).await?;
    let rows = sqlx::query(AssertSqlSafe(format!(
        r#"select "patchId", "filePath", type::text, enabled from patch where "{table}Id" = $1 order by "filePath""#
    )))
    .bind(&id)
    .fetch_all(&app.pool)
    .await?;
    let editor = match q.file.as_deref().filter(|f| !f.trim().is_empty()) {
        Some(file) => Some(editor(&app, table, &s, &target, file).await?),
        None => None,
    };
    let files = match &editor {
        Some(_) => None,
        None => git(&target, &s, "ls-tree -r --name-only -z HEAD").await?,
    };
    let page = format!("{base}/patches");
    Ok(ui::page(
        &actor,
        &format!("Changed files of {}", s.name()),
        html! {
            p { a href=(base) { "Back to " (s.name()) } }
            @if let Some(e) = &editor {
                h2 { (e.file) }
                @if !e.known { p.muted { "This file is not in the last fetched code. Saving adds it." } }
                form method="post" action=(page) {
                    input type="hidden" name="file" value=(e.file);
                    @if e.crlf { input type="hidden" name="crlf" value="1"; }
                    label { "Content" textarea name="content" rows="24" spellcheck="false" autocapitalize="off" { "\n" (e.content) } }
                    button name="action" value="write" { "Save change" } " "
                    button.quiet.danger name="action" value="delete" { "Remove this file instead" }
                }
                p { a href=(page) { "All changed files" } }
            } @else {
                p.muted { "These changes are made on the server each time the code is fetched. The repository itself stays as it is. If someone changes one of these files there, your version still wins." }
                @if !rows.is_empty() {
                    (ui::table(&["File", "Change", "", ""], html! {
                        @for r in &rows {
                            @let (id, file): (String, String) = (r.get(0), r.get(1));
                            @let on: bool = r.get(3);
                            tr {
                                td { a href=(format!("{page}?{}", serde_urlencoded::to_string([("file", &file)]).unwrap_or_default())) { (file) } }
                                td { @if r.get::<String, _>(2) == "delete" { "Removed" } @else { "Rewritten" } @if !on { " (off)" } }
                                td { (ui::action(&format!("{page}/toggle"), if on { "Turn off" } else { "Turn on" }, None, &[("id", &id)])) }
                                td { (ui::action(&format!("{page}/delete"), "Undo", Some("Forget this change? The next deployment uses the file from the repository."), &[("id", &id)])) }
                            }
                        }
                    }))
                }
                h2 { "Change a file" }
                form method="get" action=(page) {
                    label { "Path in the repository" input name="file" required list="files" placeholder="src/config.json" autocapitalize="off"; }
                    @if let Some(files) = &files {
                        datalist id="files" { @for f in files.split('\0').filter(|f| !f.is_empty()).take(MAX_LISTED) { option value=(f) {} } }
                    }
                    button { "Open" }
                }
                @if files.is_none() { p.muted { "Deploy once to see the files of the repository here." } }
            }
        },
    ))
}

#[derive(Deserialize)]
pub struct PatchInput {
    file: String,
    #[serde(default)]
    content: String,
    crlf: Option<String>,
    action: String,
}

async fn save(
    app: App,
    actor: Actor,
    table: &'static str,
    base: String,
    id: String,
    i: PatchInput,
) -> AppResult<Redirect> {
    let s = swarm::load(&app, &actor, table, &id).await?;
    let file = clean_path(&i.file)?;
    let remove = i.action == "delete";
    let mut content = i.content.replace("\r\n", "\n");
    if content.len() > MAX_FILE || content.contains('\0') {
        return bad("Only text files of up to 1 MB can be changed here.");
    }
    if remove {
        content.clear();
    } else if !content.is_empty() && !content.ends_with('\n') {
        content.push('\n');
    }
    if i.crlf.is_some() {
        content = content.replace('\n', "\r\n");
    }
    sqlx::query(AssertSqlSafe(format!(
        r#"insert into patch ("patchId", type, "filePath", content, "createdAt", "updatedAt", "{table}Id")
           values ($1, $2::"patchType", $3, $4, $5, $5, $6)
           on conflict ("filePath", "{table}Id") do update
           set type = excluded.type, content = excluded.content, "updatedAt" = excluded."updatedAt", enabled = true"#
    )))
    .bind(random(21))
    .bind(if remove { "delete" } else { "update" })
    .bind(&file)
    .bind(&content)
    .bind(now_iso())
    .bind(&s.id)
    .execute(&app.pool)
    .await?;
    Ok(Redirect::to(&format!("{base}/patches")))
}

#[derive(Deserialize)]
pub struct IdInput {
    id: String,
}

async fn change(
    app: App,
    actor: Actor,
    table: &'static str,
    base: String,
    id: String,
    patch: String,
    sql: &str,
) -> AppResult<Redirect> {
    let s = swarm::load(&app, &actor, table, &id).await?;
    let done = sqlx::query(AssertSqlSafe(format!(
        r#"{sql} where "patchId" = $1 and "{table}Id" = $2"#
    )))
    .bind(&patch)
    .bind(&s.id)
    .execute(&app.pool)
    .await?;
    if done.rows_affected() == 0 {
        return Err(AppError::NotFound);
    }
    Ok(Redirect::to(&format!("{base}/patches")))
}

const TOGGLE: &str = "update patch set enabled = not enabled";
const DELETE: &str = "delete from patch";

macro_rules! routes {
    ($module:ident, $table:literal, $area:literal) => {
        pub mod $module {
            use super::*;

            fn base(id: &str) -> String {
                format!("/{}/{id}", $area)
            }

            pub async fn show(
                State(app): State<App>,
                actor: Actor,
                Path(id): Path<String>,
                Query(q): Query<FileQuery>,
            ) -> AppResult<Html> {
                super::show(app, actor, $table, base(&id), id, q).await
            }

            pub async fn save(
                State(app): State<App>,
                actor: Actor,
                Path(id): Path<String>,
                Form(i): Form<PatchInput>,
            ) -> AppResult<Redirect> {
                super::save(app, actor, $table, base(&id), id, i).await
            }

            pub async fn toggle(
                State(app): State<App>,
                actor: Actor,
                Path(id): Path<String>,
                Form(i): Form<IdInput>,
            ) -> AppResult<Redirect> {
                change(app, actor, $table, base(&id), id, i.id, TOGGLE).await
            }

            pub async fn delete(
                State(app): State<App>,
                actor: Actor,
                Path(id): Path<String>,
                Form(i): Form<IdInput>,
            ) -> AppResult<Redirect> {
                change(app, actor, $table, base(&id), id, i.id, DELETE).await
            }
        }
    };
}

routes!(application, "application", "applications");
routes!(compose, "compose", "compose");

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn paths_stay_in_the_repository() {
        assert_eq!(clean_path(" /src//./a.txt ").unwrap(), "src/a.txt");
        for bad in [
            "",
            "/",
            "../a",
            "a/../../b",
            ".git/config",
            "x/.GIT/hooks/a",
            "-a",
            "a\nb",
        ] {
            assert!(clean_path(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn patches_change_files_but_follow_no_links() {
        let dir = std::env::temp_dir().join(format!("opendeploy-patch-{}", random(12)));
        let code = dir.join("code");
        std::fs::create_dir_all(&code).unwrap();
        std::fs::write(dir.join("secret"), "s").unwrap();
        std::fs::write(code.join("old"), "x").unwrap();
        std::fs::write(code.join("run.sh"), "x").unwrap();
        let sh = |script: &str| {
            std::process::Command::new("sh")
                .args(["-ec", script])
                .current_dir(&code)
                .status()
                .unwrap()
                .success()
        };
        assert!(sh("chmod 755 run.sh; ln -s ../secret link; ln -s .. up"));
        let run = |kind: &str, file: &str| {
            let patch = (kind.to_string(), file.to_string(), "it's\n".to_string());
            sh(&script(code.to_str().unwrap(), &[patch]).unwrap())
        };
        assert!(run("update", "new/deep/a") && run("update", "run.sh") && run("update", "link"));
        assert!(run("delete", "old") && run("delete", "missing"));
        assert!(!run("update", "up/evil") && !run("delete", "up/secret"));
        assert!(sh(
            "[ -x run.sh ] && [ ! -e old ] && [ \"$(cat new/deep/a)\" = \"it's\" ]"
        ));
        assert_eq!(std::fs::read(dir.join("secret")).unwrap(), b"s");
        assert!(!dir.join("evil").exists());
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
