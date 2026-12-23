//! API operations on what belongs to services and on what an organization shares between them.

use axum::Form;
use axum::extract::{Path, State};
use serde::de::DeserializeOwned;
use serde_json::{Value, json};
use sqlx::AssertSqlSafe;

use crate::access::Actor;
use crate::api::{Input, Operation, done, form, get, one, post, started};
use crate::error::{AppError, AppResult, bad};
use crate::runs::table as service_table;
use crate::util::{is_docker_name, quote};
use crate::{
    App, ai, api_people, api_servers, api_services, apps, backups, certs, checks, compose, copies,
    databases, dns, docker, domains, files, git, icons, jobs, keys, members, mounts, networks,
    nodes, notify, orgs, patches, previews, registries, requests, schedules, self_backup, servers,
    storage, swarm, tags, telemetry, traefik, transfer, update, vaults, volumes, web_files,
};

/// An empty route means that the operation checks the rights itself, once it knows the service.
pub const OPERATIONS: &[Operation] = &[
    get("port.one", "", "portId!", "One published port"),
    post(
        "port.create",
        "/applications/{id}/ports",
        "applicationId! publishedPort! targetPort! protocol publishMode",
        "Publish a port. protocol is tcp or udp, publishMode is host or ingress",
    ),
    post(
        "port.update",
        "",
        "portId! publishedPort targetPort protocol publishMode",
        "Change a port",
    ),
    post("port.delete", "", "portId!", "Remove a port"),
    get("redirects.one", "", "redirectId!", "One redirect"),
    post(
        "redirects.create",
        "/applications/{id}/redirects",
        "applicationId! regex! replacement! permanent",
        "Add a redirect",
    ),
    post(
        "redirects.update",
        "",
        "redirectId! regex replacement permanent",
        "Change a redirect",
    ),
    post("redirects.delete", "", "redirectId!", "Remove a redirect"),
    get(
        "security.one",
        "",
        "securityId!",
        "One user of the password protection, without the password",
    ),
    post(
        "security.create",
        "/applications/{id}/users",
        "applicationId! username! password!",
        "Ask visitors for a password",
    ),
    post(
        "security.update",
        "",
        "securityId! username password",
        "Change a user or the password",
    ),
    post("security.delete", "", "securityId!", "Remove a user"),
    get("mounts.one", "", "mountId!", "One volume, folder or file"),
    get(
        "mounts.listByServiceId",
        "",
        "serviceId! serviceType",
        "Storage of a service",
    ),
    post(
        "mounts.create",
        "",
        "serviceId! serviceType type! mountPath volumeName hostPath filePath content",
        "Add storage. type is volume, bind or file",
    ),
    post(
        "mounts.update",
        "",
        "mountId! type mountPath volumeName hostPath filePath content",
        "Change storage",
    ),
    post("mounts.remove", "", "mountId!", "Detach storage"),
    get("domain.one", "", "domainId!", "One domain"),
    post(
        "domain.update",
        "",
        "domainId! host serviceName port https certificateType path internalPath stripPath",
        "Change a domain",
    ),
    post(
        "domain.toggleEnable",
        "",
        "domainId!",
        "Turn a domain off or on",
    ),
    get(
        "previewDeployment.all",
        "/applications/{id}/previews",
        "applicationId!",
        "Previews of an application",
    ),
    get(
        "previewDeployment.one",
        "",
        "previewDeploymentId!",
        "One preview",
    ),
    post(
        "previewDeployment.redeploy",
        "",
        "previewDeploymentId!",
        "Deploy a preview again",
    ),
    post(
        "previewDeployment.delete",
        "",
        "previewDeploymentId!",
        "Delete a preview",
    ),
    post(
        "application.rollback",
        "/applications/{id}/rollback",
        "applicationId! deploymentId!",
        "Go back to an earlier deployment. Only in this version",
    ),
    post(
        "application.move",
        "/applications/{id}/rename",
        "applicationId! targetEnvironmentId!",
        "Move to another environment",
    ),
    post(
        "application.clearDeployments",
        "/applications/{id}/history/delete",
        "applicationId!",
        "Forget finished deployments",
    ),
    post(
        "application.cancelDeployment",
        "/applications/{id}/stop",
        "applicationId!",
        "Stop the running deployment",
    ),
    post(
        "application.killBuild",
        "/applications/{id}/stop",
        "applicationId!",
        "The same as cancelDeployment",
    ),
    post(
        "compose.move",
        "/compose/{id}/rename",
        "composeId! targetEnvironmentId!",
        "Move to another environment",
    ),
    post(
        "compose.clearDeployments",
        "/compose/{id}/history/delete",
        "composeId!",
        "Forget finished deployments",
    ),
    post(
        "compose.cancelDeployment",
        "/compose/{id}/stop",
        "composeId!",
        "Stop the running deployment",
    ),
    post(
        "compose.killBuild",
        "/compose/{id}/stop",
        "composeId!",
        "The same as cancelDeployment",
    ),
    post(
        "DB.update",
        "/databases/{kind}/{id}/rename",
        "DBId! name description dockerImage memoryLimit memoryReservation cpuLimit cpuReservation command args networkIds detachDokployNetwork healthCheckSwarm restartPolicySwarm stopGracePeriodSwarm updateConfigSwarm rollbackConfigSwarm modeSwarm placementSwarm endpointSpecSwarm networkSwarm labelsSwarm ulimitsSwarm",
        "Change a database. Everything but the name takes effect with the next deployment",
    ),
    post(
        "DB.move",
        "/databases/{kind}/{id}/rename",
        "DBId! targetEnvironmentId!",
        "Move to another environment",
    ),
    post(
        "DB.rebuild",
        "/databases/{kind}/{id}/rebuild",
        "DBId!",
        "Delete all data and start again empty",
    ),
    post(
        "DB.changePassword",
        "/databases/{kind}/{id}/password",
        "DBId! password! type",
        "Change the password. type is user or root",
    ),
    post(
        "transfer.start",
        "",
        "serviceId! serviceType! targetServerId keep remove",
        "Move a service with its data to another server. Without targetServerId that is the machine OpenDeploy runs on",
    ),
    post(
        "deployment.killProcess",
        "",
        "deploymentId!",
        "Stop a running deployment",
    ),
    get(
        "deployment.readLogs",
        "",
        "deploymentId! tail",
        "The newest log lines of a deployment",
    ),
    post(
        "project.duplicate",
        "/projects/{id}/copy",
        "projectId! name!",
        "Copy a project with its services",
    ),
    post(
        "environment.duplicate",
        "",
        "environmentId! name!",
        "Copy an environment with its services",
    ),
    get("registry.all", "/registries", "", "Image registries"),
    get("registry.one", "/registries", "registryId!", "One registry"),
    post(
        "registry.create",
        "/registries",
        "registryName! registryUrl username! password! imagePrefix registryType",
        "Add a registry",
    ),
    post(
        "registry.update",
        "/registries/{id}",
        "registryId! registryName registryUrl username password imagePrefix",
        "Change a registry",
    ),
    post(
        "registry.remove",
        "/registries/{id}/delete",
        "registryId!",
        "Remove a registry",
    ),
    get(
        "destination.all",
        "/storage",
        "",
        "S3 storage for backups, without the secret keys",
    ),
    get(
        "destination.one",
        "/storage",
        "destinationId!",
        "One storage",
    ),
    post(
        "destination.create",
        "/storage",
        "name! provider endpoint! region bucket! accessKey! secretAccessKey! additionalFlags",
        "Add a storage",
    ),
    post(
        "destination.update",
        "/storage/{id}",
        "destinationId! name provider endpoint region bucket accessKey secretAccessKey additionalFlags",
        "Change a storage",
    ),
    post(
        "destination.remove",
        "/storage/{id}/delete",
        "destinationId!",
        "Remove a storage",
    ),
    get(
        "sshKey.all",
        "/ssh-keys",
        "",
        "SSH keys, without the private parts",
    ),
    get("sshKey.one", "/ssh-keys", "sshKeyId!", "One SSH key"),
    post(
        "sshKey.create",
        "/ssh-keys",
        "name! privateKey",
        "Add an SSH key. Without privateKey a new one is made",
    ),
    post(
        "sshKey.remove",
        "/ssh-keys/{id}/delete",
        "sshKeyId!",
        "Remove an SSH key",
    ),
    get(
        "certificates.all",
        "/certificates",
        "",
        "Own certificates, without the private keys",
    ),
    get(
        "certificates.one",
        "/certificates",
        "certificateId!",
        "One certificate",
    ),
    post(
        "certificates.create",
        "/certificates",
        "name! certificateData! privateKey! serverId",
        "Add a certificate",
    ),
    post(
        "certificates.remove",
        "/certificates/{id}/delete",
        "certificateId!",
        "Remove a certificate",
    ),
    get("tag.all", "/tags", "", "Tags of projects"),
    get("tag.one", "/tags", "tagId!", "One tag"),
    post("tag.create", "/tags", "name! color", "Add a tag"),
    post(
        "tag.update",
        "/tags/{id}",
        "tagId! name color",
        "Change a tag",
    ),
    post("tag.remove", "/tags/{id}/delete", "tagId!", "Remove a tag"),
    post(
        "tag.bulkAssign",
        "/projects/{id}/tags",
        "projectId! tagIds",
        "Replace the tags of a project",
    ),
    post(
        "tag.assignToProject",
        "/projects/{id}/tags",
        "projectId! tagId!",
        "Add a tag to a project",
    ),
    post(
        "tag.removeFromProject",
        "/projects/{id}/tags",
        "projectId! tagId!",
        "Take a tag from a project",
    ),
    get(
        "notification.all",
        "/notifications",
        "",
        "Notification channels, without their addresses and passwords",
    ),
    get(
        "notification.one",
        "/notifications",
        "notificationId!",
        "One notification channel",
    ),
    post(
        "notification.create",
        "/notifications/new/{kind}",
        "name! appDeploy appBuildError databaseBackup dokployBackup volumeBackup dokployRestart dockerCleanup serverThreshold \
         webhookUrl channel username password smtpServer smtpPort fromAddress toAddresses botToken chatId messageThreadId \
         serverUrl appToken priority topic accessToken userKey apiToken retry expire apiKey endpoint headers",
        "Add a channel. Write its kind into the name, such as notification.createSlack",
    ),
    post(
        "notification.update",
        "/notifications/{id}",
        "notificationId! name appDeploy appBuildError databaseBackup dokployBackup volumeBackup dokployRestart dockerCleanup \
         serverThreshold webhookUrl channel username password smtpServer smtpPort fromAddress toAddresses botToken chatId \
         messageThreadId serverUrl appToken priority topic accessToken userKey apiToken retry expire apiKey endpoint headers",
        "Change a channel, such as notification.updateSlack",
    ),
    post(
        "notification.remove",
        "/notifications/{id}/delete",
        "notificationId!",
        "Remove a channel",
    ),
    get(
        "backup.one",
        "/backups/{id}",
        "backupId!",
        "One database backup",
    ),
    post(
        "backup.create",
        "/backups",
        "destinationId! schedule! database! databaseType! postgresId mysqlId mariadbId mongoId libsqlId composeId serviceName \
         prefix customName keepLatestCount enabled backupType metadata",
        "Back up a database on a schedule",
    ),
    post(
        "backup.update",
        "/backups/{id}",
        "backupId! destinationId schedule database prefix customName keepLatestCount enabled",
        "Change a backup",
    ),
    post(
        "backup.remove",
        "/backups/{id}/delete",
        "backupId!",
        "Remove a backup. The files stay",
    ),
    post(
        "backup.manualBackupWebServer",
        "/opendeploy-backup/{id}/run",
        "backupId!",
        "Back up OpenDeploy itself now",
    ),
    get(
        "volumeBackups.list",
        "",
        "id! volumeBackupType!",
        "Volume backups of a service",
    ),
    get(
        "volumeBackups.one",
        "/volume-backups/{id}",
        "volumeBackupId!",
        "One volume backup",
    ),
    post(
        "volumeBackups.create",
        "/volume-backups",
        "name! volumeName! destinationId! cronExpression! serviceType! applicationId composeId postgresId mysqlId mariadbId \
         mongoId redisId libsqlId serviceName prefix keepLatestCount turnOff enabled",
        "Back up a volume on a schedule",
    ),
    post(
        "volumeBackups.update",
        "/volume-backups/{id}",
        "volumeBackupId! name volumeName destinationId cronExpression serviceName prefix keepLatestCount turnOff enabled",
        "Change a volume backup",
    ),
    post(
        "volumeBackups.delete",
        "/volume-backups/{id}/delete",
        "volumeBackupId!",
        "Remove a volume backup. The files stay",
    ),
    get(
        "schedule.list",
        "",
        "id! scheduleType!",
        "Schedules of a service or a server",
    ),
    get(
        "schedule.one",
        "/schedules/{id}",
        "scheduleId!",
        "One schedule",
    ),
    post(
        "schedule.create",
        "/schedules",
        "name! cronExpression! command script scheduleType applicationId composeId serverId serviceName shellType timezone enabled",
        "Run commands on a schedule. scheduleType is application, compose, server or dokploy-server",
    ),
    post(
        "schedule.update",
        "/schedules/{id}",
        "scheduleId! name cronExpression command script serviceName shellType timezone enabled",
        "Change a schedule",
    ),
    post(
        "schedule.delete",
        "/schedules/{id}/delete",
        "scheduleId!",
        "Remove a schedule",
    ),
    post(
        "server.create",
        "/servers/{id}/settings",
        "name! ipAddress! port username sshKeyId! serverType",
        "Add a server. serverType is deploy or build",
    ),
    post(
        "server.update",
        "/servers/{id}/settings",
        "serverId! name ipAddress port username sshKeyId serverType",
        "Change a server",
    ),
    post(
        "server.remove",
        "/servers/{id}/delete",
        "serverId!",
        "Remove a server without services",
    ),
    post(
        "server.setup",
        "/servers/{id}/prepare",
        "serverId!",
        "Install Docker and what else is needed",
    ),
    get("server.count", "/servers", "", "Number of servers"),
    post(
        "server.updateBuildsConcurrency",
        "/servers/{id}/builds",
        "serverId! buildsConcurrency!",
        "Builds at the same time",
    ),
    get(
        "docker.getContainers",
        "/servers/{id}/docker",
        "serverId",
        "Containers",
    ),
    get(
        "docker.getEvents",
        "/servers/{id}/docker/events",
        "serverId minutes",
        "What Docker did in the last minutes, newest first",
    ),
    get(
        "docker.getConfig",
        "/servers/{id}/docker",
        "containerId! serverId",
        "Everything Docker knows about a container",
    ),
    post(
        "docker.startContainer",
        "/servers/{id}/docker/container",
        "containerId! serverId",
        "Start a container",
    ),
    post(
        "docker.stopContainer",
        "/servers/{id}/docker/container",
        "containerId! serverId",
        "Stop a container",
    ),
    post(
        "docker.restartContainer",
        "/servers/{id}/docker/container",
        "containerId! serverId",
        "Restart a container",
    ),
    post(
        "docker.removeContainer",
        "/servers/{id}/docker/container",
        "containerId! serverId",
        "Delete a container",
    ),
    get(
        "dockerImage.getImages",
        "/servers/{id}/docker",
        "serverId",
        "Images",
    ),
    post(
        "dockerImage.removeImage",
        "/servers/{id}/docker/remove-image",
        "id! serverId",
        "Delete an image",
    ),
    get(
        "dockerVolume.getVolumes",
        "/servers/{id}/docker",
        "serverId",
        "Volumes",
    ),
    post(
        "dockerVolume.removeVolume",
        "/servers/{id}/docker/remove-volume",
        "volumeName! serverId",
        "Delete a volume",
    ),
    get(
        "network.all",
        "/servers/{id}/networks",
        "serverId",
        "Docker networks made by OpenDeploy",
    ),
    get(
        "network.one",
        "/servers/{id}/networks",
        "networkId!",
        "One network",
    ),
    post(
        "network.create",
        "/servers/{id}/networks",
        "name! driver internal attachable enableIPv4 enableIPv6 mtu serverId",
        "Create a network. driver is overlay or bridge",
    ),
    post(
        "network.recreate",
        "/servers/{id}/networks/create-again",
        "networkId!",
        "Create a network again that Docker has lost",
    ),
    post(
        "network.resync",
        "/servers/{id}/networks/refresh",
        "networkId!",
        "Read the settings of a network from Docker",
    ),
    post(
        "network.remove",
        "/servers/{id}/networks/delete",
        "networkId!",
        "Delete a network",
    ),
    get(
        "cluster.getNodes",
        "/servers/{id}/nodes",
        "serverId",
        "Machines of a Swarm",
    ),
    post(
        "cluster.removeWorker",
        "/servers/{id}/nodes",
        "nodeId! serverId",
        "Take a machine out of a Swarm",
    ),
    get(
        "swarm.getNodes",
        "/servers/{id}/nodes",
        "serverId",
        "The same as cluster.getNodes",
    ),
    get(
        "organization.all",
        "/organizations",
        "",
        "Your organizations",
    ),
    get(
        "organization.active",
        "/organizations",
        "",
        "The organization of this key",
    ),
    post(
        "organization.update",
        "/organizations/{id}/rename",
        "organizationId! name! logo",
        "Change the name and logo of an organization you own",
    ),
    post(
        "organization.delete",
        "/organizations/{id}/delete",
        "organizationId!",
        "Delete an empty organization you own",
    ),
    get(
        "organization.allInvitations",
        "/members",
        "",
        "Open invitations",
    ),
    post(
        "organization.inviteMember",
        "/members",
        "email! role!",
        "Invite a person. The Users page has the link to send",
    ),
    post(
        "organization.removeInvitation",
        "/members/invitations/delete",
        "invitationId!",
        "Take back an invitation",
    ),
    post(
        "organization.updateMemberRole",
        "/members/{id}/role",
        "memberId! role!",
        "Make a member an admin or the other way round",
    ),
    get("user.all", "/members", "", "Members of the organization"),
    get("user.get", "/account", "", "The owner of this key"),
    post(
        "user.remove",
        "/members/{id}/delete",
        "memberId!",
        "Remove a member. This version takes the memberId",
    ),
    post(
        "settings.cleanAll",
        "/servers/{id}/docker/prune",
        "serverId",
        "Delete unused Docker data",
    ),
    post(
        "settings.reloadTraefik",
        "/servers/{id}/web/restart",
        "serverId",
        "Restart Traefik",
    ),
    post(
        "settings.setupGPU",
        "/servers/{id}/gpu",
        "serverId",
        "Let Docker use the graphics card",
    ),
    post(
        "settings.updateServerIp",
        "/panel-address",
        "serverIp!",
        "Set the public address of OpenDeploy",
    ),
    post(
        "settings.updateRemoteServersOnly",
        "/services-here",
        "remoteServersOnly",
        "Keep services off the machine OpenDeploy runs on",
    ),
    post(
        "settings.toggleRequests",
        "/servers/{id}/web/requests",
        "enable serverId",
        "Turn the request log on or off",
    ),
    post(
        "settings.updateLogCleanup",
        "/request-cleanup",
        "cronExpression",
        "Choose when the request log is shortened",
    ),
    get(
        "settings.getIp",
        "/account",
        "",
        "Public address of OpenDeploy",
    ),
    get(
        "settings.getDokployVersion",
        "/account",
        "",
        "Version of this build",
    ),
    get(
        "settings.getUpdateData",
        "/opendeploy-update",
        "",
        "Whether there is a newer version",
    ),
    post(
        "settings.updateServer",
        "/opendeploy-update",
        "version",
        "Update OpenDeploy, to the newest version if none is named",
    ),
    get(
        "settings.health",
        "/account",
        "",
        "Whether OpenDeploy answers",
    ),
];

