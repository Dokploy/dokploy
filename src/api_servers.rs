//! API operations that look after a server, its Docker and its web server.

use axum::Form;
use axum::extract::{Path, State};
use serde_json::{Value, json};

use crate::access::Actor;
use crate::api::{Input, Operation, done, form, get, post, started};
use crate::error::{AppError, AppResult, bad};
use crate::util::{is_docker_name, is_image_ref, quote};
use crate::{
    App, checks, docker, health, jobs, monitor, networks, nodes, requests, servers, traefik,
};

const DOCKER: &str = "/servers/{id}/docker";
const CONTAINER: &str = "/servers/{id}/docker/container";
const CLEAN: &str = "/servers/{id}/docker/clean";
const NETWORKS: &str = "/servers/{id}/networks";
const NODES: &str = "/servers/{id}/nodes";
const REQUESTS: &str = "/servers/{id}/web/requests";
const FILTER: &str = "serverId host status hours page";

pub const OPERATIONS: &[Operation] = &[
    get(
        "docker.getServerHealth",
        "/servers/{id}/health",
        "serverId sinceHours",
        "Limits of a server: memory, disk, open files, addresses in networks, and errors of Docker",
    ),
    post(
        "docker.killContainer",
        CONTAINER,
        "containerId! serverId",
        "End a container at once",
    ),
    get(
        "docker.getContainersByAppNameMatch",
        DOCKER,
        "appName! serverId",
        "Containers of a service, by its appName",
    ),
    get(
        "docker.getContainersByAppLabel",
        DOCKER,
        "appName! serverId",
        "The same",
    ),
    get(
        "docker.getStackContainersByAppName",
        DOCKER,
        "appName! serverId",
        "Tasks of a stack in the whole Swarm",
    ),
    get(
        "docker.getServiceContainersByAppName",
        DOCKER,
        "appName! serverId",
        "Tasks of a Swarm service on all machines",
    ),
    get(
        "dockerDiskUsage.getDiskUsage",
        DOCKER,
        "serverId",
        "What Docker uses of the disk",
    ),
    get(
        "dockerDiskUsage.getBuildCache",
        DOCKER,
        "serverId",
        "Entries of the build cache",
    ),
    post(
        "dockerDiskUsage.pruneBuildCache",
        CLEAN,
        "serverId",
        "Delete the build cache",
    ),
    get(
        "dockerImage.getImageConfig",
        DOCKER,
        "imageId! serverId",
        "Details of an image",
    ),
    get(
        "dockerVolume.getVolumesSize",
        DOCKER,
        "serverId",
        "Volumes with their sizes",
    ),
    get(
        "dockerVolume.getVolumeConfig",
        DOCKER,
        "volumeName! serverId",
        "Details of a volume",
    ),
    get(
        "network.networksToSync",
        NETWORKS,
        "serverId",
        "Networks in Docker that OpenDeploy does not know",
    ),
    post(
        "network.import",
        NETWORKS,
        "names! serverId",
        "Add networks that exist in Docker to the list",
    ),
    get(
        "network.inspect",
        NETWORKS,
        "name! serverId",
        "What Docker says about a network",
    ),
    get(
        "cluster.addWorker",
        NODES,
        "serverId",
        "The command with which a machine joins the Swarm. It is secret",
    ),
    get(
        "cluster.addManager",
        NODES,
        "serverId",
        "The same for a manager",
    ),
    get(
        "swarm.getNodeInfo",
        NODES,
        "nodeId! serverId",
        "Details of a machine of the Swarm",
    ),
    get(
        "swarm.getNodeApps",
        NODES,
        "serverId",
        "Services of the Swarm",
    ),
    get(
        "swarm.getAppInfos",
        NODES,
        "appName! serverId",
        "Tasks of services. appName takes several names with commas between them",
    ),
    get(
        "swarm.getContainerStats",
        NODES,
        "serverId",
        "What each container uses now",
    ),
    post(
        "settings.cleanUnusedImages",
        CLEAN,
        "serverId",
        "Delete images that nothing uses. Older versions of applications are kept",
    ),
    post(
        "settings.cleanUnusedVolumes",
        CLEAN,
        "serverId",
        "Delete volumes that no container uses, with their data. Those of services in OpenDeploy are kept",
    ),
    post(
        "settings.cleanStoppedContainers",
        CLEAN,
        "serverId",
        "Delete stopped containers, except those of Compose services",
    ),
    post(
        "settings.cleanDockerBuilder",
        CLEAN,
        "serverId",
        "Delete the build cache",
    ),
    post(
        "settings.cleanDockerPrune",
        "/servers/{id}/docker/prune",
        "serverId",
        "Delete stopped containers, unused images and the build cache",
    ),
    post(
        "settings.cleanMonitoring",
        "/servers/{id}/monitoring",
        "serverId",
        "Delete measurements",
    ),
    post(
        "settings.updateDockerCleanup",
        "/servers/{id}/docker/nightly",
        "enableDockerCleanup! serverId",
        "Clean up every night or not",
    ),
    get(
        "settings.getDockerDiskUsage",
        DOCKER,
        "serverId",
        "What Docker uses of the disk",
    ),
    post(
        "settings.updateBuildsConcurrency",
        "/servers/{id}/builds",
        "buildsConcurrency!",
        "Builds at the same time on this server",
    ),
    post(
        "settings.cleanAllDeploymentQueue",
        "/jobs/{id}/stop",
        "",
        "Cancel all builds that wait for their turn",
    ),
    get(
        "settings.getWebServerSettings",
        "/servers/{id}/web",
        "",
        "Domain and settings of this OpenDeploy",
    ),
    post(
        "settings.assignDomainServer",
        "/panel-domain",
        "host!",
        "Offer OpenDeploy itself on a domain with HTTPS. An empty host removes it",
    ),
    get(
        "settings.readStatsLogs",
        REQUESTS,
        FILTER,
        "Requests to the web server, newest first",
    ),
    get(
        "settings.readStats",
        REQUESTS,
        FILTER,
        "Number of requests in each hour",
    ),
    get(
        "settings.haveActivateRequests",
        REQUESTS,
        "serverId",
        "Whether requests are logged",
    ),
    get(
        "settings.getLogCleanupStatus",
        REQUESTS,
        "",
        "When old requests are deleted, as a cron expression",
    ),
    get(
        "settings.checkGPUStatus",
        "/servers/{id}/security",
        "serverId",
        "NVIDIA cards and whether services can use them",
    ),
    get(
        "settings.checkInfrastructureHealth",
        "/servers/{id}/web",
        "serverId",
        "Whether the database, Docker and Traefik answer",
    ),
    get(
        "server.validate",
        "/servers/{id}/security",
        "serverId!",
        "What is installed on a server",
    ),
    get(
        "server.security",
        "/servers/{id}/security",
        "serverId!",
        "Security checks of a server",
    ),
    get(
        "server.getServerTime",
        "/servers/{id}/security",
        "serverId",
        "Clock and time zone of a server",
    ),
    get(
        "server.publicIp",
        "/servers/{id}/web",
        "",
        "Address of this server",
    ),
    get(
        "server.getServices",
        "/servers/{id}/web",
        "serverId",
        "Services on a server",
    ),
    get(
        "server.allForPermissions",
        "/members",
        "",
        "Names of all servers",
    ),
    get(
        "server.withSSHKey",
        "",
        "",
        "Servers on which services can run",
    ),
    get(
        "server.buildServers",
        "",
        "",
        "Servers that only build images",
    ),
    post(
        "server.setupWithLogs",
        "/servers/{id}/prepare",
        "serverId!",
        "Install what deployments need. Follow it with deployment.readLogs or in Activity",
    ),
    post(
        "server.setupMonitoring",
        "/servers/{id}/monitoring",
        "serverId! cpu memory disk",
        "Measure a server and warn above these percentages. 0 gives no warning",
    ),
    get(
        "server.getServerMetrics",
        "/servers/{id}/monitoring",
        "serverId hours",
        "Measurements of a server",
    ),
];

