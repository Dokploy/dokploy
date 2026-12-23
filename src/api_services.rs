//! API operations on what surrounds services: templates, backup files, deployments and connection tests.

use axum::extract::{Path, State};
use serde_json::{Value, json};
use sqlx::AssertSqlSafe;

use crate::access::Actor;
use crate::api::{Input, Operation, done, form, get, last_part, post, started};
use crate::error::{AppError, AppResult, bad};
use crate::runs::SERVICES;
use crate::util::{is_docker_name, quote};
use crate::{
    App, api, api_servers, apps, backups, certs, compose, databases, domains, jobs, keys, monitor,
    notify, registries, servers, storage, swarm, templates, traefik, volumes,
};

const TEMPLATES: &str = "/templates";
const STORAGE: &str = "/storage/{id}";

pub const OPERATIONS: &[Operation] = &[
    post(
        "sshKey.update",
        "/ssh-keys/{id}",
        "sshKeyId! name!",
        "Rename an SSH key",
    ),
    get(
        "sshKey.allForApps",
        "/ssh-keys",
        "",
        "Names of the SSH keys",
    ),
    post(
        "certificates.update",
        "/certificates/{id}",
        "certificateId! name! certificateData! privateKey!",
        "Replace a certificate",
    ),
    post(
        "registry.testRegistry",
        "/registries",
        "username! password! registryUrl serverId",
        "Try to sign in to a registry without saving it",
    ),
    post(
        "registry.testRegistryById",
        "/registries",
        "registryId! serverId",
        "Try to sign in to a saved registry",
    ),
    post(
        "destination.testConnection",
        STORAGE,
        "destinationId! serverId",
        "Write, read and delete a file in a saved backup storage",
    ),
    post(
        "notification.test",
        "/notifications/new/{kind}",
        "notificationId name webhookUrl channel username password smtpServer smtpPort fromAddress toAddresses botToken chatId \
         messageThreadId serverUrl appToken priority topic accessToken userKey apiToken retry expire apiKey endpoint headers",
        "Send a test message, such as notification.testSlackConnection. With notificationId, saved values fill the gaps",
    ),
    get(
        "notification.getEmailProviders",
        "/notifications",
        "",
        "Channels that can send invitations",
    ),
    get(
        "backup.listBackupFiles",
        STORAGE,
        "destinationId! search serverId",
        "Files in a backup storage below the folder in search",
    ),
    get(
        "backup.listBackupFilesByBackupId",
        "/backups/{id}/restore",
        "backupId!",
        "Files that a backup has written",
    ),
    post(
        "backup.getDownloadUrl",
        "/backups/{id}/restore",
        "backupId! fileName!",
        "An address that serves the file for 15 minutes",
    ),
    post(
        "backup.restoreBackupWithLogs",
        "/backups/{id}/restore",
        "backupId! databaseName! fileName backupFile",
        "Restore a file of this backup (fileName) or another one in its storage (backupFile). Current data is replaced",
    ),
    post(
        "volumeBackups.restoreVolumeBackupWithLogs",
        "/volume-backups/{id}/restore",
        "volumeBackupId! fileName backupFile",
        "The same for a volume",
    ),
    post(
        "application.deployNginxQuickstart",
        "/applications",
        "environmentId! serverId",
        "Create and deploy a small example with a test address",
    ),
    post(
        "application.reload",
        "/applications/{id}/restart",
        "applicationId! appName",
        "Restart the containers",
    ),
    post(
        "compose.restart",
        "/compose/{id}/restart",
        "composeId!",
        "Restart the containers. Only in this version",
    ),
    post(
        "DB.reload",
        "/databases/{kind}/{id}/restart",
        "DBId! appName",
        "Restart the container",
    ),
    get(
        "application.readAppMonitoring",
        "/applications/{id}/monitoring",
        "applicationId! hours",
        "Measurements of an application",
    ),
    get(
        "compose.loadServices",
        "",
        "composeId!",
        "Names of the services in the Compose file",
    ),
    get(
        "compose.loadMountsByService",
        "",
        "composeId! serviceName!",
        "Volumes of one service in the Compose file",
    ),
    get(
        "compose.getConvertedCompose",
        "",
        "composeId!",
        "The Compose file as it will be deployed. added holds the second file, if there is one",
    ),
    get(
        "compose.readLogs",
        "",
        "composeId! containerId! tail",
        "The newest log lines of a container",
    ),
    post(
        "compose.randomizeCompose",
        "/compose/{id}/isolation",
        "composeId! suffix",
        "Put a suffix on all names",
    ),
    post(
        "compose.isolatedDeployment",
        "/compose/{id}/isolation",
        "composeId! suffix",
        "Give the service a network of its own",
    ),
    get(
        "compose.getDefaultCommand",
        "",
        "composeId!",
        "The command that a deployment runs",
    ),
    post(
        "compose.cleanQueues",
        "/compose/{id}/stop",
        "composeId!",
        "Stop builds of this service that still wait",
    ),
    post(
        "application.cleanQueues",
        "/applications/{id}/stop",
        "applicationId!",
        "Stop builds of this application that still wait",
    ),
    get(
        "settings.getTraefikOverview",
        "/servers/{id}/web",
        "serverId",
        "State and version of Traefik",
    ),
    post(
        "settings.updateTraefik",
        "/servers/{id}/web",
        "serverId",
        "Update Traefik. Websites on the server are offline for some seconds",
    ),
    get(
        "settings.getOpenApiDocument",
        "/account",
        "",
        "This list as an OpenAPI document",
    ),
    get("compose.templates", TEMPLATES, "", "All templates"),
    get("compose.getTags", TEMPLATES, "", "Tags of the templates"),
    post(
        "compose.deployTemplate",
        "/templates/{id}",
        "environmentId! id! serverId",
        "Create a Compose service from a template. Deploy it with compose.deploy",
    ),
    post(
        "compose.previewTemplate",
        TEMPLATES,
        "appName! base64! serverId",
        "What an exported template would create",
    ),
    post(
        "compose.processTemplate",
        "/compose/{id}/import",
        "composeId! base64!",
        "The same for a service",
    ),
    post(
        "compose.import",
        "/compose/{id}/import",
        "composeId! base64!",
        "Replace a Compose service with an exported template",
    ),
    get(
        "deployment.allCentralized",
        "",
        "",
        "The newest 200 deployments of all services",
    ),
    get(
        "deployment.allByServer",
        "/servers/{id}/services",
        "serverId!",
        "Deployments on a server",
    ),
    get(
        "deployment.allByType",
        "",
        "id! type!",
        "type is application, compose, server, schedule, previewDeployment, backup or volumeBackup",
    ),
    get("deployment.queueList", "", "", "Builds that run or wait"),
    post(
        "deployment.removeDeployment",
        "",
        "deploymentId!",
        "Delete an entry of the history with its log",
    ),
    post(
        "domain.generateDomain",
        "/applications",
        "appName! serverId",
        "A free test address",
    ),
    get(
        "domain.canGenerateTraefikMeDomains",
        "",
        "serverId",
        "The address of the server, or nothing if test addresses are not possible",
    ),
    post(
        "domain.validateDomain",
        "",
        "domain! serverIp",
        "Where a domain leads",
    ),
    get(
        "mounts.allNamedByApplicationId",
        "/applications/{id}",
        "applicationId!",
        "Volumes that a running application uses",
    ),
];

