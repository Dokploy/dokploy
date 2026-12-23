use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use anyhow::Context;
use base64::Engine;
use base64::engine::general_purpose::URL_SAFE;
use serde_json::{Map, Value, json};
use sqlx::{AssertSqlSafe, Row};

use crate::access::Actor;
use crate::error::{AppError, AppResult, bad};
use crate::exec::{Input, QUICK, Target, as_root};
use crate::jobs::Job;
use crate::util::{is_docker_name, quote};
use crate::{App, crypto, envs, vaults};

pub const APPS_DIR: &str = "/etc/dokploy/applications";
pub const COMPOSE_DIR: &str = "/etc/dokploy/compose";

/// An application or database row with everything needed to run it.
pub struct Service {
    pub id: String,
    pub folder: &'static str,
    /// All columns of the row, by their database names.
    pub row: Value,
    pub env: String,
    pub project: Scope,
    pub environment: Scope,
    pub organization_id: String,
    pub mounts: Vec<Value>,
    pub ports: Vec<Value>,
    networks: Vec<String>,
    /// What the variables take from vaults, once `unlock` has fetched it.
    secrets: HashMap<String, String>,
}

pub struct Scope {
    pub id: String,
    pub name: String,
    pub env: String,
}

pub fn decrypt(value: Option<&str>) -> AppResult<String> {
    crypto::decrypt(value.unwrap_or("")).map_err(|_| {
        AppError::BadRequest(
            "Saved variables could not be decrypted. BETTER_AUTH_SECRET or ENCRYPTION_KEY has \
             changed since they were saved. Restore the old value and restart."
                .into(),
        )
    })
}

/// `table` must be a constant, never user input.
pub async fn load(app: &App, actor: &Actor, table: &'static str, id: &str) -> AppResult<Service> {
    if !actor.sees_service(id) {
        return Err(AppError::NotFound);
    }
    // Compose services list their networks per container instead.
    let networks = if table == "compose" {
        "array[]::text[]"
    } else {
        r#"d."networkIds""#
    };
    let r = sqlx::query(AssertSqlSafe(format!(
        r#"select to_jsonb(d), p."projectId", p.name, p.env, e."environmentId", e.name, e.env, p."organizationId",
             coalesce((select jsonb_agg(to_jsonb(m) order by m."mountPath") from mount m where m."{table}Id" = $1), '[]'),
             coalesce((select jsonb_agg(n.name) from network n
                       where n."networkId" = any({networks}) and n.driver = 'overlay' and n."serverId" is not distinct from d."serverId"
                         and n."organizationId" = p."organizationId"), '[]')
           from "{table}" d join environment e on e."environmentId" = d."environmentId"
           join project p on p."projectId" = e."projectId"
           where d."{table}Id" = $1 and p."organizationId" = $2"#
    )))
    .bind(id)
    .bind(&actor.org_id)
    .fetch_one(&app.pool)
    .await?;
    let ports: Value = if table == "application" {
        sqlx::query_scalar(
            r#"select coalesce(jsonb_agg(to_jsonb(p) order by "publishedPort"), '[]') from port p where "applicationId" = $1"#,
        )
        .bind(id)
        .fetch_one(&app.pool)
        .await?
    } else {
        json!([])
    };
    let row: Value = r.get(0);
    let array = |v: Value| v.as_array().cloned().unwrap_or_default();
    Ok(Service {
        id: id.into(),
        folder: if table == "compose" {
            COMPOSE_DIR
        } else {
            APPS_DIR
        },
        env: decrypt(row["env"].as_str())?,
        row,
        project: Scope {
            id: r.get(1),
            name: r.get(2),
            env: decrypt(r.get::<Option<&str>, _>(3))?,
        },
        environment: Scope {
            id: r.get(4),
            name: r.get(5),
            env: decrypt(r.get::<Option<&str>, _>(6))?,
        },
        organization_id: r.get(7),
        mounts: array(r.get(8)),
        networks: array(r.get(9))
            .iter()
            .filter_map(|v| v.as_str().map(str::to_string))
            .collect(),
        secrets: HashMap::new(),
        ports: array(ports),
    })
}

