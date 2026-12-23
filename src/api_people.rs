//! API operations on people, organizations and the lists over all projects.

use axum::Form;
use axum::extract::{Path, State};
use serde_json::{Value, json};
use sqlx::AssertSqlSafe;

use crate::access::{Actor, RIGHTS, limits};
use crate::api::{Input, Operation, done, form, get, post};
use crate::error::{AppError, AppResult, bad};
use crate::{App, account, api_keys, icons, members, notify, orgs, overview, templates};

pub const OPERATIONS: &[Operation] = &[
    get(
        "user.session",
        "/account",
        "",
        "The person and organization of the key",
    ),
    get(
        "user.getPermissions",
        "/account",
        "",
        "What the owner of the key may do",
    ),
    get("user.one", "/members", "userId!", "One member"),
    post(
        "user.update",
        "/account",
        "firstName email password currentPassword!",
        "Change your name, email address or password",
    ),
    get(
        "user.listSessions",
        "/account",
        "",
        "Browsers that are signed in. Owners see those of all members",
    ),
    post(
        "user.revokeSession",
        "/account",
        "sessionId!",
        "Sign a browser out",
    ),
    get(
        "user.listPasskeys",
        "/account",
        "",
        "Your passkeys, without the keys themselves",
    ),
    get(
        "user.hasPassword",
        "/account",
        "",
        "Whether you have a password",
    ),
    get(
        "user.getInvitations",
        "/account",
        "",
        "Open invitations for your email address",
    ),
    post(
        "user.assignPermissions",
        "/members/{id}",
        "id! accessedProjects accessedEnvironments accessedServices canCreateProjects canDeleteProjects canCreateEnvironments canDeleteEnvironments canCreateServices canDeleteServices canAccessToDocker canAccessToSSHKeys canAccessToGitProviders canAccessToTraefikFiles canAccessToAPI",
        "Set what a member may do and see. id is the userId",
    ),
    post(
        "user.createUserWithCredentials",
        "/members",
        "email! password! role! name",
        "Create an account that can sign in at once. role is member or admin",
    ),
    post(
        "user.sendInvitation",
        "/members",
        "invitationId! notificationId!",
        "Mail an invitation through an email channel",
    ),
    post(
        "user.createApiKey",
        "/account",
        "name! expiresIn",
        "Create a key for this organization. expiresIn is in seconds and is rounded up to days",
    ),
    post("user.deleteApiKey", "/account", "apiKeyId!", "Delete a key"),
    get(
        "user.getBookmarkedTemplates",
        "/account",
        "",
        "Your bookmarked templates",
    ),
    post(
        "user.toggleTemplateBookmark",
        "/account",
        "templateId!",
        "Bookmark a template or remove the bookmark",
    ),
    post(
        "organization.create",
        "/organizations",
        "name! logo",
        "Create an organization. The key keeps working for its own one",
    ),
    get(
        "organization.one",
        "/organizations",
        "organizationId!",
        "One of your organizations",
    ),
    post(
        "organization.setDefault",
        "/account",
        "organizationId!",
        "The organization that is open after signing in",
    ),
    get(
        "project.homeStats",
        "/overview",
        "",
        "How many projects and services there are, and their states",
    ),
    get(
        "project.allForPermissions",
        "/members",
        "",
        "Projects, environments and services a member can be given",
    ),
    get(
        "project.search",
        "/projects",
        "q name description limit offset",
        "Find projects",
    ),
    get(
        "environment.search",
        "/projects",
        "q name description projectId limit offset",
        "Find environments",
    ),
    get("overview.services", "/overview", "search", "All services"),
    get(
        "overview.backups",
        "/overview",
        "search",
        "All backups with their last run",
    ),
    get("overview.domains", "/overview", "search", "All domains"),
];

fn like(text: &str) -> Option<String> {
    (!text.trim().is_empty()).then(|| overview::like(text))
}