struct Kind {
    area: &'static str,
    table: &'static str,
    key: &'static str,
    /// Columns that never leave the server.
    secret: &'static [&'static str],
}

const KINDS: [Kind; 8] = [
    Kind {
        area: "registry",
        table: "registry",
        key: "registryId",
        secret: &["password"],
    },
    Kind {
        area: "destination",
        table: "destination",
        key: "destinationId",
        secret: &["secretAccessKey"],
    },
    Kind {
        area: "sshKey",
        table: "ssh-key",
        key: "sshKeyId",
        secret: &["privateKey"],
    },
    Kind {
        area: "certificates",
        table: "certificate",
        key: "certificateId",
        secret: &["privateKey"],
    },
    Kind {
        area: "tag",
        table: "tag",
        key: "tagId",
        secret: &[],
    },
    Kind {
        area: "notification",
        table: "notification",
        key: "notificationId",
        secret: &[],
    },
    Kind {
        area: "network",
        table: "network",
        key: "networkId",
        secret: &[],
    },
    Kind {
        area: "server",
        table: "server",
        key: "serverId",
        secret: &["metricsConfig"],
    },
];

/// Rows of the caller's organization; `id` may be empty for all of them.
async fn rows(app: &App, actor: &Actor, kind: &Kind, id: &str) -> AppResult<Value> {
    Ok(sqlx::query_scalar(AssertSqlSafe(format!(
        r#"select coalesce(jsonb_agg(to_jsonb(t) - $3::text[]), '[]') from {} t
           where t."organizationId" = $1 and ($2 = '' or t."{}" = $2)"#,
        if kind.table == "ssh-key" {
            "opendeploy.shared_ssh_keys".to_owned()
        } else {
            format!(r#""{}""#, kind.table)
        },
        kind.key
    )))
    .bind(&actor.org_id)
    .bind(id)
    .bind(kind.secret)
    .fetch_one(&app.pool)
    .await?)
}

/// The row that was not there before. Pages lead back to a list, so handlers do not name it.
async fn newest(app: &App, actor: &Actor, kind: &Kind, before: &Value) -> AppResult<Value> {
    let known = |row: &Value| {
        before
            .as_array()
            .into_iter()
            .flatten()
            .any(|b| b[kind.key] == row[kind.key])
    };
    let after = rows(app, actor, kind, "").await?;
    let new = after.as_array().into_iter().flatten().find(|r| !known(r));
    new.cloned().ok_or(AppError::NotFound)
}

enum As {
    /// Text, with this value when nothing is given or stored.
    Text(&'static str),
    Number(i64),
    Flag(bool),
}
use As::{Flag, Number, Text};

/// The input of a page's form. What the caller leaves out keeps its stored value.
fn merged(i: &Input, old: &Value, fields: &[(&str, &str, As)]) -> AppResult<Value> {
    let mut out = json!({});
    for (name, field, kind) in fields {
        let stored = &old[*name];
        out[*field] = match kind {
            Text(default) => match (i.has(name), stored) {
                (true, _) => i.lines(name).into(),
                (_, Value::String(s)) => s.as_str().into(),
                (_, Value::Null) => (*default).into(),
                (_, Value::Array(a)) => {
                    let lines: Vec<_> = a.iter().filter_map(Value::as_str).collect();
                    lines.join("\n").into()
                }
                (_, other) => other.to_string().into(),
            },
            Number(default) => i.number(name, stored.as_i64().unwrap_or(*default))?.into(),
            Flag(default) => {
                let on = match i.has(name) {
                    true => i.flag(name),
                    false => stored.as_bool().unwrap_or(*default),
                };
                on.then_some("yes").into()
            }
        };
    }
    Ok(out)
}

fn typed<T: DeserializeOwned>(
    i: &Input,
    old: &Value,
    fields: &[(&str, &str, As)],
) -> AppResult<Form<T>> {
    form(merged(i, old, fields)?)
}

/// A row that belongs to a service, with the column and the ID of that service.
/// The caller must still check the access to the service.
pub async fn child(
    app: &App,
    table: &str,
    key: &str,
    id: &str,
) -> AppResult<(Value, &'static str, String)> {
    let row: Value = sqlx::query_scalar(AssertSqlSafe(format!(
        r#"select to_jsonb(t) from "{table}" t where "{key}" = $1"#
    )))
    .bind(id)
    .fetch_one(&app.pool)
    .await?;
    for table in swarm_tables() {
        if let Some(service) = row[format!("{table}Id")].as_str() {
            let service = service.to_string();
            return Ok((row, table, service));
        }
    }
    Err(AppError::NotFound)
}

fn swarm_tables() -> [&'static str; 8] {
    [
        "application",
        "compose",
        "postgres",
        "mysql",
        "mariadb",
        "mongo",
        "redis",
        "libsql",
    ]
}

async fn children(
    app: &App,
    table: &str,
    service: &'static str,
    id: &str,
    hide: &str,
) -> AppResult<Value> {
    Ok(sqlx::query_scalar(AssertSqlSafe(format!(
        r#"select coalesce(jsonb_agg(to_jsonb(t) - $2), '[]') from "{table}" t where "{service}Id" = $1"#
    )))
    .bind(id)
    .bind(hide)
    .fetch_one(&app.pool)
    .await?)
}

/// The page of a service. Databases have their kind in the address.
pub fn page(table: &str, rest: &str) -> String {
    match table {
        "application" => format!("/applications/{{id}}/{rest}"),
        "compose" => format!("/compose/{{id}}/{rest}"),
        _ => format!("/databases/{{kind}}/{{id}}/{rest}"),
    }
}

/// The server of a network, as its pages name it.
fn server_of(row: &Value) -> String {
    row["serverId"].as_str().unwrap_or("local").into()
}

pub async fn run(
    app: App,
    actor: Actor,
    name: &str,
    table: &'static str,
    id: String,
    i: Input,
) -> AppResult<Value> {
    let (area, action) = name.split_once('.').expect("names have two parts");
    let state = State(app.clone());
    if api_people::OPERATIONS.iter().any(|o| o.name == name) {
        return Box::pin(api_people::run(app, actor, name, id, i)).await;
    }
    if api_servers::OPERATIONS.iter().any(|o| o.name == name) {
        return Box::pin(api_servers::run(app, actor, name, id, i)).await;
    }
    let own = match table {
        "" | "application" | "compose" => name.to_string(),
        _ if area == "notification" => name.to_string(),
        _ => format!("DB.{action}"),
    };
    if api_services::OPERATIONS.iter().any(|o| o.name == own) {
        return Box::pin(api_services::run(app, actor, name, table, id, i)).await;
    }
    match area {
        "dnsProvider" => Box::pin(dns::api::run(app, actor, action, id, i)).await,
        "vaultProvider" => Box::pin(vaults::api::run(app, actor, action, id, i)).await,
        "telemetryProvider" => Box::pin(telemetry::api::run(app, actor, action, id, i)).await,
        "ai" => Box::pin(ai::api::run(app, actor, action, id, i)).await,
        "patch" => Box::pin(patches::api::run(app, actor, action, id, i)).await,
        "gitProvider" | "github" | "gitlab" | "gitea" | "bitbucket" => {
            Box::pin(git::api::run(app, actor, area, action, id, i)).await
        }
        "docker" | "dockerVolume" if action.ends_with("File") || action.ends_with("Files") => {
            Box::pin(files::api::run(app, actor, action, id, i)).await
        }
        "settings" if web_files::api::OPERATIONS.iter().any(|o| o.name == name) => {
            Box::pin(web_files::api::run(app, actor, action, i)).await
        }
        "application" if action.ends_with("TraefikConfig") => {
            Box::pin(web_files::api::application(app, actor, action, &id, i)).await
        }
        "application" | "compose"
            if action.ends_with("GitProvider") || action.starts_with("save") =>
        {
            git::api::service(&app, &actor, table, action, &id, &i).await
        }
        "port" | "redirects" | "security" | "mounts" | "domain" | "previewDeployment" => {
            Box::pin(of_service(app, actor, area, action, id, i)).await
        }
        "backup" | "volumeBackups" | "schedule" => {
            Box::pin(plans(app, actor, area, action, id, i)).await
        }
        "docker" | "dockerImage" | "dockerVolume" | "network" | "cluster" | "swarm"
        | "settings" => Box::pin(machine(app, actor, area, action, id, i)).await,
        "organization" | "user" => Box::pin(people(app, actor, area, action, id, i)).await,
        "application" | "compose" | "DB" => {
            Box::pin(service(app, actor, action, table, id, i)).await
        }
        "transfer" => {
            let table = service_table(&i.text("serviceType"))?;
            actor.check(false, &page(table, "move"), &id)?;
            let server = match i.text("targetServerId") {
                s if s.is_empty() => "local".into(),
                s => s,
            };
            let input = form(
                json!({"server": server, "keep": i.checked("keep"), "remove": i.checked("remove")}),
            )?;
            Ok(started(match table {
                "application" => transfer::move_application(state, actor, Path(id), input).await?,
                "compose" => transfer::move_compose(state, actor, Path(id), input).await?,
                _ => transfer::move_database(state, actor, Path((table.into(), id)), input).await?,
            }))
        }
        "deployment" => {
            let log: Option<String> = sqlx::query_scalar(
                r#"select substring("logPath" from '^job:(.*)$') from deployment where "deploymentId" = $1"#,
            )
            .bind(&id)
            .fetch_one(&app.pool)
            .await?;
            let job = log.ok_or(AppError::NotFound)?;
            // Loading a job checks that the caller may see its service.
            if action == "killProcess" {
                actor.check(false, "/jobs/{id}/stop", &job)?;
                let _ = jobs::stop(state, actor, Path(job)).await?;
                return Ok(done());
            }
            let log = jobs::load(&app, &actor, &job).await?.output;
            let lines: Vec<_> = log.lines().collect();
            let tail = i.number("tail", 100)?.clamp(1, 10_000) as usize;
            Ok(lines[lines.len().saturating_sub(tail)..].join("\n").into())
        }
        "project" => {
            let input = form(json!({"name": i.text("name"), "description": ""}))?;
            let to = copies::copy_project(state, actor, Path(id), input).await?;
            Ok(json!({"projectId": crate::api::last_part(&to)}))
        }
        "environment" => {
            let project: String = sqlx::query_scalar(
                r#"select p."projectId" from environment e join project p on p."projectId" = e."projectId"
                   where e."environmentId" = $1 and p."organizationId" = $2"#,
            )
            .bind(&id)
            .bind(&actor.org_id)
            .fetch_one(&app.pool)
            .await?;
            actor.check(false, "/projects/{id}/environments/copy", &project)?;
            let input = form(json!({"id": id, "name": i.text("name")}))?;
            let _ = copies::copy_environment(state, actor, Path(project), input).await?;
            Ok(done())
        }
        _ => Box::pin(shared(app, actor, area, action, table, id, i)).await,
    }
}

async fn service(
    app: App,
    actor: Actor,
    action: &str,
    table: &'static str,
    id: String,
    i: Input,
) -> AppResult<Value> {
    let state = State(app.clone());
    let s = swarm::load(&app, &actor, table, &id).await?;
    match action {
        "move" | "update" => {
            let or = |field: &str, old: &str| match i.has(field) {
                true => i.text(field),
                false => old.to_string(),
            };
            let input = form(json!({
                "name": or("name", s.name()), "description": or("description", s.text("description")),
                "environment": or("targetEnvironmentId", &s.environment.id),
            }))?;
            let _ = match table {
                "application" => copies::rename_application(state, actor, Path(id), input).await?,
                "compose" => copies::rename_compose(state, actor, Path(id), input).await?,
                _ => {
                    crate::api_update::database(&app, &actor, table, &s, &i).await?;
                    copies::rename_database(state, actor, Path((table.into(), id)), input).await?
                }
            };
            Ok(done())
        }
        "rollback" => {
            let input = form(json!({"deployment": i.text("deploymentId")}))?;
            Ok(started(
                apps::rollback(state, actor, Path(id), input).await?,
            ))
        }
        "clearDeployments" => {
            let _ = match table {
                "application" => apps::clear_history(state, actor, Path(id)).await?,
                _ => compose::clear_history(state, actor, Path(id)).await?,
            };
            Ok(done())
        }
        "cancelDeployment" | "killBuild" => {
            let running: Option<String> = sqlx::query_scalar(AssertSqlSafe(format!(
                r#"select substring("logPath" from '^job:(.*)$') from deployment
                   where "{table}Id" = $1 and status = 'running' order by "createdAt" desc limit 1"#
            )))
            .bind(&id)
            .fetch_optional(&app.pool)
            .await?
            .flatten();
            let Some(job) = running else {
                return bad("No deployment is running.");
            };
            let _ = jobs::stop(state, actor, Path(job)).await?;
            Ok(done())
        }
        "rebuild" => Ok(started(
            databases::rebuild(state, actor, Path((table.into(), id))).await?,
        )),
        "changePassword" => {
            let root = match i.text("type").as_str() {
                "" | "user" => None,
                "root" => Some("yes"),
                _ => return bad("type must be user or root."),
            };
            let input = form(json!({"password": i.text("password"), "root": root}))?;
            Ok(started(
                databases::set_password(state, actor, Path((table.into(), id)), input).await?,
            ))
        }
        _ => Err(AppError::NotFound),
    }
}

fn https(i: &Input, old: &Value) -> AppResult<&'static str> {
    let on = match i.has("https") {
        true => i.flag("https"),
        false => old["https"] == true,
    };
    let kind = match i.has("certificateType") {
        true => i.text("certificateType"),
        false => old["certificateType"].as_str().unwrap_or("").into(),
    };
    match (on, kind.as_str()) {
        (false, _) => Ok("off"),
        (_, "letsencrypt") => Ok("letsencrypt"),
        (_, "" | "none") => Ok("own"),
        (_, "custom") if old["certificateType"] == "custom" => Ok("custom"),
        _ => bad("certificateType must be letsencrypt or none."),
    }
}

async fn of_service(
    app: App,
    actor: Actor,
    area: &str,
    action: &str,
    id: String,
    i: Input,
) -> AppResult<Value> {
    let state = State(app.clone());
    let (rows, key, rest, hide) = match area {
        "port" => ("port", "portId", "ports", ""),
        "redirects" => ("redirect", "redirectId", "redirects", ""),
        "security" => ("security", "securityId", "users", "password"),
        "mounts" => ("mount", "mountId", "mounts", ""),
        "domain" => ("domain", "domainId", "domains", ""),
        _ => ("preview_deployments", "previewDeploymentId", "previews", ""),
    };
    let lists = matches!(action, "create" | "all" | "listByServiceId");
    let (old, table, service) = if lists {
        let table = match i.text("serviceType") {
            t if t.is_empty() => "application",
            t => service_table(&t)?,
        };
        (Value::Null, table, id.clone())
    } else {
        child(&app, rows, key, &id).await?
    };
    let reads = matches!(action, "one" | "all" | "listByServiceId");
    actor.check(reads, &page(table, rest), &service)?;
    swarm::load(&app, &actor, table, &service).await?;
    let before = children(&app, rows, table, &service, hide).await?;
    if action == "one" {
        let mut row = old;
        row.as_object_mut().map(|r| r.remove(hide));
        return Ok(row);
    }
    if reads {
        return Ok(before);
    }
    let path = Path(service.clone());
    let delete = matches!(action, "delete" | "remove");
    let existing = if lists { "" } else { id.as_str() };
    let _ = match area {
        "port" if delete => apps::delete_port(state, actor, path, form(json!({"id": id}))?).await?,
        "port" => {
            let mut input = merged(
                &i,
                &old,
                &[
                    ("publishedPort", "published", Number(0)),
                    ("targetPort", "target", Number(0)),
                    ("protocol", "protocol", Text("tcp")),
                    ("publishMode", "mode", Text("host")),
                ],
            )?;
            input["id"] = existing.into();
            apps::add_port(state, actor, path, form(input)?).await?
        }
        "redirects" if delete => {
            domains::delete_redirect(state, actor, path, form(json!({"id": id}))?).await?
        }
        "redirects" => {
            let mut input = merged(
                &i,
                &old,
                &[
                    ("regex", "regex", Text("")),
                    ("replacement", "replacement", Text("")),
                    ("permanent", "permanent", Flag(false)),
                ],
            )?;
            input["id"] = existing.into();
            domains::add_redirect(state, actor, path, form(input)?).await?
        }
        "security" if delete => {
            domains::delete_user(state, actor, path, form(json!({"id": id}))?).await?
        }
        "security" => {
            let mut input = merged(
                &i,
                &old,
                &[
                    ("username", "username", Text("")),
                    ("password", "password", Text("")),
                ],
            )?;
            input["id"] = existing.into();
            domains::add_user(state, actor, path, form(input)?).await?
        }
        "mounts" if delete => {
            mounts::remove(app.clone(), actor, table, service.clone(), id).await?
        }
        "mounts" => {
            let kind = merged(&i, &old, &[("type", "type", Text(""))])?;
            let field = match kind["type"].as_str().unwrap_or("") {
                "volume" => "volumeName",
                "bind" => "hostPath",
                _ => "filePath",
            };
            let input: Form<mounts::MountInput> = typed(
                &i,
                &old,
                &[
                    ("type", "kind", Text("")),
                    (field, "source", Text("")),
                    ("mountPath", "target", Text("")),
                    ("content", "content", Text("")),
                ],
            )?;
            let old = (!lists).then(|| id.clone());
            mounts::write(app.clone(), actor, table, service.clone(), old, input.0).await?
        }
        "domain" => {
            let path = Path((service.clone(), id.clone()));
            if action == "toggleEnable" {
                match table {
                    "application" => domains::toggle(state, actor, path).await?,
                    _ => compose::toggle_domain(state, actor, path).await?,
                }
            } else {
                let mut input = merged(
                    &i,
                    &old,
                    &[
                        ("serviceName", "service", Text("")),
                        ("host", "host", Text("")),
                        ("port", "port", Number(3000)),
                        ("path", "path", Text("/")),
                        ("internalPath", "internal", Text("/")),
                        ("stripPath", "strip", Flag(false)),
                    ],
                )?;
                input["https"] = https(&i, &old)?.into();
                match table {
                    "application" => domains::update(state, actor, path, form(input)?).await?,
                    _ => compose::update_domain(state, actor, path, form(input)?).await?,
                }
            }
        }
        _ => {
            let path = Path((service.clone(), id));
            return Ok(started(match action {
                "redeploy" => previews::deploy(state, actor, path).await?,
                _ => previews::delete(state, actor, path).await?,
            }));
        }
    };
    if delete {
        return Ok(done());
    }
    let after = children(&app, rows, table, &service, hide).await?;
    let list = |v: &Value| v.as_array().cloned().unwrap_or_default();
    let before = list(&before);
    let row = list(&after).into_iter().find(|r| match lists {
        true => !before.iter().any(|b| b[key] == r[key]),
        false => r[key] == old[key],
    });
    row.ok_or(AppError::NotFound)
}

async fn plans(
    app: App,
    actor: Actor,
    area: &str,
    action: &str,
    id: String,
    i: Input,
) -> AppResult<Value> {
    let state = State(app.clone());
    if action == "manualBackupWebServer" {
        return Ok(started(self_backup::run_now(state, actor, Path(id)).await?));
    }
    let (rows, key) = match area {
        "backup" => ("backup", "backupId"),
        "volumeBackups" => ("volume_backup", "volumeBackupId"),
        _ => ("schedule", "scheduleId"),
    };
    let kind = i.text(match area {
        "backup" => "backupType",
        "volumeBackups" if action == "list" => "volumeBackupType",
        "volumeBackups" => "serviceType",
        _ => "scheduleType",
    });
    // The service, written as in the forms: its kind, a colon and its ID.
    let target = |table: &str| format!("{table}:{}", i.text(&format!("{table}Id")));
    match action {
        "list" => {
            let (column, owner) = match kind.as_str() {
                "server" | "dokploy-server" => {
                    let server = if kind == "server" {
                        id.as_str()
                    } else {
                        "local"
                    };
                    actor.check(true, "/servers/{id}", server)?;
                    servers::open(&app, &actor, server).await?;
                    match server {
                        "local" => ("organization", actor.org_id.as_str()),
                        _ => ("server", server),
                    }
                }
                kind => {
                    let table = service_table(kind)?;
                    swarm::load(&app, &actor, table, &id).await?;
                    (table, id.as_str())
                }
            };
            return children(&app, rows, column, owner, "").await;
        }
        "remove" | "delete" => {
            let path = Path(id);
            let _ = match area {
                "backup" => backups::delete(state, actor, path).await?,
                "volumeBackups" => volumes::delete(state, actor, path).await?,
                _ => schedules::delete(state, actor, path).await?,
            };
            return Ok(done());
        }
        _ => {}
    }
    let load = |id: String| {
        let app = app.clone();
        async move {
            sqlx::query_scalar::<_, Value>(AssertSqlSafe(format!(
                r#"select to_jsonb(t) - 'metadata' from {rows} t where "{key}" = $1"#
            )))
            .bind(id)
            .fetch_one(&app.pool)
            .await
        }
    };
    let creates = action == "create";
    let old = if creates {
        Value::Null
    } else {
        // Each of these finds the service and checks the access to it.
        match area {
            "backup" => drop(backups::load(&app, &actor, &id).await?),
            "volumeBackups" => drop(volumes::load(&app, &actor, &id).await?),
            _ => drop(schedules::load(&app, &actor, &id).await?),
        }
        load(id.clone()).await?
    };
    if action == "one" {
        return Ok(old);
    }
    let to = match area {
        "backup" => {
            let mut input = merged(
                &i,
                &old,
                &[
                    ("destinationId", "storage", Text("")),
                    ("schedule", "schedule", Text("")),
                    ("database", "database", Text("")),
                    ("prefix", "prefix", Text("")),
                    ("customName", "name", Text("")),
                    ("keepLatestCount", "keep", Text("")),
                    ("enabled", "enabled", Flag(true)),
                    ("serviceName", "service", Text("")),
                ],
            )?;
            let engine = i.text("databaseType");
            let login = i.object("metadata");
            let login = &login[engine.as_str()];
            let text = |key: &str| login[key].as_str().unwrap_or("");
            let compose = !i.text("composeId").is_empty();
            input["target"] = target(if compose { "compose" } else { &engine }).into();
            input["engine"] = engine.as_str().into();
            input["user"] = text("databaseUser").into();
            input["password"] = match text("databaseRootPassword") {
                "" => text("databasePassword"),
                root => root,
            }
            .into();
            match creates {
                true => backups::create(state, actor, form(input)?).await?,
                false => backups::update(state, actor, Path(id.clone()), form(input)?).await?,
            }
        }
        "volumeBackups" => {
            let mut input = merged(
                &i,
                &old,
                &[
                    ("name", "name", Text("")),
                    ("volumeName", "volume", Text("")),
                    ("serviceName", "service", Text("")),
                    ("destinationId", "storage", Text("")),
                    ("cronExpression", "schedule", Text("")),
                    ("keepLatestCount", "keep", Text("")),
                    ("prefix", "prefix", Text("")),
                    ("turnOff", "stop", Flag(false)),
                    ("enabled", "enabled", Flag(true)),
                ],
            )?;
            input["target"] = target(&kind).into();
            match creates {
                true => volumes::create(state, actor, form(input)?).await?,
                false => volumes::update(state, actor, Path(id.clone()), form(input)?).await?,
            }
        }
        _ => {
            let kind = match old["scheduleType"].as_str() {
                Some(kind) => kind,
                None if kind.is_empty() => "application",
                None => kind.as_str(),
            };
            let on_server = matches!(kind, "server" | "dokploy-server");
            let commands = if on_server { "script" } else { "command" };
            let mut input = merged(
                &i,
                &old,
                &[
                    ("name", "name", Text("")),
                    ("cronExpression", "cron", Text("")),
                    ("timezone", "zone", Text("")),
                    ("serviceName", "service", Text("")),
                    ("shellType", "shell", Text("bash")),
                    (commands, "command", Text("")),
                    ("enabled", "enabled", Flag(true)),
                ],
            )?;
            input["target"] = match kind {
                "dokploy-server" => "server:local".into(),
                kind => target(kind).into(),
            };
            match creates {
                true => schedules::create(state, actor, form(input)?).await?,
                false => schedules::update(state, actor, Path(id.clone()), form(input)?).await?,
            }
        }
    };
    let id = if creates {
        crate::api::last_part(&to)
    } else {
        id
    };
    Ok(load(id).await?)
}

/// Reads what a Docker command prints as one JSON object per line.
async fn docker_list(app: &App, actor: &Actor, server: &str, script: &str) -> AppResult<Value> {
    let (_, target) = servers::open(app, actor, server).await?;
    let text = target.root(script).await?.ok()?;
    Ok(text
        .lines()
        .filter_map(|line| serde_json::from_str(line).ok())
        .collect::<Vec<Value>>()
        .into())
}

async fn machine(
    app: App,
    actor: Actor,
    area: &str,
    action: &str,
    id: String,
    i: Input,
) -> AppResult<Value> {
    let state = State(app.clone());
    let server = i.server();
    let path = Path(server.clone());
    let list = |script: &'static str| docker_list(&app, &actor, &server, script);
    match (area, action) {
        ("docker", "getContainers") => list("docker ps -a --no-trunc --format '{{json .}}'").await,
        ("dockerImage", "getImages") => {
            list("docker images --no-trunc --format '{{json .}}'").await
        }
        ("dockerVolume", "getVolumes") => list("docker volume ls --format '{{json .}}'").await,
        ("cluster" | "swarm", "getNodes") => list("docker node ls --format '{{json .}}'").await,
        ("docker", "getEvents") => {
            let minutes = i.number("minutes", 15)?.clamp(1, 1440) as u32;
            let (_, target) = servers::open(&app, &actor, &server).await?;
            Ok(docker::events_of(&target, minutes).await?.into())
        }
        ("docker", "getConfig") => {
            if !is_docker_name(&id) {
                return bad("That is not a valid container.");
            }
            let (_, target) = servers::open(&app, &actor, &server).await?;
            let script = format!("docker container inspect {}", quote(&id));
            let text = target.root(&script).await?.ok()?;
            one(serde_json::from_str(&text).map_err(anyhow::Error::from)?)
        }
        ("docker", _) => {
            let verb = match action.trim_end_matches("Container") {
                "remove" => "rm",
                verb => verb,
            };
            let input = form(json!({"id": id, "action": verb}))?;
            Ok(started(docker::container(state, actor, path, input).await?))
        }
        ("dockerImage", _) => {
            let input = form(json!({"name": id}))?;
            Ok(started(
                docker::remove_image(state, actor, path, input).await?,
            ))
        }
        ("dockerVolume", _) => {
            let input = form(json!({"name": id}))?;
            Ok(started(
                docker::remove_volume(state, actor, path, input).await?,
            ))
        }
        ("cluster", _) => {
            let input = form(json!({"node": id, "action": "remove", "labels": ""}))?;
            Ok(started(nodes::act(state, actor, path, input).await?))
        }
        ("network", _) => {
            let kind = KINDS.iter().find(|k| k.area == "network").expect("known");
            match action {
                "all" => {
                    servers::open(&app, &actor, &server).await?;
                    let mut all = rows(&app, &actor, kind, "").await?;
                    if let Some(all) = all.as_array_mut() {
                        all.retain(|n| server_of(n) == server);
                    }
                    return Ok(all);
                }
                "create" => {
                    let before = rows(&app, &actor, kind, "").await?;
                    let mut input = merged(
                        &i,
                        &Value::Null,
                        &[
                            ("name", "name", Text("")),
                            ("driver", "driver", Text("overlay")),
                            ("internal", "internal", Flag(false)),
                            ("attachable", "attachable", Flag(true)),
                            ("enableIPv4", "ipv4", Flag(true)),
                            ("enableIPv6", "ipv6", Flag(false)),
                            ("mtu", "mtu", Text("")),
                        ],
                    )?;
                    input["subnets"] = "".into();
                    let _ = networks::create(state, actor.clone(), path, form(input)?).await?;
                    return newest(&app, &actor, kind, &before).await;
                }
                _ => {}
            }
            let row = one(rows(&app, &actor, kind, &id).await?)?;
            let server = Path(server_of(&row));
            let input = form(json!({"id": id}))?;
            let _ = match action {
                "one" => return Ok(row),
                "recreate" => networks::create_again(state, actor.clone(), server, input).await?,
                "resync" => networks::refresh(state, actor.clone(), server, input).await?,
                _ => {
                    let _ = networks::delete(state, actor, server, input).await?;
                    return Ok(done());
                }
            };
            one(rows(&app, &actor, kind, &id).await?)
        }

        ("settings", "cleanAll") => Ok(started(docker::prune(state, actor, path).await?)),
        ("settings", "reloadTraefik") => Ok(started(traefik::restart(state, actor, path).await?)),
        ("settings", "setupGPU") => Ok(started(checks::set_up_gpu(state, actor, path).await?)),
        ("settings", "toggleRequests") => {
            let input = form(json!({"on": i.checked("enable").unwrap_or("")}))?;
            Ok(started(requests::switch(state, actor, path, input).await?))
        }
        ("settings", "updateServerIp") => {
            let _ = traefik::set_panel_address(state, actor, form(json!({"ip": id}))?).await?;
            Ok(done())
        }
        ("settings", "updateRemoteServersOnly") => {
            let allow = (!i.flag("remoteServersOnly")).then_some("yes");
            let _ =
                servers::set_services_here(state, actor, form(json!({"allow": allow}))?).await?;
            Ok(done())
        }
        ("settings", "updateLogCleanup") => {
            let input = form(json!({"cron": i.text("cronExpression"), "back": "local"}))?;
            let _ = requests::set_cleanup(state, actor, input).await?;
            Ok(done())
        }
        ("settings", "getIp") => {
            let ip: Option<Option<String>> =
                sqlx::query_scalar(r#"select "serverIp" from "webServerSettings" limit 1"#)
                    .fetch_optional(&app.pool)
                    .await?;
            Ok(ip.flatten().unwrap_or_default().into())
        }
        ("settings", "getDokployVersion") => Ok(update::VERSION.into()),
        ("settings", "getUpdateData") => update::data(&actor).await,
        ("settings", "updateServer") => {
            let version = Some(id).filter(|v| !v.is_empty());
            let version = version.as_deref();
            Ok(crate::api::job(Some(
                update::run(&app, &actor, version).await?,
            )))
        }
        ("settings", "health") => Ok(json!({"status": "ok"})),
        _ => Err(AppError::NotFound),
    }
}

async fn people(
    app: App,
    actor: Actor,
    area: &str,
    action: &str,
    id: String,
    i: Input,
) -> AppResult<Value> {
    let state = State(app.clone());
    let query = match (area, action) {
        ("organization", "all") => Some((
            r#"select coalesce(jsonb_agg(to_jsonb(o) - 'metadata' order by o.created_at), '[]') from organization o
               join member m on m.organization_id = o.id where m.user_id = $1"#,
            &actor.id,
        )),
        ("organization", "active") => Some((
            "select to_jsonb(o) - 'metadata' from organization o where o.id = $1",
            &actor.org_id,
        )),
        // The ID of an invitation is enough to accept it, but only admins get here.
        ("organization", "allInvitations") => Some((
            "select coalesce(jsonb_agg(to_jsonb(i) order by i.created_at), '[]') from invitation i where i.organization_id = $1",
            &actor.org_id,
        )),
        ("user", "all") => Some((
            r#"select coalesce(jsonb_agg(jsonb_build_object('memberId', m.id, 'userId', u.id, 'email', u.email, 'role', m.role,
                 'createdAt', m.created_at) order by m.created_at), '[]')
               from member m join "user" u on u.id = m.user_id where m.organization_id = $1"#,
            &actor.org_id,
        )),
        ("user", "get") => {
            return Ok(json!({
                "userId": actor.id, "email": actor.email, "role": actor.role, "organizationId": actor.org_id,
            }));
        }
        _ => None,
    };
    if let Some((query, id)) = query {
        return Ok(sqlx::query_scalar(query)
            .bind(id)
            .fetch_one(&app.pool)
            .await?);
    }
    let _ = match (area, action) {
        ("organization", "update") => {
            if i.has("logo") {
                let logo = icons::from_api(&i.text("logo"))?;
                let _ = icons::set_logo(&app, &actor, &id, logo).await?;
            }
            let input = form(json!({"name": i.text("name")}))?;
            orgs::rename(state, actor, Path(id), input).await?
        }
        ("organization", "delete") => orgs::delete(state, actor, Path(id)).await?,
        ("organization", "inviteMember") => {
            let input = form(json!({"email": i.text("email"), "role": i.text("role")}))?;
            members::invite(state, actor, input).await?
        }
        ("organization", "removeInvitation") => {
            members::uninvite(state, actor, form(json!({"id": id}))?).await?
        }
        ("organization", "updateMemberRole") => {
            let input = form(json!({"role": i.text("role")}))?;
            members::set_role(state, actor, Path(id), input).await?
        }
        ("user", "remove") => members::remove(state, actor, Path(id)).await?,
        _ => return Err(AppError::NotFound),
    };
    Ok(done())
}

