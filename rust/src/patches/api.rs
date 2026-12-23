//! Changed files of a repository in the public API.

use serde_json::{Value, json};

use super::*;
use crate::api::{Input, Operation, done, get, post};
use crate::api_more::{child, page};

/// The routes are empty, because the service is known only after reading the patch or `type`.
pub const OPERATIONS: &[Operation] = &[
    get("patch.one", "", "patchId!", "One changed file"),
    get(
        "patch.byEntityId",
        "",
        "id! type!",
        "Changed files of a service. type is application or compose",
    ),
    post(
        "patch.create",
        "",
        "applicationId composeId filePath! content type enabled",
        "Change a file of the repository with every deployment. type is create, update or delete",
    ),
    post(
        "patch.update",
        "",
        "patchId! filePath content type enabled",
        "Change such a file again",
    ),
    post(
        "patch.toggleEnabled",
        "",
        "patchId! enabled",
        "Turn a change off or on",
    ),
    post("patch.delete", "", "patchId!", "Forget a change"),
    get(
        "patch.readRepoDirectories",
        "",
        "id! type! repoPath",
        "What a folder holds in the code that was fetched last",
    ),
    get(
        "patch.readRepoFile",
        "",
        "id! type! filePath!",
        "A file with its change, or as it was fetched last",
    ),
    post(
        "patch.saveFileAsPatch",
        "",
        "id! type! filePath! content! patchType",
        "Change a file by its path",
    ),
    post(
        "patch.markFileForDeletion",
        "",
        "id! type! filePath!",
        "Remove a file with every deployment",
    ),
];

fn table(kind: &str) -> AppResult<&'static str> {
    match kind {
        "application" => Ok("application"),
        "compose" => Ok("compose"),
        _ => bad("type must be application or compose."),
    }
}

async fn rows(app: &App, table: &str, service: &str) -> AppResult<Vec<Value>> {
    Ok(sqlx::query_scalar(AssertSqlSafe(format!(
        r#"select to_jsonb(p) from patch p where "{table}Id" = $1 order by "filePath""#
    )))
    .bind(service)
    .fetch_all(&app.pool)
    .await?)
}

async fn write(
    app: &App,
    actor: &Actor,
    table: &'static str,
    service: &str,
    file: &str,
    content: String,
    kind: &str,
) -> AppResult<Value> {
    if !matches!(kind, "" | "create" | "update" | "delete") {
        return bad("The type of a change must be create, update or delete.");
    }
    let file = clean_path(file)?;
    let input = PatchInput {
        file: file.clone(),
        crlf: content.contains("\r\n").then(|| "1".into()),
        content,
        action: if kind == "delete" { "delete" } else { "write" }.into(),
    };
    let _ = save(
        app.clone(),
        actor.clone(),
        table,
        String::new(),
        service.into(),
        input,
    )
    .await?;
    let rows = rows(app, table, service).await?;
    let row = rows.into_iter().find(|r| r["filePath"] == file.as_str());
    row.ok_or(AppError::NotFound)
}

async fn switch(app: &App, id: &str, on: bool) -> AppResult<Value> {
    let sql = r#"update patch set enabled = $2 where "patchId" = $1 returning to_jsonb(patch)"#;
    let row = sqlx::query_scalar(sql).bind(id).bind(on);
    Ok(row.fetch_one(&app.pool).await?)
}

pub async fn run(app: App, actor: Actor, action: &str, id: String, i: Input) -> AppResult<Value> {
    let by_patch = matches!(action, "one" | "update" | "toggleEnabled" | "delete");
    let (old, table, service) = match action {
        "create" => match (i.text("applicationId"), i.text("composeId")) {
            (a, c) if c.is_empty() && !a.is_empty() => (Value::Null, "application", a),
            (a, c) if a.is_empty() && !c.is_empty() => (Value::Null, "compose", c),
            _ => return bad("Give either applicationId or composeId."),
        },
        _ if by_patch => child(&app, "patch", "patchId", &id).await?,
        _ => (Value::Null, table(&i.text("type"))?, id.clone()),
    };
    let reads = matches!(
        action,
        "one" | "byEntityId" | "readRepoDirectories" | "readRepoFile"
    );
    let route = match action {
        "delete" => page(table, "patches/delete"),
        _ => page(table, "patches"),
    };
    actor.check(reads, &route, &service)?;
    let s = swarm::load(&app, &actor, table, &service).await?;
    let old_file = old["filePath"].as_str().unwrap_or("");
    match action {
        "one" => Ok(old),
        "byEntityId" => Ok(rows(&app, table, &service).await?.into()),
        "create" => {
            let (file, kind) = (i.text("filePath"), i.text("type"));
            let new = write(
                &app,
                &actor,
                table,
                &service,
                &file,
                i.text("content"),
                &kind,
            )
            .await?;
            match i.has("enabled") && !i.flag("enabled") {
                true => switch(&app, new["patchId"].as_str().unwrap_or(""), false).await,
                false => Ok(new),
            }
        }
        "update" => {
            let or = |field: &str| match i.has(field) {
                true => i.text(field),
                false => old[field].as_str().unwrap_or("").into(),
            };
            let on = match i.has("enabled") {
                true => i.flag("enabled"),
                false => old["enabled"] == true,
            };
            let file = clean_path(&or("filePath"))?;
            let taken = rows(&app, table, &service).await?;
            if file != old_file && taken.iter().any(|r| r["filePath"] == file.as_str()) {
                return bad("Another change of this file exists already.");
            }
            let kind = or("type");
            let new = write(&app, &actor, table, &service, &file, or("content"), &kind).await?;
            if file != old_file {
                let base = String::new();
                let _ = change(app.clone(), actor, table, base, service, id, DELETE).await?;
            }
            switch(&app, new["patchId"].as_str().unwrap_or(""), on).await
        }
        "toggleEnabled" => switch(&app, &id, i.flag("enabled")).await,
        "delete" => change(app, actor, table, String::new(), service, id, DELETE)
            .await
            .map(|_| done()),
        "saveFileAsPatch" | "markFileForDeletion" => {
            let kind = match action {
                "markFileForDeletion" => "delete".into(),
                _ => i.text("patchType"),
            };
            let (file, content) = (i.text("filePath"), i.text("content"));
            write(&app, &actor, table, &service, &file, content, &kind).await
        }
        _ => {
            let server = Some(s.text("buildServerId"))
                .filter(|b| !b.is_empty())
                .unwrap_or(s.server_id());
            let (_, target) = servers::open(&app, &actor, server).await?;
            if action == "readRepoFile" {
                let found = editor(&app, table, &s, &target, &i.text("filePath")).await?;
                return match (found.known, found.crlf) {
                    (false, _) => Err(AppError::NotFound),
                    (_, true) => Ok(found.content.replace('\n', "\r\n").into()),
                    _ => Ok(found.content.into()),
                };
            }
            let folder = match i.text("repoPath").trim().trim_matches('/') {
                "" | "." => String::new(),
                path => format!("{}/", clean_path(path)?),
            };
            let command = format!("ls-tree -z HEAD {}", quote(&format!("./{folder}")));
            let Some(list) = git(&target, &s, &command).await? else {
                return bad("Deploy once to see the files of the repository.");
            };
            Ok(list
                .split('\0')
                .filter_map(|line| line.split_once('\t'))
                .map(|(facts, path)| {
                    let kind = match facts.contains(" tree ") {
                        true => "directory",
                        false => "file",
                    };
                    let name = path.rsplit('/').next().unwrap_or(path);
                    json!({"name": name, "path": path, "type": kind})
                })
                .collect())
        }
    }
}