async fn search(app: &App, actor: &Actor, area: &'static str, i: &Input) -> AppResult<Value> {
    let (limit, offset) = (
        i.number("limit", 20)?.clamp(1, 100),
        i.number("offset", 0)?.max(0),
    );
    let (columns, project) = match area {
        "project" => (
            r#""projectId", name, description, "createdAt""#,
            r#""projectId""#,
        ),
        _ => (
            r#""environmentId", name, description, "createdAt", "projectId", "isDefault""#,
            r#""environmentId""#,
        ),
    };
    let allowed = match area {
        "project" => actor.projects(),
        _ => actor.environments(),
    };
    Ok(sqlx::query_scalar(AssertSqlSafe(format!(
        r#"with found as (
             select {columns} from {area} t
             where exists (select 1 from project p where p."projectId" = t."projectId" and p."organizationId" = $1)
               and ($2::text[] is null or {project} = any($2))
               and ($3::text is null or name ilike $3 or description ilike $3)
               and ($4::text is null or name ilike $4) and ($5::text is null or description ilike $5)
               and ($6 = '' or t."projectId" = $6))
           select jsonb_build_object('total', (select count(*) from found), 'items', (
             select coalesce(jsonb_agg(to_jsonb(x)), '[]')
             from (select * from found order by "createdAt" desc, {project} limit $7 offset $8) x))"#
    )))
    .bind(&actor.org_id)
    .bind(allowed)
    .bind(like(&i.text("q")))
    .bind(like(&i.text("name")))
    .bind(like(&i.text("description")))
    .bind(i.text("projectId"))
    .bind(limit)
    .bind(offset)
    .fetch_one(&app.pool)
    .await?)
}

async fn assign(app: App, actor: Actor, user: String, i: Input) -> AppResult<Value> {
    let (member, role): (String, String) =
        sqlx::query_as("select id, role from member where user_id = $1 and organization_id = $2")
            .bind(&user)
            .bind(&actor.org_id)
            .fetch_one(&app.pool)
            .await?;
    let Some(old) = limits(&app, &user, &actor.org_id, &role).await? else {
        return bad("Admins can already do everything.");
    };
    let mut chosen: Vec<(String, String)> = Vec::new();
    for (field, before) in [
        ("accessedProjects", &old.projects),
        ("accessedEnvironments", &old.environments),
        ("accessedServices", &old.services),
    ] {
        let places = match i.has(field) {
            true => i.list(field)?,
            false => before.clone(),
        };
        chosen.extend(places.into_iter().map(|p| ("place".into(), p)));
    }
    for (name, column, _) in RIGHTS {
        let on = match i.has(column) {
            true => i.flag(column),
            false => old.has(name),
        };
        if on {
            chosen.push(("right".into(), name.into()));
        }
    }
    let _ = members::set_rights(State(app), actor, Path(member), Form(chosen)).await?;
    Ok(done())
}