/// Changes columns of a service. The table and the column names must be constants; the values go in
/// as one JSON parameter.
pub async fn update(app: &App, table: &'static str, id: &str, columns: &Value) -> AppResult<()> {
    let object = columns.as_object().expect("callers pass an object");
    if object.is_empty() {
        return Ok(());
    }
    let list: Vec<String> = object.keys().map(|c| format!("\"{c}\"")).collect();
    let list = list.join(", ");
    sqlx::query(AssertSqlSafe(format!(
        r#"update "{table}" set ({list}) = (select {list} from jsonb_populate_record(null::"{table}", $1))
           where "{table}Id" = $2"#
    )))
    .bind(columns)
    .bind(id)
    .execute(&app.pool)
    .await?;
    Ok(())
}

impl Service {
    pub fn text(&self, column: &str) -> &str {
        self.row[column].as_str().unwrap_or("")
    }

    pub fn flag(&self, column: &str) -> bool {
        self.row[column].as_bool().unwrap_or(false)
    }

    pub fn number(&self, column: &str) -> Option<i64> {
        self.row[column].as_i64()
    }

    pub fn name(&self) -> &str {
        self.text("name")
    }

    /// The Swarm service name. It also names a folder, so it is checked before every use.
    pub fn app_name(&self) -> AppResult<&str> {
        let name = self.text("appName");
        if !is_docker_name(name) {
            return bad("This service has an invalid internal name.");
        }
        Ok(name)
    }

    pub fn dir(&self) -> AppResult<String> {
        Ok(format!("{}/{}", self.folder, self.app_name()?))
    }

    /// Container labels that say what a container belongs to.
    pub fn labels(&self) -> impl Iterator<Item = (String, Value)> {
        [
            ("organization.id", self.organization_id.as_str()),
            ("project.id", &self.project.id),
            ("project", &self.project.name),
            ("environment.id", &self.environment.id),
            ("environment", &self.environment.name),
            ("application.id", &self.id),
            ("application", self.name()),
        ]
        .into_iter()
        .map(|(key, value)| (format!("dokploy.{key}"), value.into()))
    }

    pub fn server_id(&self) -> &str {
        self.row["serverId"].as_str().unwrap_or("local")
    }

    /// The variables as they are used. Needs `unlock` first if one of them comes from a vault.
    pub fn resolve(&self, text: &str) -> AppResult<Vec<(String, String)>> {
        self.shared(text)
            .and_then(|vars| envs::fill_secrets(vars, &self.secrets))
            .map_err(AppError::BadRequest)
    }

    /// Finds mistakes in variables that are about to be saved.
    pub fn check(&self, text: &str) -> AppResult<()> {
        let vars = self.shared(text);
        let refs = vars.and_then(|vars| envs::vault_refs(&vars));
        refs.map(drop).map_err(AppError::BadRequest)
    }

    fn shared(&self, text: &str) -> Result<Vec<(String, String)>, String> {
        envs::resolve(text, &self.project.env, &self.environment.env)
    }

    /// Fetches the secrets that this service's variables take from vaults.
    pub async fn unlock(&mut self, app: &App) -> AppResult<()> {
        let mut refs = HashSet::new();
        for text in [
            &self.env,
            &decrypt(self.row["buildArgs"].as_str())?,
            &decrypt(self.row["buildSecrets"].as_str())?,
        ] {
            let found = self.shared(text).and_then(|vars| envs::vault_refs(&vars));
            refs.extend(found.map_err(AppError::BadRequest)?);
        }
        self.secrets = vaults::fetch(
            app,
            &self.organization_id,
            &self.project.id,
            &self.environment.id,
            refs,
        )
        .await?;
        Ok(())
    }

    /// Shell lines that write this service's file mounts to the server.
    pub fn write_files(&self) -> AppResult<String> {
        let mut script = String::new();
        for m in self.mounts.iter().filter(|m| m["type"] == "file") {
            let path = self.file_path(m)?;
            let content = m["content"].as_str().unwrap_or("");
            script += &format!(
                "mkdir -p \"$(dirname {p})\"\nprintf %s {} > {p}\n",
                quote(content),
                p = quote(&path)
            );
        }
        Ok(script)
    }