async fn rows(target: &crate::exec::Target, script: &str) -> AppResult<Value> {
    let text = target.root(script).await?.ok()?;
    let parsed = text.lines().filter_map(|l| serde_json::from_str(l).ok());
    Ok(parsed.collect::<Vec<Value>>().into())
}

/// Leaves out jobs that cannot be loaded, because they belong to other organizations.
/// Stops builds that have not begun yet, of one service or of all.
pub async fn cancel_waiting(app: &App, actor: &Actor, service: Option<&str>) -> AppResult<Value> {
    let own: Vec<String> = sqlx::query_scalar(
        r#"select substr("logPath", 5) from deployment
           where "logPath" like 'job:%' and status = 'running' and coalesce("applicationId", "composeId") = $1"#,
    )
    .bind(service)
    .fetch_all(&app.pool)
    .await?;
    let queues = app.builds.lock().unwrap().clone();
    let mut stopped = 0;
    for (server, queue) in queues {
        let running = jobs::builds_at_once(app, &server).await? as usize;
        for job in queue.into_iter().skip(running) {
            let wanted = service.is_none() || own.contains(&job);
            if wanted && jobs::load(app, actor, &job).await.is_ok() {
                let _ = jobs::stop(State(app.clone()), actor.clone(), Path(job)).await?;
                stopped += 1;
            }
        }
    }
    Ok(json!({"success": true, "stopped": stopped}))
}