/// Deployments that the caller may see. `$1` to `$3` are the organization, the visible services and the ID.
async fn deployments(app: &App, actor: &Actor, filter: &str, id: &str) -> AppResult<Value> {
    let sql = format!(
        r#"with svc as ({SERVICES}), found as (
             select d.*, svc.id as service, svc.kind, svc.name as service_name
             from deployment d
             left join backup b on b."backupId" = d."backupId"
             left join volume_backup v on v."volumeBackupId" = d."volumeBackupId"
             left join schedule s on s."scheduleId" = d."scheduleId"
             left join preview_deployments p on p."previewDeploymentId" = d."previewDeploymentId"
             left join server m on m."serverId" = coalesce(s."serverId", d."serverId")
             left join svc on svc.id = coalesce(d."applicationId", d."composeId", p."applicationId",
               b."composeId", b."postgresId", b."mysqlId", b."mariadbId", b."mongoId", b."libsqlId",
               v."applicationId", v."composeId", v."postgresId", v."mysqlId", v."mariadbId", v."mongoId", v."redisId", v."libsqlId",
               s."applicationId", s."composeId")
             where case when svc.id is null then $2::text[] is null and coalesce(s."organizationId", m."organizationId") = $1
                        else svc."organizationId" = $1 and ($2::text[] is null or svc.id = any($2)) end
               and ({filter}) and $3::text is not null
             order by d."createdAt" desc limit 200)
           select coalesce(jsonb_agg(jsonb_build_object('deploymentId', "deploymentId", 'title', title, 'description', description,
               'status', status, 'createdAt', "createdAt", 'startedAt', "startedAt", 'finishedAt', "finishedAt",
               'errorMessage', "errorMessage", 'serverId', "serverId", 'serviceId', service, 'serviceType', kind, 'serviceName', service_name,
               'jobId', substring("logPath" from '^job:(.*)$')) order by "createdAt" desc), '[]') from found"#
    );
    Ok(sqlx::query_scalar(AssertSqlSafe(sql))
        .bind(&actor.org_id)
        .bind(actor.services())
        .bind(id)
        .fetch_one(&app.pool)
        .await?)
}