    fn file_path(&self, mount: &Value) -> AppResult<String> {
        let file = mount["filePath"]
            .as_str()
            .unwrap_or("")
            .trim_start_matches('/');
        if file.is_empty() || file.split('/').any(|p| p == "..") {
            return bad("A file mount has an invalid file name.");
        }
        Ok(format!("{}/files/{file}", self.dir()?))
    }
}

/// What differs between an application and each kind of database.
pub struct Defaults {
    pub image: String,
    pub env: Vec<(String, String)>,
    pub command: Option<Vec<String>>,
    pub args: Option<Vec<String>>,
    pub endpoint: Value,
    pub update: Value,
    pub stop_grace_ns: Option<i64>,
}

pub fn spec(service: &Service, d: Defaults) -> AppResult<Value> {
    let row = &service.row;
    let or = |column: &str, fallback: Value| match &row[column] {
        Value::Null => fallback,
        v => v.clone(),
    };
    let amount = |column: &str| -> AppResult<Value> {
        match service.text(column) {
            "" => Ok(Value::Null),
            v => v
                .parse::<i64>()
                .map(Value::from)
                .map_err(|_| AppError::BadRequest("A CPU or memory limit is not a number.".into())),
        }
    };
    let mounts = service
        .mounts
        .iter()
        .map(|m| {
            let source = match m["type"].as_str() {
                Some("volume") => m["volumeName"].as_str().unwrap_or("").to_string(),
                Some("bind") => m["hostPath"].as_str().unwrap_or("").to_string(),
                _ => service.file_path(m)?,
            };
            let kind = if m["type"] == "volume" {
                "volume"
            } else {
                "bind"
            };
            Ok(json!({"Type": kind, "Source": source, "Target": m["mountPath"]}))
        })
        .collect::<AppResult<Vec<_>>>()?;

    let mut labels = row["labelsSwarm"].as_object().cloned().unwrap_or_default();
    labels.extend(service.labels());

    let mut networks: Vec<&str> = service.networks.iter().map(String::as_str).collect();
    // A copy on another server loses its networks and would otherwise have none at all.
    if !service.flag("detachDokployNetwork") || networks.is_empty() {
        networks.insert(0, "dokploy-network");
    }
    let networks: Vec<Value> = networks.iter().map(|n| json!({"Target": n})).collect();

    let mut container = Map::new();
    container.insert("Image".into(), d.image.into());
    container.insert(
        "Env".into(),
        d.env.iter().map(|(k, v)| format!("{k}={v}")).collect(),
    );
    container.insert("Mounts".into(), json!(mounts));
    container.insert("Labels".into(), labels.into());
    let args: Vec<&str> = row["args"]
        .as_array()
        .map(|a| a.iter().filter_map(Value::as_str).collect())
        .unwrap_or_default();
    match service.text("command") {
        "" => {
            if let Some(command) = d.command {
                container.insert("Command".into(), json!(command));
            }
        }
        command => {
            container.insert("Command".into(), command.split(' ').collect());
        }
    }
    if !args.is_empty() {
        container.insert("Args".into(), json!(args));
    } else if let (Some(args), "") = (d.args, service.text("command")) {
        container.insert("Args".into(), json!(args));
    }
    for (key, column) in [
        ("HealthCheck", "healthCheckSwarm"),
        ("Ulimits", "ulimitsSwarm"),
    ] {
        if !row[column].is_null() {
            container.insert(key.into(), row[column].clone());
        }
    }
    let grace = service.number("stopGracePeriodSwarm").or(d.stop_grace_ns);
    if let Some(grace) = grace {
        container.insert("StopGracePeriod".into(), grace.into());
    }

    let constraints = if mounts.is_empty() {
        json!([])
    } else {
        json!(["node.role==manager"])
    };
    let mut endpoint = d.endpoint;
    if let Some(own) = row["endpointSpecSwarm"].as_object() {
        for (key, value) in own {
            endpoint[key] = value.clone();
        }
    }
    let mode = or(
        "modeSwarm",
        json!({"Replicated": {"Replicas": service.number("replicas").unwrap_or(1)}}),
    );
    // Docker refuses jobs that say how to update them.
    let unless_job = |config: Value| if is_job(&mode) { Value::Null } else { config };
    Ok(json!({
        "Name": service.app_name()?,
        "TaskTemplate": {
            "ContainerSpec": container,
            "Networks": or("networkSwarm", json!(networks)),
            "RestartPolicy": row["restartPolicySwarm"],
            "Placement": or("placementSwarm", json!({"Constraints": constraints})),
            "Resources": {
                "Limits": {"MemoryBytes": amount("memoryLimit")?, "NanoCPUs": amount("cpuLimit")?},
                "Reservations": {"MemoryBytes": amount("memoryReservation")?, "NanoCPUs": amount("cpuReservation")?},
            },
        },
        "Mode": mode,
        "RollbackConfig": unless_job(or("rollbackConfigSwarm", json!({"Parallelism": 1, "Order": "start-first"}))),
        "UpdateConfig": unless_job(or("updateConfigSwarm", d.update)),
        "EndpointSpec": endpoint,
    }))
}