pub async fn run(app: App, actor: Actor, name: &str, id: String, i: Input) -> AppResult<Value> {
    let state = State(app.clone());
    let list = |sql: &'static str, key: String| {
        let app = app.clone();
        async move {
            sqlx::query_scalar::<_, Value>(sql)
                .bind(key)
                .fetch_one(&app.pool)
                .await
        }
    };
    let own = actor.id.clone();
    Ok(match name {
        "user.session" => json!({
            "user": {"id": actor.id},
            "session": {"activeOrganizationId": actor.org_id},
        }),
        "user.getPermissions" => {
            let mut rights: serde_json::Map<String, Value> = RIGHTS
                .iter()
                .map(|(name, column, _)| (column.to_string(), actor.may(name).into()))
                .collect();
            rights.insert("role".into(), actor.role.as_str().into());
            rights.insert("isAdmin".into(), actor.is_admin().into());
            rights.insert("accessedProjects".into(), json!(actor.projects()));
            rights.insert("accessedEnvironments".into(), json!(actor.environments()));
            rights.insert("accessedServices".into(), json!(actor.services()));
            rights.into()
        }
        "user.one" => sqlx::query_scalar(
            r#"select to_jsonb(m) || jsonb_build_object('user', jsonb_build_object('id', u.id, 'email', u.email,
                 'firstName', u."firstName", 'lastName', u."lastName", 'twoFactorEnabled', u.two_factor_enabled))
               from member m join "user" u on u.id = m.user_id where u.id = $1 and m.organization_id = $2"#,
        )
        .bind(&id)
        .bind(&actor.org_id)
        .fetch_one(&app.pool)
        .await?,
        "user.update" => {
            let current = i.text("currentPassword");
            if i.has("firstName") || i.has("email") {
                let old: String =
                    sqlx::query_scalar(r#"select "firstName" from "user" where id = $1"#)
                        .bind(&actor.id)
                        .fetch_one(&app.pool)
                        .await?;
                let pick = |name: &str, old: &str| match i.has(name) {
                    true => i.text(name),
                    false => old.to_string(),
                };
                let input = form(json!({
                    "name": pick("firstName", &old), "email": pick("email", &actor.email), "password": current,
                }))?;
                let _ = account::update(State(app.clone()), actor.clone(), input).await?;
            }
            let new = i.text("password");
            if !new.is_empty() {
                let input = form(json!({"password": current, "new": new}))?;
                let _ = account::set_password(state, actor, input).await?;
            }
            done()
        }
        "user.listSessions" => account::sessions_json(&app, &actor).await?,
        "user.revokeSession" => {
            let _ = account::end_session(state, actor, form(json!({"id": id}))?).await?;
            done()
        }
        "user.listPasskeys" => {
            list(
                r#"select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'deviceType', device_type,
                     'createdAt', created_at) order by created_at), '[]') from passkey where user_id = $1"#,
                own,
            )
            .await?
        }
        "user.hasPassword" => {
            list(
                "select to_jsonb(exists (select 1 from account where user_id = $1 and provider_id = 'credential' and password <> ''))",
                own,
            )
            .await?
        }
        "user.getInvitations" => {
            list(
                "select coalesce(jsonb_agg(to_jsonb(i) || jsonb_build_object('organization', jsonb_build_object('id', o.id, 'name', o.name))), '[]')
                 from invitation i join organization o on o.id = i.organization_id
                 where i.email = $1 and i.status = 'pending' and i.expires_at > now() at time zone 'utc'",
                actor.email.to_lowercase(),
            )
            .await?
        }
        "user.assignPermissions" => return assign(app, actor, id, i).await,
        "user.createUserWithCredentials" => {
            let name = match i.text("name") {
                n if n.is_empty() => id.split('@').next().unwrap_or("").to_string(),
                n => n,
            };
            let input = form(json!({
                "name": name, "email": id, "password": i.text("password"), "role": i.text("role"),
            }))?;
            let _ = members::create(state, actor, input).await?;
            done()
        }
        "user.sendInvitation" => {
            let Some(origin) = notify::panel_url(&app).await? else {
                return bad(
                    "OpenDeploy has no domain yet, so the link would lead nowhere. Set one on the web server page of this server.",
                );
            };
            let channel = i.text("notificationId");
            members::mail_invitation(&app, &actor, &id, &channel, &origin)
                .await?
                .into()
        }
        "user.createApiKey" => {
            let seconds = i.number("expiresIn", 0)?;
            if seconds < 0 {
                return bad("expiresIn must be a number of seconds.");
            }
            let days = ((seconds.min(i64::MAX / 2) + 86_399) / 86_400).min(100_000);
            let Form(input) = form(json!({"name": id, "days": days}))?;
            json!({"key": api_keys::make(&app, &actor, &input).await?})
        }
        "user.deleteApiKey" => {
            let _ = api_keys::delete(state, actor, form(json!({"id": id}))?).await?;
            done()
        }
        "user.getBookmarkedTemplates" => json!(templates::bookmarks(&app, &actor).await?),
        "user.toggleTemplateBookmark" => {
            let _ = templates::bookmark(state, actor.clone(), Path(id.clone())).await?;
            let marked = templates::bookmarks(&app, &actor).await?.contains(&id);
            json!({"isBookmarked": marked})
        }
        "organization.create" => {
            let logo = icons::from_api(&i.text("logo"))?;
            let to = orgs::make(&app, &actor, &id).await?;
            let _ = icons::set_logo(&app, &actor, &to, logo).await?;
            json!({"id": to, "name": id.trim()})
        }
        "organization.one" => sqlx::query_scalar(
            "select to_jsonb(o) - 'metadata' from organization o join member m on m.organization_id = o.id
             where o.id = $1 and m.user_id = $2",
        )
        .bind(&id)
        .bind(&actor.id)
        .fetch_one(&app.pool)
        .await?,
        "organization.setDefault" => {
            orgs::set_default(&app, &actor.id, &id).await?;
            done()
        }
        "project.homeStats" => {
            let services = overview::json(&app, &actor, "services", "").await?;
            let services = services.as_array().cloned().unwrap_or_default();
            let count = |status: &str| services.iter().filter(|s| s["status"] == status).count();
            let projects: i64 = sqlx::query_scalar(
                r#"select count(*) from project where "organizationId" = $1 and ($2::text[] is null or "projectId" = any($2))"#,
            )
            .bind(&actor.org_id)
            .bind(actor.projects())
            .fetch_one(&app.pool)
            .await?;
            json!({
                "projects": projects, "services": services.len(),
                "status": {"running": count("running"), "error": count("error"), "idle": count("idle"), "done": count("done")},
            })
        }
        "project.allForPermissions" => members::places_json(&app, &actor).await?,
        "project.search" => search(&app, &actor, "project", &i).await?,
        "environment.search" => search(&app, &actor, "environment", &i).await?,
        name => {
            let view = name.strip_prefix("overview.").ok_or(AppError::NotFound)?;
            overview::json(&app, &actor, view, &id).await?
        }
    })
}