async fn shared(
    app: App,
    actor: Actor,
    area: &str,
    action: &str,
    channel: &'static str,
    id: String,
    i: Input,
) -> AppResult<Value> {
    let state = State(app.clone());
    let kind = KINDS
        .iter()
        .find(|k| k.area == area)
        .ok_or(AppError::NotFound)?;
    if area == "tag" && !matches!(action, "all" | "one" | "create" | "update" | "remove") {
        let mut chosen: Vec<String> = match action {
            "bulkAssign" => i.list("tagIds")?,
            _ => {
                sqlx::query_scalar(r#"select "tagId" from project_tag where "projectId" = $1"#)
                    .bind(&id)
                    .fetch_all(&app.pool)
                    .await?
            }
        };
        let tag = i.text("tagId");
        chosen.retain(|t| *t != tag);
        if action == "assignToProject" {
            chosen.push(tag);
        }
        let chosen = chosen.into_iter().map(|t| ("tag".to_string(), t)).collect();
        let _ = tags::choose(state, actor, Path(id), Form(chosen)).await?;
        return Ok(done());
    }
    let one_of = |id: String| {
        let (app, actor) = (app.clone(), actor.clone());
        async move { one(rows(&app, &actor, kind, &id).await?) }
    };
    match action {
        "all" | "getAll" => return rows(&app, &actor, kind, "").await,
        "one" => return one_of(id).await,
        "count" => {
            let all = rows(&app, &actor, kind, "").await?;
            return Ok(all.as_array().map_or(0, Vec::len).into());
        }
        "remove" => {
            one_of(id.clone()).await?;
            let path = Path(id);
            let _ = match area {
                "registry" => registries::delete(state, actor, path).await?,
                "destination" => storage::delete(state, actor, path).await?,
                "sshKey" => keys::delete(state, actor, path).await?,
                "certificates" => certs::delete(state, actor, path).await?,
                "tag" => tags::delete(state, actor, path).await?,
                "notification" => notify::delete(state, actor, path).await?,
                "server" => servers::delete(state, actor, path).await?,
                _ => return Err(AppError::NotFound),
            };
            return Ok(done());
        }
        "setup" => return Ok(started(servers::prepare(state, actor, Path(id)).await?)),
        "updateBuildsConcurrency" => {
            let input = form(json!({"count": i.number("buildsConcurrency", 1)?}))?;
            let _ = servers::set_builds(state, actor, Path(id), input).await?;
            return Ok(done());
        }
        _ => {}
    }
    let creates = action == "create";
    let before = rows(&app, &actor, kind, "").await?;
    let old = if creates {
        Value::Null
    } else {
        one_of(id.clone()).await?
    };
    let (path, user) = (Path(id.clone()), actor.clone());
    let _ = match area {
        "registry" => {
            let input = typed(
                &i,
                &old,
                &[
                    ("registryName", "name", Text("")),
                    ("registryUrl", "url", Text("")),
                    ("username", "username", Text("")),
                    ("password", "password", Text("")),
                    ("imagePrefix", "prefix", Text("")),
                ],
            )?;
            match creates {
                true => registries::create(state, user, input).await?,
                false => registries::update(state, user, path, input).await?,
            }
        }
        "destination" => {
            let input = typed(
                &i,
                &old,
                &[
                    ("name", "name", Text("")),
                    ("provider", "provider", Text("Other")),
                    ("endpoint", "endpoint", Text("")),
                    ("region", "region", Text("")),
                    ("bucket", "bucket", Text("")),
                    ("accessKey", "access", Text("")),
                    ("secretAccessKey", "secret", Text("")),
                    ("additionalFlags", "flags", Text("")),
                ],
            )?;
            match creates {
                true => storage::create(state, user, input).await?,
                false => storage::update(state, user, path, input).await?,
            }
        }
        "sshKey" => {
            let input = typed(
                &i,
                &old,
                &[
                    ("name", "name", Text("")),
                    ("privateKey", "private_key", Text("")),
                ],
            )?;
            keys::create(state, user, input).await?
        }
        "certificates" => {
            let input = form(json!({
                "name": i.text("name"), "server": i.server(), "chain": i.text("certificateData"), "key": i.text("privateKey"),
            }))?;
            certs::create(state, user, input).await?
        }
        "tag" => {
            let input = typed(
                &i,
                &old,
                &[("name", "name", Text("")), ("color", "color", Text(""))],
            )?;
            match creates {
                true => tags::create(state, user, input).await?,
                false => tags::update(state, user, path, input).await?,
            }
        }
        "server" => {
            let input = typed(
                &i,
                &old,
                &[
                    ("name", "name", Text("")),
                    ("ipAddress", "host", Text("")),
                    ("port", "port", Number(22)),
                    ("username", "username", Text("root")),
                    ("sshKeyId", "ssh_key", Text("")),
                    ("serverType", "kind", Text("deploy")),
                ],
            )?;
            match creates {
                true => servers::create(state, user, input).await?,
                false => servers::update(state, user, path, input).await?,
            }
        }
        _ => {
            let input =
                notify::api_input(&app, &user, channel, (!creates).then_some(id.as_str()), &i)
                    .await?;
            match creates {
                true => notify::create(state, user, Path(channel.into()), Form(input)).await?,
                false => notify::update(state, user, path, Form(input)).await?,
            }
        }
    };
    match creates {
        true => newest(&app, &actor, kind, &before).await,
        false => one_of(id).await,
    }
}