fn is_job(mode: &Value) -> bool {
    mode["ReplicatedJob"].is_object() || mode["GlobalJob"].is_object()
}

/// Services without a number of copies cannot be scaled, so stopping removes them. The next
/// deployment creates them again.
pub fn scale_script(name: &str, copies: i64) -> String {
    let service = quote(name);
    let scale = quote(&format!("{name}={copies}"));
    let other = if copies == 0 {
        format!("docker service rm {service}")
    } else {
        "echo 'Deploy this service to start it.' >&2; exit 1".into()
    };
    format!(
        "set -e
mode=$(docker service inspect --format '{{{{if .Spec.Mode.Replicated}}}}copies{{{{end}}}}' {service})
if [ \"$mode\" = copies ]; then docker service scale --detach {scale}; else {other}; fi"
    )
}

/// Starts the containers again without any other change.
pub fn restart_script(name: &str) -> String {
    let service = quote(name);
    format!(
        "set -e
copies=$(docker service inspect --format '{{{{if .Spec.Mode.Replicated}}}}{{{{.Spec.Mode.Replicated.Replicas}}}}{{{{end}}}}' {service})
[ \"$copies\" != 0 ] || {{ echo 'The service is stopped. Start it instead.' >&2; exit 1; }}
timeout 300 docker service update --force --quiet {service}"
    )
}

pub struct RegistryAuth {
    pub server: String,
    pub username: String,
    pub password: String,
}

impl RegistryAuth {
    fn header(&self) -> String {
        let body = json!({"username": self.username, "password": self.password, "serveraddress": self.server});
        URL_SAFE.encode(body.to_string())
    }
}

/// Calls the Docker API through `docker system dial-stdio`, which works over SSH and sudo
/// and keeps the request body, with its passwords, out of the process list.
pub async fn api(
    target: &Target,
    method: &str,
    path: &str,
    auth: Option<&RegistryAuth>,
    body: Option<&Value>,
) -> AppResult<(u16, Value)> {
    let body = body.map(Value::to_string).unwrap_or_default();
    let mut request = format!(
        "{method} {path} HTTP/1.1\r\nHost: docker\r\nConnection: close\r\nContent-Type: application/json\r\nContent-Length: {}\r\n",
        body.len()
    );
    if let Some(auth) = auth {
        request += &format!("X-Registry-Auth: {}\r\n", auth.header());
    }
    request += "\r\n";
    request += &body;
    let out = target
        .run(
            &as_root("exec docker system dial-stdio"),
            Input::Open(request.as_bytes()),
            None,
            QUICK,
        )
        .await?;
    if !out.stdout.starts_with("HTTP/1.1 ") {
        return Err(AppError::Remote(format!(
            "Docker did not answer. {}",
            out.stderr.trim()
        )));
    }
    let (status, body) = parse_response(&out.stdout).context("unreadable Docker response")?;
    Ok((status, serde_json::from_str(&body).unwrap_or(Value::Null)))
}

fn parse_response(text: &str) -> Option<(u16, String)> {
    let (head, rest) = text.split_once("\r\n\r\n")?;
    let status = head.split(' ').nth(1)?.parse().ok()?;
    if !head
        .to_ascii_lowercase()
        .contains("transfer-encoding: chunked")
    {
        return Some((status, rest.to_string()));
    }
    let (mut body, mut rest) = (Vec::new(), rest.as_bytes());
    loop {
        let end = rest.windows(2).position(|w| w == b"\r\n")?;
        let size = std::str::from_utf8(&rest[..end]).ok()?;
        let size = usize::from_str_radix(size.split(';').next()?.trim(), 16).ok()?;
        if size == 0 {
            return Some((status, String::from_utf8(body).ok()?));
        }
        rest = &rest[end + 2..];
        body.extend_from_slice(rest.get(..size)?);
        rest = rest.get(size + 2..)?;
    }
}

fn message(value: &Value) -> String {
    value["message"]
        .as_str()
        .unwrap_or("unknown error")
        .to_string()
}

/// Without IPVS in its kernel, as on some small servers and home computers, nothing answers at the
/// address that the containers of a service share. Their own addresses work everywhere.
async fn avoid_shared_address(target: &Target, spec: &mut Value, job: &Job) -> AppResult<()> {
    let endpoint = &mut spec["EndpointSpec"];
    if !endpoint["Mode"].is_null() {
        return Ok(());
    }
    let check = "[ -e /proc/net/ip_vs ] || modprobe ip_vs 2>/dev/null; [ -e /proc/net/ip_vs ] || echo missing";
    if target.root(check).await?.stdout.trim() != "missing" {
        return Ok(());
    }
    let ports = endpoint["Ports"].as_array();
    if ports.is_some_and(|p| p.iter().any(|p| p["PublishMode"] != "host")) {
        job.line("Note: The kernel of this server lacks IPVS, so ports in ingress mode do not work here. Use host mode for them.");
    } else {
        endpoint["Mode"] = "dnsrr".into();
    }
    Ok(())
}

/// Creates or updates the Swarm service and waits until the new version runs.
pub async fn deploy(
    target: &Target,
    mut spec: Value,
    auth: Option<&RegistryAuth>,
    job: &Job,
) -> AppResult<()> {
    let name = spec["Name"].as_str().unwrap_or("").to_string();
    let uses_default_network = spec["TaskTemplate"]["Networks"]
        .as_array()
        .is_some_and(|n| n.iter().any(|n| n["Target"] == "dokploy-network"));
    if uses_default_network
        && api(target, "GET", "/networks/dokploy-network", None, None)
            .await?
            .0
            != 200
    {
        return bad("This server is not ready. Use Prepare server on its Overview tab first.");
    }
    avoid_shared_address(target, &mut spec, job).await?;
    let path = format!("/services/{name}");
    let (mut status, current) = api(target, "GET", &path, None, None).await?;
    let shared = current["Endpoint"]["VirtualIPs"].as_array();
    if spec["EndpointSpec"]["Mode"] == "dnsrr" && shared.is_some_and(|a| !a.is_empty()) {
        // After an update Docker would still hand out the shared address, where nothing answers now.
        job.line("Replacing the service, because containers now reach it in another way.");
        spec["Labels"] = current["Spec"]["Labels"].clone();
        (status, _) = api(target, "DELETE", &path, None, None).await?;
        if status < 300 {
            status = 404;
        }
    }
    let mut version = 0;
    let (status, reply) = match status {
        200 => {
            version = current["Spec"]["TaskTemplate"]["ForceUpdate"]
                .as_i64()
                .unwrap_or(0)
                + 1;
            spec["TaskTemplate"]["ForceUpdate"] = version.into();
            // An update replaces the whole spec, so labels set by other tools are carried over.
            spec["Labels"] = current["Spec"]["Labels"].clone();
            let id = current["ID"].as_str().unwrap_or("");
            let index = &current["Version"]["Index"];
            job.line("Updating the service.");
            api(
                target,
                "POST",
                &format!("/services/{id}/update?version={index}"),
                auth,
                Some(&spec),
            )
            .await?
        }
        404 => {
            job.line("Creating the service.");
            api(target, "POST", "/services/create", auth, Some(&spec)).await?
        }
        _ => (status, current),
    };
    if status >= 300 {
        return Err(AppError::Remote(format!(
            "Docker refused the service: {}",
            message(&reply)
        )));
    }
    let result = wait(target, &spec, &name, version, job).await;
    if result.is_err() {
        job.line("\nRecent log lines:");
        let script = format!(
            "timeout 10 docker service logs --raw --tail 30 {} 2>&1 || true",
            quote(&name)
        );
        target.root_job(&script, None, job).await?;
    }
    result
}

async fn wait(target: &Target, spec: &Value, name: &str, version: i64, job: &Job) -> AppResult<()> {
    let wanted = spec["Mode"]["Replicated"]["Replicas"].as_u64().unwrap_or(1) as usize;
    if wanted == 0 {
        return Ok(());
    }
    let job_mode = is_job(&spec["Mode"]);
    let started = Instant::now();
    let mut stable = 0;
    let mut problem = String::from("it did not become ready");
    while started.elapsed() < Duration::from_secs(300) {
        job.pause(Duration::from_secs(2)).await?;
        let (_, service) = api(target, "GET", &format!("/services/{name}"), None, None).await?;
        let filter = format!("%7B%22service%22%3A%5B%22{name}%22%5D%7D");
        let (_, tasks) = api(
            target,
            "GET",
            &format!("/tasks?filters={filter}"),
            None,
            None,
        )
        .await?;
        let tasks: Vec<&Value> = tasks
            .as_array()
            .map(|t| {
                t.iter()
                    .filter(|t| t["Spec"]["ForceUpdate"].as_i64().unwrap_or(0) == version)
                    .collect()
            })
            .unwrap_or_default();
        let state = |t: &Value| t["Status"]["State"].as_str().unwrap_or("").to_string();
        let failed: Vec<_> = tasks
            .iter()
            .filter(|t| {
                matches!(state(t).as_str(), "failed" | "rejected")
                    || state(t) == "complete" && !job_mode
            })
            .collect();
        // A failed task says why; a waiting one often only says that its port is still in use.
        let error = |t: &Value| match t["Status"]["Err"].as_str() {
            None if state(t) == "complete" => Some("its process ends right after starting".into()),
            error => error.map(str::to_string),
        };
        if let Some(error) = failed
            .iter()
            .find_map(|t| error(t))
            .or_else(|| tasks.iter().find_map(|t| error(t)))
        {
            problem = error;
        }
        let update = service["UpdateStatus"]["State"].as_str().unwrap_or("");
        if update.starts_with("rollback") {
            return Err(AppError::Remote(format!(
                "The new version did not start, so the previous one was kept: {problem}"
            )));
        }
        if update == "paused" || failed.len() >= 3 {
            return Err(AppError::Remote(format!(
                "The service keeps failing: {problem}"
            )));
        }
        let waiting = tasks
            .iter()
            .any(|t| state(t) == "pending" && t["Status"]["Err"].is_string());
        if waiting && started.elapsed() > Duration::from_secs(15) {
            return Err(AppError::Remote(format!(
                "The server cannot place the service: {problem}"
            )));
        }
        let running = tasks
            .iter()
            .filter(|t| {
                state(t) == "running" && t["DesiredState"] == "running"
                    || job_mode && state(t) == "complete"
            })
            .count();
        // Seen running several times in a row, so a process that exits at once is not a success.
        stable = if running >= wanted { stable + 1 } else { 0 };
        if stable >= 3 && update != "updating" {
            return Ok(());
        }
    }
    Err(AppError::Remote(format!(
        "The service was not ready after 5 minutes: {problem}"
    )))
}

/// Shell lines that remove a service and wait for its containers to stop.
pub fn remove_script(name: &str) -> String {
    let q = quote(name);
    let filter = quote(&format!("label=com.docker.swarm.service.name={name}"));
    format!(
        "{}if docker service inspect {q} >/dev/null 2>&1; then docker service rm {q}; fi
i=0
while [ -n \"$(docker ps -q --filter {filter})\" ]; do
  i=$((i+1)); [ $i -gt 60 ] && {{ echo 'The container did not stop in time.' >&2; exit 1; }}; sleep 1
done
old=$(docker ps -aq --filter {filter}); [ -z \"$old\" ] || docker rm -f $old >/dev/null
",
        crate::tunnel::remove_script(name)
    )
}

pub fn remove_volumes_script(service: &Service) -> String {
    service
        .mounts
        .iter()
        .filter(|m| m["type"] == "volume")
        .filter_map(|m| m["volumeName"].as_str())
        .map(|v| {
            let v = quote(v);
            format!("if docker volume inspect {v} >/dev/null 2>&1; then docker volume rm {v}; fi\n")
        })
        .collect()
}

pub type Busy = Arc<Mutex<HashSet<String>>>;

/// Held while something changes a service, so two deployments cannot overlap.
pub struct Lock {
    busy: Busy,
    id: String,
}

impl Drop for Lock {
    fn drop(&mut self) {
        self.busy.lock().unwrap().remove(&self.id);
    }
}

pub fn is_busy(app: &App, id: &str) -> bool {
    app.busy.lock().unwrap().contains(id)
}

pub fn lock(app: &App, id: &str) -> AppResult<Lock> {
    if !app.busy.lock().unwrap().insert(id.into()) {
        return bad("Another action is still running for this service. Wait for it to finish.");
    }
    Ok(Lock {
        busy: app.busy.clone(),
        id: id.into(),
    })
}

#[cfg(test)]
pub mod tests {
    use super::*;

    pub fn service(row: Value) -> Service {
        let scope = |name: &str| Scope {
            id: name.into(),
            name: name.into(),
            env: String::new(),
        };
        Service {
            id: "id1".into(),
            folder: APPS_DIR,
            env: row["env"].as_str().unwrap_or("").into(),
            row,
            project: scope("Shop"),
            environment: scope("production"),
            organization_id: "org".into(),
            mounts: vec![],
            ports: vec![],
            networks: vec![],
            secrets: HashMap::new(),
        }
    }

    fn defaults() -> Defaults {
        Defaults {
            image: "nginx".into(),
            env: vec![("A".into(), "x\ny".into())],
            command: None,
            args: None,
            endpoint: json!({}),
            update: json!({"Order": "start-first"}),
            stop_grace_ns: None,
        }
    }

    #[test]
    fn stored_swarm_settings_win_over_defaults() {
        let s = service(json!({
            "name": "web", "appName": "web-abc", "replicas": 3, "memoryLimit": "1048576",
            "updateConfigSwarm": {"Order": "stop-first"}, "command": "run it", "args": ["a b"],
        }));
        let spec = spec(&s, defaults()).unwrap();
        assert_eq!(spec["UpdateConfig"]["Order"], "stop-first");
        assert_eq!(spec["Mode"]["Replicated"]["Replicas"], 3);
        let task = &spec["TaskTemplate"];
        assert_eq!(task["Resources"]["Limits"]["MemoryBytes"], 1048576);
        assert_eq!(task["ContainerSpec"]["Command"], json!(["run", "it"]));
        assert_eq!(task["ContainerSpec"]["Args"], json!(["a b"]));
        assert_eq!(task["ContainerSpec"]["Env"], json!(["A=x\ny"]));
        assert_eq!(task["Networks"], json!([{"Target": "dokploy-network"}]));
    }

    #[test]
    fn unsafe_names_and_files_are_rejected() {
        assert!(spec(&service(json!({"appName": "../x"})), defaults()).is_err());
        let mut s = service(json!({"appName": "web"}));
        s.mounts = vec![json!({"type": "file", "filePath": "../../passwd", "mountPath": "/x"})];
        assert!(s.write_files().is_err());
        assert!(spec(&s, defaults()).is_err());
    }

    #[test]
    fn reads_plain_and_chunked_responses() {
        let plain = "HTTP/1.1 201 Created\r\nContent-Length: 2\r\n\r\n{}";
        assert_eq!(parse_response(plain), Some((201, "{}".into())));
        let chunked =
            "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n3\r\n[1,\r\n2\r\n2]\r\n0\r\n\r\n";
        assert_eq!(parse_response(chunked), Some((200, "[1,2]".into())));
    }
}
