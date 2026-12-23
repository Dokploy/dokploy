//! The wide `update` operations of the public API. Each group of fields goes through the page that
//! owns it, so it obeys the same checks.

use axum::extract::{Path, State};
use serde_json::{Value, json};

use crate::access::Actor;
use crate::api::{Input, form};
use crate::error::{AppResult, bad};
use crate::swarm::{self, Service};
use crate::{App, apps, compose, git, icons, networks, previews, resources, swarm_settings};

fn given(i: &Input, fields: &[&str]) -> bool {
    fields.iter().any(|f| i.has(f))
}

fn text(i: &Input, s: &Service, field: &str) -> String {
    match i.has(field) {
        true => i.text(field),
        false => s.text(field).into(),
    }
}

fn checked(i: &Input, s: &Service, field: &str) -> Option<&'static str> {
    let on = match i.has(field) {
        true => i.flag(field),
        false => s.flag(field),
    };
    on.then_some("yes")
}

/// Fields that applications and databases share.
pub async fn swarm_service(
    app: &App,
    actor: &Actor,
    table: &'static str,
    s: &Service,
    i: &Input,
) -> AppResult<()> {
    let columns = resources::given(table, s, i)?;
    if given(i, &["networkIds", "detachDokployNetwork"]) {
        let ids = match i.has("networkIds") {
            true => i.list("networkIds")?,
            false => networks::strings(&s.row["networkIds"])
                .into_iter()
                .map(str::to_string)
                .collect(),
        };
        let mut fields: Vec<_> = ids.into_iter().map(|id| ("network".into(), id)).collect();
        if checked(i, s, "detachDokployNetwork").is_some() {
            fields.push(("detach".into(), "yes".into()));
        }
        networks::save(app, actor, table, &s.id, &fields).await?;
    }
    swarm_settings::api::save_given(app, actor, table, &s.id, i).await?;
    swarm::update(app, table, &s.id, &columns).await
}

const IMAGES: [&str; 3] = ["registryId", "buildServerId", "rollbackRegistryId"];

pub async fn application(app: &App, actor: &Actor, s: &Service, i: &Input) -> AppResult<()> {
    let path = || Path(s.id.clone());
    if given(i, &IMAGES) {
        actor.check(false, "/applications/{id}/images", &s.id)?;
        let [registry, builder, archive] = IMAGES.map(|f| text(i, s, f));
        let input = form(json!({"registry": registry, "builder": builder, "archive": archive}))?;
        let _ = apps::save_images(State(app.clone()), actor.clone(), path(), input).await?;
    }
    if i.names().any(|n| n.starts_with("preview")) || i.has("isPreviewDeploymentsActive") {
        let secret = |field: &str| match i.has(field) {
            true => Ok(i.text(field)),
            false => swarm::decrypt(s.row[field].as_str()),
        };
        let number = |field: &str, or: i64| i.number(field, s.number(field).unwrap_or(or));
        let https = match (
            checked(i, s, "previewHttps"),
            i.text("previewCertificateType"),
        ) {
            (None, _) => "off",
            (_, kind) if kind == "none" => "own",
            (_, kind) if kind == "custom" => "custom",
            (_, kind) if !kind.is_empty() => "letsencrypt",
            _ => match s.text("certificateType") {
                "none" => "own",
                "custom" => "custom",
                _ => "letsencrypt",
            },
        };
        let labels = match i.has("previewLabels") {
            true => i.lines("previewLabels"),
            false => networks::strings(&s.row["previewLabels"]).join("\n"),
        };
        let input = form(json!({
            "on": checked(i, s, "isPreviewDeploymentsActive"),
            "trusted": checked(i, s, "previewRequireCollaboratorPermissions"),
            "wildcard": text(i, s, "previewWildcard"), "path": text(i, s, "previewPath"),
            "port": number("previewPort", 3000)?, "limit": number("previewLimit", 3)?,
            "https": https, "labels": labels, "env": secret("previewEnv")?,
            "build_args": secret("previewBuildArgs")?, "build_secrets": secret("previewBuildSecrets")?,
        }))?;
        let _ = previews::save(State(app.clone()), actor.clone(), path(), input).await?;
    }
    let mut columns = json!({});
    if i.has("icon") {
        columns["icon"] = json!(icons::from_api(&i.text("icon"))?);
    }
    for field in ["cleanCache", "createEnvFile", "enableSubmodules"] {
        if i.has(field) {
            columns[field] = i.flag(field).into();
        }
    }
    swarm::update(app, "application", &s.id, &columns).await?;
    if i.has("sourceType") {
        source(app, actor, "application", s, i).await?;
    }
    swarm_service(app, actor, "application", s, i).await
}

/// An account must have been chosen before a service can use its kind of source.
async fn source(
    app: &App,
    actor: &Actor,
    table: &'static str,
    s: &Service,
    i: &Input,
) -> AppResult<()> {
    let source = i.text("sourceType");
    if let Some(kind) = git::kind(&source) {
        if !git::api::is_chosen(s, kind) {
            return bad(format!("Choose a repository of {} first.", kind.name));
        }
        return swarm::update(app, table, &s.id, &json!({"sourceType": source})).await;
    }
    git::switch(app.clone(), actor.clone(), table, s.id.clone(), &source)
        .await
        .map(drop)
}

pub const COMPOSE: [&str; 5] = [
    "command",
    "suffix",
    "randomize",
    "isolatedDeployment",
    "isolatedDeploymentsVolume",
];

pub async fn compose(app: &App, actor: &Actor, s: &Service, i: &Input) -> AppResult<()> {
    if i.has("icon") {
        let icon = json!({"icon": icons::from_api(&i.text("icon"))?});
        swarm::update(app, "compose", &s.id, &icon).await?;
    }
    let path = || Path(s.id.clone());
    if given(i, &COMPOSE) {
        let mode = if checked(i, s, "isolatedDeployment").is_some() {
            "isolated"
        } else if checked(i, s, "randomize").is_some() {
            "suffix"
        } else {
            "off"
        };
        let input = form(json!({
            "mode": mode, "suffix": text(i, s, "suffix"), "command": text(i, s, "command"),
            "volumes": checked(i, s, "isolatedDeploymentsVolume"),
        }))?;
        let _ = compose::save_isolation(State(app.clone()), actor.clone(), path(), input).await?;
    }
    if given(i, &["createEnvFile", "pullImages"]) {
        let input = form(json!({
            "env_file": checked(i, s, "createEnvFile"), "pull": checked(i, s, "pullImages"),
        }))?;
        let _ = compose::save_options(State(app.clone()), actor.clone(), path(), input).await?;
    }
    if let Some(kind) = git::api::KINDS_WITH_ACCOUNT.iter().find(|(_, a)| i.has(a)) {
        let kind = git::kind(kind.0).expect("the list holds known kinds");
        let choice = git::api::choice(i, kind, text(i, s, "composePath"));
        return git::choose(app, actor, "compose", &s.id, choice).await;
    }
    match i.has("sourceType") {
        true => source(app, actor, "compose", s, i).await,
        false => Ok(()),
    }
}

pub async fn database(
    app: &App,
    actor: &Actor,
    table: &'static str,
    s: &Service,
    i: &Input,
) -> AppResult<Value> {
    swarm_service(app, actor, table, s, i).await?;
    Ok(json!({"success": true, "message": "Takes effect with the next deployment."}))
}