async fn list(app: &App, actor: &Actor, builders: Option<bool>) -> AppResult<Value> {
    Ok(sqlx::query_scalar(
        r#"select coalesce(jsonb_agg(jsonb_build_object('serverId', "serverId", 'name', name, 'serverType', "serverType") order by name), '[]')
           from server where "organizationId" = $1 and ($2::bool is null or ("serverType" = 'build') = $2 and "sshKeyId" is not null)"#,
    )
    .bind(&actor.org_id)
    .bind(builders)
    .fetch_one(&app.pool)
    .await?)
}

pub async fn run(app: App, actor: Actor, name: &str, id: String, i: Input) -> AppResult<Value> {
    let state = State(app.clone());
    let server = i.server();
    match name {
        "server.allForPermissions" => return list(&app, &actor, None).await,
        "server.withSSHKey" => return list(&app, &actor, Some(false)).await,
        "server.buildServers" => return list(&app, &actor, Some(true)).await,
        "settings.cleanAllDeploymentQueue" => return cancel_waiting(&app, &actor, None).await,
        _ => {}
    }
    // Every other operation is about one server; opening it checks the organization.
    let (_, target) = servers::open(&app, &actor, &server).await?;
    let path = Path(server.clone());
    let rows = |script: String| {
        let target = &target;
        async move { rows(target, &script).await }
    };
    let clean = |what: &'static str| {
        let (state, actor, path) = (State(app.clone()), actor.clone(), Path(server.clone()));
        async move {
            let to = docker::clean(state, actor, path, form(json!({"what": what}))?).await?;
            Ok::<_, AppError>(started(to))
        }
    };
    let named = |name: &str| match is_docker_name(name) {
        true => Ok(quote(name)),
        false => bad("That is not a valid name."),
    };
    Ok(match name {
        "docker.getServerHealth" => {
            let hours = i.number("sinceHours", 24)?.clamp(1, 168) as u32;
            health::json(&app, &actor, &server, hours).await?
        }
        "docker.killContainer" => {
            let input = form(json!({"id": id, "action": "kill"}))?;
            started(docker::container(state, actor, path, input).await?)
        }
        "docker.getContainersByAppNameMatch" | "docker.getContainersByAppLabel" => {
            let app = named(&id)?;
            rows(format!(
                r#"for label in com.docker.swarm.service.name com.docker.compose.project com.docker.stack.namespace; do
  docker ps -a --no-trunc --filter label=$label={app} --format '{{{{json .}}}}'
done | sort -u"#
            ))
            .await?
        }
        "docker.getStackContainersByAppName" => {
            rows(format!("docker stack ps --no-trunc --format '{{{{json .}}}}' {}", named(&id)?)).await?
        }
        "docker.getServiceContainersByAppName" => {
            rows(format!("docker service ps --no-trunc --format '{{{{json .}}}}' {}", named(&id)?)).await?
        }
        "swarm.getAppInfos" => {
            let names = i.lines("appName");
            let names: AppResult<Vec<_>> = names
                .split([',', ' ', '\n'])
                .filter(|n| !n.is_empty())
                .map(named)
                .collect();
            rows(format!(
                "docker service ps --no-trunc --format '{{{{json .}}}}' {}",
                names?.join(" ")
            ))
            .await?
        }
        "dockerDiskUsage.getDiskUsage" | "settings.getDockerDiskUsage" => {
            rows("docker system df --format '{{json .}}'".into()).await?
        }
        "dockerDiskUsage.getBuildCache" => {
            let all = rows("docker system df -v --format '{{json .BuildCache}}'".into()).await?;
            all[0].clone()
        }
        "dockerVolume.getVolumesSize" => {
            let all = rows("docker system df -v --format '{{json .Volumes}}'".into()).await?;
            let sizes = all[0].as_array().into_iter().flatten();
            sizes
                .map(|v| json!({"name": v["Name"], "size": v["Size"], "links": v["Links"]}))
                .collect()
        }
        "dockerImage.getImageConfig" => {
            if !is_image_ref(&id) {
                return bad("That is not a valid image.");
            }
            rows(format!("docker image inspect --format '{{{{json .}}}}' {}", quote(&id))).await?[0].take()
        }
        "dockerVolume.getVolumeConfig" => {
            rows(format!("docker volume inspect --format '{{{{json .}}}}' {}", named(&id)?)).await?[0].take()
        }
        "network.inspect" => {
            rows(format!("docker network inspect --format '{{{{json .}}}}' {}", named(&id)?)).await?[0].take()
        }
        "network.networksToSync" => {
            networks::unknown(&app, &target, &actor.org_id, &server).await?.into()
        }
        "network.import" => {
            for name in i.lines("names").split_whitespace() {
                let input = form(json!({"name": name}))?;
                let _ = networks::import(state.clone(), actor.clone(), Path(server.clone()), input).await?;
            }
            done()
        }
        "cluster.addWorker" | "cluster.addManager" => {
            let (worker, manager, _, version) = nodes::join_commands(&target).await?;
            let command = if name.ends_with("Worker") { worker } else { manager };
            json!({"command": command, "version": version})
        }
        "swarm.getNodeInfo" => {
            rows(format!("docker node inspect --format '{{{{json .}}}}' {}", named(&id)?)).await?[0].take()
        }
        "swarm.getNodeApps" => rows("docker service ls --format '{{json .}}'".into()).await?,
        "swarm.getContainerStats" => {
            rows("docker stats --no-stream --format '{{json .}}'".into()).await?
        }
        "settings.cleanUnusedImages" => clean("images").await?,
        "settings.cleanUnusedVolumes" => clean("volumes").await?,
        "settings.cleanStoppedContainers" => clean("containers").await?,
        "settings.cleanDockerBuilder" | "dockerDiskUsage.pruneBuildCache" => clean("cache").await?,
        "settings.cleanDockerPrune" => started(docker::prune(state, actor, path).await?),
        "settings.cleanMonitoring" => {
            monitor::clear(&app, &server).await?;
            done()
        }
        "settings.updateDockerCleanup" => {
            let on = if i.flag("enableDockerCleanup") { "1" } else { "" };
            let _ = docker::set_nightly(state, actor, path, form(json!({"on": on}))?).await?;
            done()
        }
        "settings.updateBuildsConcurrency" => {
            let input = form(json!({"count": i.number("buildsConcurrency", 0)?}))?;
            let _ = servers::set_builds(state, actor, Path("local".into()), input).await?;
            done()
        }
        "settings.getWebServerSettings" => {
            sqlx::query_scalar(
                r#"select jsonb_build_object('serverIp', "serverIp", 'host', host, 'https', https, 'certificateType', "certificateType",
                     'enableDockerCleanup', "enableDockerCleanup", 'logCleanupCron', "logCleanupCron",
                     'remoteServersOnly', "remoteServersOnly", 'buildsConcurrency', "buildsConcurrency")
                   from "webServerSettings" limit 1"#,
            )
            .fetch_optional(&app.pool)
            .await?
            .unwrap_or_default()
        }
        "settings.assignDomainServer" => {
            let input = form(json!({"host": i.text("host")}))?;
            let _ = traefik::set_panel_domain(state, actor, input).await?;
            done()
        }
        "settings.readStats" | "settings.readStatsLogs" => {
            let Form(filter) = form(json!({
                "host": i.text("host"), "status": i.text("status"),
                "hours": i.number("hours", 24)?, "page": i.number("page", 0)?.max(0),
            }))?;
            let mut all = requests::json(&app, &actor, &server, filter).await?;
            match name {
                "settings.readStats" => all["hours"].take(),
                _ => json!({"totalCount": all["total"], "data": all["requests"]}),
            }
        }
        "settings.haveActivateRequests" => requests::is_logged(&target).await?.into(),
        "settings.getLogCleanupStatus" => {
            let cron: Option<Option<String>> =
                sqlx::query_scalar(r#"select "logCleanupCron" from "webServerSettings" limit 1"#)
                    .fetch_optional(&app.pool)
                    .await?;
            let cron = cron.flatten().filter(|c| !c.is_empty());
            json!({"enabled": cron.is_some(), "cronExpression": cron})
        }
        "settings.checkGPUStatus" => checks::json(&app, &actor, &server).await?["gpu"].take(),
        "server.security" => checks::json(&app, &actor, &server).await?["checks"].take(),
        "server.getServerTime" => {
            let all = checks::json(&app, &actor, &server).await?;
            json!({"time": all["time"], "timezone": all["timezone"]})
        }
        "settings.checkInfrastructureHealth" => {
            let database = sqlx::query("select 1").execute(&app.pool).await.is_ok();
            let docker = target.root("docker info >/dev/null").await?.ok().is_ok();
            let running = "docker inspect --format '{{.State.Running}}' dokploy-traefik";
            let web = target.root(running).await?.ok();
            let state = |ok: bool| json!({"status": if ok { "healthy" } else { "unhealthy" }});
            json!({
                "postgres": state(database), "docker": state(docker),
                "traefik": state(web.is_ok_and(|t| t.trim() == "true")),
            })
        }
        "server.validate" => {
            let text = target.root(servers::FACTS).await?.ok()?;
            let facts = text.lines().filter_map(|l| l.split_once('='));
            Value::Object(facts.map(|(k, v)| (k.to_string(), v.into())).collect())
        }
        "server.publicIp" => servers::address(&app, None).await?.into(),
        "server.getServices" => {
            sqlx::query_scalar(sqlx::AssertSqlSafe(format!(
                r#"with svc as ({}) select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'type', kind, 'appName', "appName") order by name), '[]')
                   from svc where coalesce("serverId", 'local') = $1 and "organizationId" = $2"#,
                crate::runs::SERVICES
            )))
            .bind(&server)
            .bind(&actor.org_id)
            .fetch_one(&app.pool)
            .await?
        }
        "server.setupWithLogs" => started(servers::api_prepare(&app, &actor, &server).await?),
        "server.setupMonitoring" => {
            let limit = |name: &str| i.number(name, 0);
            let input = json!({"cpu": limit("cpu")?, "memory": limit("memory")?, "disk": limit("disk")?});
            let _ = monitor::save_limits(state, actor, path, form(input)?).await?;
            done()
        }
        "server.getServerMetrics" => {
            monitor::json(&app, &server, None, i.number("hours", 24)?.clamp(1, 720) as i32).await?
        }
        _ => return Err(AppError::NotFound),
    })
}