async fn queue(app: &App, actor: &Actor) -> AppResult<Value> {
    let queues = app.builds.lock().unwrap().clone();
    let mut list = Vec::new();
    for (server, jobs) in queues {
        let room = jobs::builds_at_once(app, &server).await? as usize;
        for (place, job) in jobs.iter().enumerate() {
            if let Ok(found) = jobs::load(app, actor, job).await {
                let state = if place < room { "active" } else { "waiting" };
                list.push(
                    json!({"jobId": job, "title": found.title, "serverId": server, "state": state}),
                );
            }
        }
    }
    Ok(list.into())
}

async fn preview(app: &App, server: Option<&str>, name: &str, i: &Input) -> AppResult<Value> {
    let exported = templates::decode(&i.text("base64"))?;
    let filled = exported.fill(app, server, name).await?;
    Ok(json!({"compose": exported.compose, "template": filled}))
}

async fn quickstart(app: App, actor: Actor, environment: &str, server: &str) -> AppResult<Value> {
    let state = || State(app.clone());
    let input = json!({"name": "Hello World", "server": server, "environment": environment, "source": "docker"});
    let to = apps::create(state(), actor.clone(), form(input)?).await?;
    let id = last_part(&to);
    // A member gets the right to the new service only now.
    let actor = api::fresh(&app, actor).await?;
    let image =
        json!({"image": "nginxdemos/hello", "registry": "", "username": "", "password": ""});
    let _ = apps::save_docker(state(), actor.clone(), Path(id.clone()), form(image)?).await?;
    let domain = json!({"host": "", "port": 80, "https": "off", "path": "/", "internal": "/"});
    let _ = domains::create(state(), actor.clone(), Path(id.clone()), form(domain)?).await?;
    let to = apps::deploy(state(), actor, Path(id.clone())).await?;
    let host: String =
        sqlx::query_scalar(r#"select host from domain where "applicationId" = $1 limit 1"#)
            .bind(&id)
            .fetch_one(&app.pool)
            .await?;
    let mut answer = started(to);
    answer["applicationId"] = id.into();
    answer["domain"] = host.into();
    Ok(answer)
}

fn yaml(text: &str) -> AppResult<serde_yaml_ng::Value> {
    let mut file: serde_yaml_ng::Value = serde_yaml_ng::from_str(text)
        .map_err(|e| AppError::BadRequest(format!("The Compose file is not valid: {e}")))?;
    file.apply_merge()
        .map_err(|e| AppError::BadRequest(format!("The Compose file is not valid: {e}")))?;
    Ok(file)
}

pub async fn run(
    app: App,
    actor: Actor,
    name: &str,
    table: &'static str,
    id: String,
    i: Input,
) -> AppResult<Value> {
    let state = State(app.clone());
    let server = i.server();
    let remote = Some(server.as_str()).filter(|s| *s != "local");
    let path = Path(id.clone());
    let (area, action) = name.split_once('.').expect("names have two parts");
    if area == "compose" && i.has("composeId") {
        let s = compose::load(&app, &actor, &id).await?;
        return of_compose(app, actor, action, s, i).await;
    }
    Ok(match name {
        "sshKey.update" => {
            let _ = keys::rename(state, actor, path, form(json!({"name": i.text("name")}))?).await?;
            done()
        }
        "sshKey.allForApps" => {
            sqlx::query_scalar(
                r#"select coalesce(jsonb_agg(jsonb_build_object('sshKeyId', "sshKeyId", 'name', name) order by name), '[]')
                   from opendeploy.shared_ssh_keys where "organizationId" = $1"#,
            )
            .bind(&actor.org_id)
            .fetch_one(&app.pool)
            .await?
        }
        "certificates.update" => {
            let input = json!({"name": i.text("name"), "chain": i.text("certificateData"), "key": i.text("privateKey")});
            let _ = certs::replace(state, actor, path, form(input)?).await?;
            done()
        }
        "registry.testRegistry" | "registry.testRegistryById" => {
            let auth = if name.ends_with("ById") {
                registries::Registry::load(&app, &actor.org_id, &id).await?.auth
            } else {
                registries::typed(&i.text("registryUrl"), &id, &i.text("password"))?
            };
            let (_, target) = servers::open(&app, &actor, &server).await?;
            registries::test(&target, &auth).await?;
            done()
        }
        "destination.testConnection" => {
            let _ = storage::test(state, actor, path, form(json!({"server": server}))?).await?;
            done()
        }
        "notification.test" => {
            let saved = i.text("notificationId");
            let saved = Some(saved.as_str()).filter(|s| !s.is_empty());
            notify::test_input(&app, &actor, table, saved, &i).await?;
            done()
        }
        "notification.getEmailProviders" => {
            let found = notify::mailers(&app, &actor.org_id).await?.into_iter();
            found
                .map(|(id, name)| json!({"notificationId": id, "name": name}))
                .collect()
        }
        "backup.listBackupFiles" => {
            let saved = storage::load(&app, &actor, &id).await?;
            let (_, target) = servers::open(&app, &actor, &server).await?;
            let folder = i.text("search");
            let folder = folder.trim().trim_matches('/');
            if !folder.is_empty() && !storage::is_key(folder) {
                return bad("The folder is not valid.");
            }
            files(storage::files(&target, &saved, folder, "*").await?)
        }
        "backup.listBackupFilesByBackupId" => files(backups::stored(&app, &actor, &id).await?),
        "backup.getDownloadUrl" => {
            json!({"url": backups::link(&app, &actor, &id, &i.text("fileName")).await?})
        }
        "backup.restoreBackupWithLogs" => {
            let input = json!({
                "file": i.text("fileName"), "other": i.text("backupFile"), "database": i.text("databaseName"),
            });
            started(backups::restore(state, actor, path, form(input)?).await?)
        }
        "volumeBackups.restoreVolumeBackupWithLogs" => {
            let input = json!({"file": i.text("fileName"), "other": i.text("backupFile")});
            started(volumes::restore(state, actor, path, form(input)?).await?)
        }
        "application.deployNginxQuickstart" => quickstart(app, actor, &id, &server).await?,
        "application.reload" => started(apps::restart(state, actor, path).await?),
        "DB.reload" => {
            started(databases::restart(state, actor, Path((table.into(), id))).await?)
        }
        "application.readAppMonitoring" => {
            let s = apps::load(&app, &actor, &id).await?;
            let hours = i.number("hours", 24)?.clamp(1, 720) as i32;
            monitor::json(&app, s.server_id(), Some(s.app_name()?), hours).await?
        }
        "application.cleanQueues" => {
            swarm::load(&app, &actor, "application", &id).await?;
            api_servers::cancel_waiting(&app, &actor, Some(&id)).await?
        }
        "settings.getTraefikOverview" => {
            let (_, target) = servers::open(&app, &actor, &server).await?;
            traefik::json(&target).await?
        }
        "settings.updateTraefik" => started(traefik::renew(state, actor, Path(server)).await?),
        "settings.getOpenApiDocument" => api::document(),
        "compose.templates" => json!(templates::entries().await?),
        "compose.getTags" => {
            let all = templates::entries().await?;
            let tags: std::collections::BTreeSet<_> = all.into_iter().flat_map(|e| e.tags).collect();
            json!(tags)
        }
        "compose.deployTemplate" => {
            let input = json!({"server": server, "environment": i.text("environmentId")});
            let to = templates::create(state, actor, Path(i.text("id")), form(input)?).await?;
            json!({"composeId": last_part(&to)})
        }
        "compose.previewTemplate" => {
            servers::check(&app, &actor, &server).await?;
            if !is_docker_name(&id) {
                return bad("appName may contain letters, digits, dots, dashes and underscores.");
            }
            preview(&app, remote, &id, &i).await?
        }
        "deployment.allCentralized" => deployments(&app, &actor, "svc.id is not null", "").await?,
        "deployment.allByServer" => {
            servers::open(&app, &actor, &id).await?;
            deployments(&app, &actor, r#"d."serverId" = $3"#, &id).await?
        }
        "deployment.allByType" => {
            let filter = match i.text("type").as_str() {
                "application" => r#"d."applicationId" = $3"#,
                "compose" => r#"d."composeId" = $3"#,
                "server" => r#"d."serverId" = $3"#,
                "schedule" => r#"d."scheduleId" = $3"#,
                "previewDeployment" => r#"d."previewDeploymentId" = $3"#,
                "backup" => r#"d."backupId" = $3"#,
                "volumeBackup" => r#"d."volumeBackupId" = $3"#,
                _ => return bad("This type is not known."),
            };
            deployments(&app, &actor, filter, &id).await?
        }
        "deployment.queueList" => queue(&app, &actor).await?,
        "deployment.removeDeployment" => {
            let found = deployments(&app, &actor, r#"d."deploymentId" = $3"#, &id).await?;
            let found = found.get(0).ok_or(AppError::NotFound)?;
            if found["status"] == "running" {
                return bad("This deployment is still running. Stop it first.");
            }
            sqlx::query(r#"delete from deployment where "deploymentId" = $1"#)
                .bind(&id)
                .execute(&app.pool)
                .await?;
            sqlx::query("delete from opendeploy.job where id = $1")
                .bind(found["jobId"].as_str())
                .execute(&app.pool)
                .await?;
            done()
        }
        "domain.generateDomain" => {
            servers::check(&app, &actor, &server).await?;
            domains::test_host(&app, &id, remote).await?.into()
        }
        "domain.canGenerateTraefikMeDomains" => {
            servers::check(&app, &actor, &server).await?;
            servers::address(&app, remote).await?.unwrap_or_default().into()
        }
        "domain.validateDomain" => {
            let host = id.trim_start_matches("https://").trim_start_matches("http://");
            let host = host.split('/').next().unwrap_or("");
            let Some(host) = traefik::ascii_host(host) else {
                return bad("Enter a domain such as shop.example.com.");
            };
            let ip = i.text("serverIp");
            domains::look_up(&host, Some(ip.as_str()).filter(|ip| !ip.is_empty())).await
        }
        "mounts.allNamedByApplicationId" => {
            let s = swarm::load(&app, &actor, "application", &id).await?;
            let mounts = s.mounts.iter().filter(|m| m["type"] == "volume");
            mounts.cloned().collect()
        }
        _ => return Err(AppError::NotFound),
    })
}

fn files(found: Vec<(String, String, String)>) -> Value {
    found
        .into_iter()
        .map(|(time, size, name)| json!({"name": name, "size": size, "modifiedAt": time}))
        .collect()
}

async fn of_compose(
    app: App,
    actor: Actor,
    action: &str,
    s: swarm::Service,
    i: Input,
) -> AppResult<Value> {
    let state = State(app.clone());
    let path = Path(s.id.clone());
    // Domains use the names that the services have after the deployment.
    let ending = if s.flag("randomize") && !s.flag("isolatedDeployment") {
        format!("-{}", s.text("suffix"))
    } else {
        String::new()
    };
    Ok(match action {
        "restart" => started(compose::restart(state, actor, path).await?),
        "loadServices" => {
            let file = yaml(&compose::current_file(&app, &actor, &s).await?)?;
            let names = file["services"].as_mapping().into_iter().flatten();
            names
                .filter_map(|(name, _)| name.as_str())
                .map(|name| Value::from(format!("{name}{ending}")))
                .collect()
        }
        "loadMountsByService" => {
            let file = yaml(&compose::current_file(&app, &actor, &s).await?)?;
            let name = i.text("serviceName");
            let service = &file["services"][name.strip_suffix(&ending).unwrap_or(&name)];
            if service.is_null() {
                return bad("The Compose file has no such service.");
            }
            json!(
                service["volumes"]
                    .as_sequence()
                    .cloned()
                    .unwrap_or_default()
            )
        }
        "getConvertedCompose" => {
            let (file, added) = compose::result(&app, &actor, &s).await?;
            json!({"file": file, "added": added})
        }
        "getDefaultCommand" => compose::deploy_command(&s)?.into(),
        "cleanQueues" => api_servers::cancel_waiting(&app, &actor, Some(&s.id)).await?,
        "readLogs" => {
            let (_, target) = servers::open(&app, &actor, s.server_id()).await?;
            let wanted = i.text("containerId");
            let found = compose::containers(&target, &s).await?;
            let own = found
                .iter()
                .find(|c| wanted.len() >= 12 && wanted.starts_with(&c[0]) || c[1] == wanted);
            let own = own.ok_or(AppError::NotFound)?;
            let tail = i.number("tail", 100)?.clamp(1, 10_000);
            let script = format!("docker logs --tail {tail} {} 2>&1", quote(&own[0]));
            target.root(&script).await?.ok()?.into()
        }
        "randomizeCompose" | "isolatedDeployment" => {
            let mode = if action == "randomizeCompose" {
                "suffix"
            } else {
                "isolated"
            };
            let mut input =
                json!({"mode": mode, "suffix": i.text("suffix"), "command": s.text("command")});
            if s.flag("isolatedDeploymentsVolume") {
                input["volumes"] = "yes".into();
            }
            let _ = compose::save_isolation(state, actor.clone(), path, form(input)?).await?;
            let s = compose::load(&app, &actor, &s.id).await?;
            let suffix = s.text("suffix");
            // The setting is saved by now, so a domain that still has the old service name is no failure.
            match compose::result(&app, &actor, &s).await {
                Ok((file, added)) => json!({"suffix": suffix, "file": file, "added": added}),
                Err(AppError::BadRequest(problem)) => json!({"suffix": suffix, "problem": problem}),
                Err(e) => return Err(e),
            }
        }
        "processTemplate" => preview(&app, s.row["serverId"].as_str(), s.app_name()?, &i).await?,
        "import" => {
            let input = form(json!({"template": i.text("base64")}))?;
            let _ = templates::replace(state, actor, path, input).await?;
            done()
        }
        _ => return Err(AppError::NotFound),
    })
}
