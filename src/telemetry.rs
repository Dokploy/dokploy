//! Sends the logs and measurements of servers to a monitoring service. Vector collects and sends
//! them; cAdvisor measures the containers.

pub mod api;

use axum::Form;
use axum::extract::{Path, Query, State};
use axum::response::Redirect;
use maud::{Html, html};
use reqwest::{RequestBuilder, Url};
use serde::Deserialize;
use serde_json::{Map, Value, json};
use sqlx::Row;

use crate::access::Actor;
use crate::error::{AppError, AppResult, bad};
use crate::exec::Target;
use crate::jobs::Job;
use crate::orgs::clean_name;
use crate::util::{now_iso, quote, random};
use crate::vaults::{Field, HTTP, Signed, field, optional, secret};
use crate::{App, crypto, jobs, servers, swarm, ui};

const VECTOR: &str = "dokploy-vector";
const VECTOR_IMAGE: &str = "timberio/vector:0.58.0-alpine";
const CADVISOR: &str = "dokploy-cadvisor";
const CADVISOR_IMAGE: &str = "ghcr.io/google/cadvisor:v0.60.6";
const CADVISOR_PORT: u16 = 4510;
const EVERY_SECONDS: u32 = 30;
const DIR: &str = "/etc/dokploy/vector";

const LABELS: [(&str, &str); 8] = [
    ("dokploy.organization.id", "dokploy_organization"),
    ("dokploy.project", "dokploy_project"),
    ("dokploy.project.id", "dokploy_project_id"),
    ("dokploy.environment", "dokploy_environment"),
    ("dokploy.environment.id", "dokploy_environment_id"),
    ("dokploy.application", "dokploy_application"),
    ("dokploy.application.id", "dokploy_application_id"),
    ("dokploy.service", "dokploy_service"),
];

/// These report a size of 0, and the share in use is then no number, which some services refuse.
const NO_DISKS: [&str; 26] = [
    "overlay",
    "tmpfs",
    "squashfs",
    "devtmpfs",
    "nsfs",
    "proc",
    "sysfs",
    "devpts",
    "cgroup",
    "cgroup2",
    "mqueue",
    "hugetlbfs",
    "binfmt_misc",
    "debugfs",
    "tracefs",
    "securityfs",
    "pstore",
    "bpf",
    "configfs",
    "fusectl",
    "autofs",
    "efivarfs",
    "selinuxfs",
    "rpc_pipefs",
    "ramfs",
    "rootfs",
];

/// CloudWatch charges for every metric, so it gets only these.
const FEW_METRICS: [&str; 14] = [
    "cpu_seconds_total",
    "memory_used_bytes",
    "memory_total_bytes",
    "filesystem_used_bytes",
    "filesystem_total_bytes",
    "network_receive_bytes_total",
    "network_transmit_bytes_total",
    "load1",
    "load5",
    "load15",
    "container_cpu_usage_seconds_total",
    "container_memory_usage_bytes",
    "container_network_receive_bytes_total",
    "container_network_transmit_bytes_total",
];

#[derive(Clone, Copy, PartialEq)]
enum Signal {
    Logs,
    Metrics,
}

use Signal::{Logs, Metrics};

impl Signal {
    fn id(self) -> &'static str {
        match self {
            Logs => "logs",
            Metrics => "metrics",
        }
    }
}

const fn optional_secret(key: &'static str, label: &'static str) -> Field {
    let mut field = secret(key, label);
    field.required = false;
    field
}

struct Kind {
    id: &'static str,
    name: &'static str,
    signals: &'static [Signal],
    /// `endpoint`, `apiKey` and `apiSecret` have columns of their own, the others go into `extraConfig`.
    fields: &'static [Field],
    /// Needed or useful for one of the signals only.
    logs: &'static [Field],
    metrics: &'static [Field],
}

const BOTH: &[Signal] = &[Logs, Metrics];

const KINDS: [Kind; 9] = [
    Kind {
        id: "loki",
        name: "Grafana Loki",
        signals: &[Logs],
        fields: &[
            field("endpoint", "Address, such as https://loki.example.com"),
            optional("username", "User name (Grafana Cloud: instance ID)"),
            optional_secret("apiKey", "Password or token"),
            optional("tenantId", "Tenant ID, if Loki has several tenants"),
        ],
        logs: &[],
        metrics: &[],
    },
    Kind {
        id: "prometheus_remote_write",
        name: "Prometheus remote write",
        signals: &[Metrics],
        fields: &[
            field(
                "endpoint",
                "Address, such as http://prometheus.example.com:9090/api/v1/write",
            ),
            optional("username", "User name (Grafana Cloud: instance ID)"),
            optional_secret("apiKey", "Password or token"),
            optional("tenantId", "Tenant ID, for Mimir or Cortex"),
        ],
        logs: &[],
        metrics: &[],
    },
    Kind {
        id: "elasticsearch",
        name: "Elasticsearch or OpenSearch",
        signals: BOTH,
        fields: &[
            field(
                "endpoint",
                "Address, such as https://elastic.example.com:9200",
            ),
            optional("username", "User name (empty for an API key)"),
            optional_secret("apiKey", "Password or API key"),
        ],
        logs: &[optional(
            "index",
            "Index for logs (empty for vector-%Y.%m.%d)",
        )],
        metrics: &[optional(
            "metricsIndex",
            "Index for metrics (empty for dokploy-metrics-%Y.%m.%d)",
        )],
    },
    Kind {
        id: "datadog",
        name: "Datadog",
        signals: BOTH,
        fields: &[
            secret("apiKey", "API key"),
            optional("site", "Site (empty for datadoghq.com)"),
        ],
        logs: &[],
        metrics: &[],
    },
    Kind {
        id: "betterstack",
        name: "Better Stack",
        signals: BOTH,
        fields: &[
            field("endpoint", "Ingesting host"),
            secret("apiKey", "Source token"),
        ],
        logs: &[],
        metrics: &[],
    },
    Kind {
        id: "splunk_hec",
        name: "Splunk HTTP Event Collector",
        signals: BOTH,
        fields: &[
            field(
                "endpoint",
                "Address, such as https://splunk.example.com:8088",
            ),
            secret("apiKey", "HEC token"),
        ],
        logs: &[
            optional("index", "Index for logs"),
            optional("sourcetype", "Source type"),
        ],
        metrics: &[field("metricsIndex", "Index for metrics")],
    },
    Kind {
        id: "aws_cloudwatch",
        name: "AWS CloudWatch",
        signals: BOTH,
        fields: &[
            field("apiKey", "Access key ID"),
            secret("apiSecret", "Secret access key"),
            field("region", "Region, such as eu-central-1"),
        ],
        logs: &[
            field("logGroup", "Log group, such as /dokploy/logs"),
            optional("logStream", "Log stream (empty for one per container)"),
        ],
        metrics: &[field(
            "metricsNamespace",
            "Namespace for metrics, such as OpenDeploy",
        )],
    },
    Kind {
        id: "new_relic",
        name: "New Relic",
        signals: &[Metrics],
        fields: &[
            secret("apiKey", "License key"),
            field("accountId", "Account ID"),
            optional("region", "Region, us or eu (empty for us)"),
        ],
        logs: &[],
        metrics: &[],
    },
    Kind {
        id: "influxdb",
        name: "InfluxDB",
        signals: &[Metrics],
        fields: &[
            field(
                "endpoint",
                "Address, such as http://influxdb.example.com:8086",
            ),
            field("org", "Organization"),
            field("bucket", "Bucket, or database in version 3"),
            secret("apiKey", "API token"),
        ],
        logs: &[],
        metrics: &[],
    },
];

struct Provider {
    id: String,
    name: String,
    kind: &'static Kind,
    signals: Vec<String>,
    /// All fields by their key, decrypted.
    config: Map<String, Value>,
    enabled: bool,
}

/// A text in Vector's own language, which does not know all escapes of JSON.
fn literal(text: &str) -> String {
    let text: String = text.chars().filter(|c| !c.is_control()).collect();
    Value::from(text).to_string()
}

fn with_scheme(address: &str) -> String {
    let address = address.trim().trim_end_matches('/');
    if address.starts_with("http://") || address.starts_with("https://") {
        address.into()
    } else {
        format!("https://{address}")
    }
}

impl Provider {
    fn get(&self, key: &str) -> &str {
        self.config.get(key).and_then(Value::as_str).unwrap_or("")
    }

    fn or<'a>(&'a self, key: &str, fallback: &'a str) -> &'a str {
        match self.get(key) {
            "" => fallback,
            value => value,
        }
    }

    fn sends(&self, signal: Signal) -> bool {
        self.signals.iter().any(|s| s == signal.id())
    }

    fn address(&self) -> String {
        with_scheme(self.get("endpoint"))
    }

    fn site(&self) -> &str {
        self.or("site", "datadoghq.com")
            .trim_start_matches("https://")
            .trim_start_matches("http://")
            .trim_end_matches('/')
    }

    /// Sign-in with a user name and password, for Vector.
    fn basic(&self) -> Value {
        json!({"strategy": "basic", "user": self.get("username"), "password": self.get("apiKey")})
    }

    /// A step that prepares the data for the service.
    fn transform(&self, signal: Signal) -> Option<Value> {
        let source = match (self.kind.id, signal) {
            ("datadog", Logs) => {
                let tags = [
                    "dokploy_project",
                    "dokploy_environment",
                    "dokploy_application",
                    "dokploy_organization",
                    "dokploy_server",
                ];
                let tags: String = tags
                    .iter()
                    .map(|t| format!("if .{t} != \"\" {{ tags = push(tags, \"{t}:\" + replace(to_string!(.{t}), \",\", \"_\")) }}\n"))
                    .collect();
                format!("tags = []\n{tags}.ddtags = join!(tags, \",\")")
            }
            ("betterstack", Logs) => ".dt = del(.timestamp)".into(),
            // Labels such as "a" and "a.b" cannot both be fields of one document.
            ("elasticsearch", Logs) => "if exists(.label) { .label = encode_json(.label) }".into(),
            ("aws_cloudwatch", Metrics) => format!(
                "if !includes({}, .name) {{ abort }}\n.namespace = {}",
                json!(FEW_METRICS),
                literal(self.get("metricsNamespace"))
            ),
            _ => return None,
        };
        Some(json!({"type": "remap", "drop_on_abort": true, "source": source}))
    }

    /// Where Vector sends the data.
    fn sink(&self, signal: Signal) -> Value {
        let key = self.get("apiKey");
        let mut sink = match (self.kind.id, signal) {
            ("loki", _) => {
                let labels: Map<String, Value> = [
                    "dokploy_project",
                    "dokploy_environment",
                    "dokploy_application",
                    "dokploy_organization",
                    "dokploy_server",
                ]
                .iter()
                .map(|l| (l.to_string(), format!("{{{{ {l} }}}}").into()))
                .collect();
                json!({"type": "loki", "endpoint": self.address(), "encoding": {"codec": "json"}, "labels": labels})
            }
            ("prometheus_remote_write", _) => json!({
                "type": "prometheus_remote_write", "endpoint": self.get("endpoint"),
                // The check is an empty request, which Prometheus answers with an error.
                "healthcheck": {"enabled": false},
            }),
            ("elasticsearch", _) => {
                let mut sink = json!({"type": "elasticsearch", "endpoints": [self.address()], "api_version": "v8"});
                let index = match signal {
                    Logs => self.get("index"),
                    Metrics => self.or("metricsIndex", "dokploy-metrics-%Y.%m.%d"),
                };
                if !index.is_empty() {
                    sink["bulk"] = json!({"index": index});
                }
                if !self.get("username").is_empty() {
                    sink["auth"] = self.basic();
                } else if !key.is_empty() {
                    sink["request"] =
                        json!({"headers": {"Authorization": format!("ApiKey {key}")}});
                }
                sink
            }
            ("datadog", _) => {
                let kind = match signal {
                    Logs => "datadog_logs",
                    Metrics => "datadog_metrics",
                };
                json!({"type": kind, "default_api_key": key, "site": self.site()})
            }
            ("betterstack", _) => {
                let path = if signal == Metrics { "metrics" } else { "" };
                json!({
                    "type": "http", "method": "post", "uri": format!("{}/{path}", self.address()),
                    "encoding": {"codec": "json"}, "compression": "gzip",
                    "auth": {"strategy": "bearer", "token": key},
                })
            }
            ("splunk_hec", Metrics) => json!({
                "type": "splunk_hec_metrics", "endpoint": self.address(), "default_token": key,
                "index": self.get("metricsIndex"), "source": "dokploy", "sourcetype": "dokploy:metrics",
            }),
            ("splunk_hec", Logs) => {
                let mut sink = json!({
                    "type": "splunk_hec_logs", "endpoint": self.address(), "default_token": key,
                    "encoding": {"codec": "json"},
                });
                for name in ["index", "sourcetype"] {
                    if !self.get(name).is_empty() {
                        sink[name] = self.get(name).into();
                    }
                }
                sink
            }
            ("aws_cloudwatch", _) => {
                let mut sink = match signal {
                    Logs => json!({
                        "type": "aws_cloudwatch_logs", "group_name": self.get("logGroup"),
                        "stream_name": self.or("logStream", "{{ container_name }}"),
                        "encoding": {"codec": "json"},
                    }),
                    Metrics => json!({
                        "type": "aws_cloudwatch_metrics", "default_namespace": self.get("metricsNamespace"),
                    }),
                };
                sink["region"] = self.get("region").into();
                sink["auth"] =
                    json!({"access_key_id": key, "secret_access_key": self.get("apiSecret")});
                sink
            }
            ("new_relic", _) => json!({
                "type": "new_relic", "api": "metrics", "license_key": key,
                "account_id": self.get("accountId"), "region": self.or("region", "us"),
            }),
            _ => json!({
                "type": "influxdb_metrics", "endpoint": self.address(), "org": self.get("org"),
                "bucket": self.get("bucket"), "token": key, "default_namespace": "dokploy", "version": "2",
            }),
        };
        if matches!(self.kind.id, "loki" | "prometheus_remote_write") {
            if !self.get("tenantId").is_empty() {
                sink["tenant_id"] = self.get("tenantId").into();
            }
            let bearer = self.kind.id != "loki" && self.get("username").is_empty();
            if !key.is_empty() {
                sink["auth"] = match bearer {
                    true => json!({"strategy": "bearer", "token": key}),
                    false => self.basic(),
                };
            }
        }
        // Data waits on the disk while the service cannot be reached. This is the smallest size Vector allows.
        sink["buffer"] = json!({"type": "disk", "max_size": 268_435_488, "when_full": "block"});
        sink
    }

    async fn send(&self, request: RequestBuilder) -> AppResult<(u16, String)> {
        match request.send().await {
            Ok(answer) => Ok((
                answer.status().as_u16(),
                answer.text().await.unwrap_or_default(),
            )),
            Err(e) if e.is_timeout() => bad(format!("{} did not answer in 15 seconds.", self.name)),
            Err(_) => bad(format!("{} could not be reached.", self.name)),
        }
    }

    /// Fails unless the service accepts the request.
    async fn expect(&self, request: RequestBuilder, what: &str) -> AppResult<()> {
        match self.send(request).await?.0 {
            200..300 => Ok(()),
            401 | 403 => bad(format!(
                "{} refused the {what}: the key or password is wrong, or lacks this right.",
                self.name
            )),
            404 => bad(format!(
                "{} knows no such place for the {what}. Check the address and the other fields.",
                self.name
            )),
            status => bad(format!(
                "{} refused the {what} with status {status}.",
                self.name
            )),
        }
    }

    fn aws(
        &self,
        service: &str,
        content: &str,
        action: Option<&str>,
        body: String,
    ) -> RequestBuilder {
        let region = self.get("region");
        let host = format!("{service}.{region}.amazonaws.com");
        let time = chrono::Utc::now().format("%Y%m%dT%H%M%SZ").to_string();
        let mut headers = vec![
            ("content-type", content),
            ("host", host.as_str()),
            ("x-amz-date", time.as_str()),
        ];
        headers.extend(action.map(|a| ("x-amz-target", a)));
        let authorization = Signed {
            method: "POST",
            path: "/",
            query: "",
            headers: &headers,
            body: &body,
            region,
            service,
            time: &time,
        }
        .authorization(self.get("apiKey"), self.get("apiSecret"));
        let mut request = HTTP
            .post(format!("https://{host}/"))
            .header("authorization", authorization);
        for (name, value) in headers.into_iter().filter(|(name, _)| *name != "host") {
            request = request.header(name, value);
        }
        request.body(body)
    }

    /// Sends one test entry where the service has no other way to check.
    async fn test(&self) -> AppResult<()> {
        let (base, key) = (self.address(), self.get("apiKey"));
        let user = self.get("username");
        let now = chrono::Utc::now().timestamp();
        let tenant = |request: RequestBuilder| match self.get("tenantId") {
            "" => request,
            tenant => request.header("X-Scope-OrgID", tenant),
        };
        match self.kind.id {
            "loki" => {
                let entry = json!({"streams": [{"stream": {"dokploy_test": "true"}, "values": [[format!("{now}000000000"), "OpenDeploy connection test"]]}]});
                let mut request =
                    tenant(HTTP.post(format!("{base}/loki/api/v1/push")).json(&entry));
                if !key.is_empty() {
                    request = request.basic_auth(user, Some(key));
                }
                self.expect(request, "test entry").await
            }
            "prometheus_remote_write" => {
                let mut request = tenant(HTTP.post(self.get("endpoint")))
                    .header("Content-Type", "application/x-protobuf")
                    .header("Content-Encoding", "snappy")
                    .header("X-Prometheus-Remote-Write-Version", "0.1.0");
                request = match (key, user) {
                    ("", _) => request,
                    (key, "") => request.bearer_auth(key),
                    (key, user) => request.basic_auth(user, Some(key)),
                };
                // Status 400 only complains about the empty body, so the address and key are right.
                match self.send(request.body("")).await?.0 {
                    200..300 | 400 => Ok(()),
                    401 | 403 => bad(format!("{} refused the user name or password.", self.name)),
                    404 | 405 => bad(format!(
                        "{} does not take metrics at this address. Check the path.",
                        self.name
                    )),
                    status => bad(format!("{} answered with status {status}.", self.name)),
                }
            }
            "elasticsearch" => {
                let request = HTTP.get(format!("{base}/_cluster/health"));
                let request = match (key, user) {
                    ("", _) => request,
                    (key, "") => request.header("Authorization", format!("ApiKey {key}")),
                    (key, user) => request.basic_auth(user, Some(key)),
                };
                self.expect(request, "question about its health").await
            }
            "datadog" => {
                let request = HTTP
                    .get(format!("https://api.{}/api/v1/validate", self.site()))
                    .header("DD-API-KEY", key);
                self.expect(request, "API key").await
            }
            "betterstack" => {
                if self.sends(Logs) {
                    let entry =
                        json!({"message": "OpenDeploy connection test", "dokploy_test": true});
                    let request = HTTP.post(format!("{base}/")).bearer_auth(key).json(&entry);
                    self.expect(request, "test entry").await?;
                }
                if self.sends(Metrics) {
                    let metric = json!([{"name": "dokploy_test", "gauge": {"value": 1}}]);
                    let request = HTTP
                        .post(format!("{base}/metrics"))
                        .bearer_auth(key)
                        .json(&metric);
                    self.expect(request, "test metric").await?;
                }
                Ok(())
            }
            "splunk_hec" => {
                let token = format!("Splunk {key}");
                if self.sends(Logs) {
                    let request = HTTP
                        .get(format!("{base}/services/collector/health"))
                        .header("Authorization", &token);
                    self.expect(request, "question about its health").await?;
                }
                if self.sends(Metrics) {
                    let index = self.get("metricsIndex");
                    let metric = json!({"time": now, "event": "metric", "source": "dokploy", "index": index,
                        "fields": {"metric_name": "dokploy.test", "_value": 1}});
                    let request = HTTP
                        .post(format!("{base}/services/collector"))
                        .header("Authorization", &token)
                        .json(&metric);
                    let (status, body) = self.send(request).await?;
                    let body: Value = serde_json::from_str(&body).unwrap_or(Value::Null);
                    if body["code"] == 7 {
                        return bad(format!("The token may not write to the index {index}."));
                    }
                    if !(200..300).contains(&status) || body["code"].as_i64().unwrap_or(0) != 0 {
                        return bad(format!(
                            "{} refused the test metric with status {status}. {}",
                            self.name,
                            body["text"].as_str().unwrap_or("")
                        ));
                    }
                }
                Ok(())
            }
            "aws_cloudwatch" => {
                if self.sends(Logs) {
                    let body =
                        json!({"logGroupNamePrefix": self.get("logGroup"), "limit": 1}).to_string();
                    let request = self.aws(
                        "logs",
                        "application/x-amz-json-1.1",
                        Some("Logs_20140328.DescribeLogGroups"),
                        body,
                    );
                    self.expect(request, "question about the log group").await?;
                }
                if self.sends(Metrics) {
                    let form = [
                        ("Action", "PutMetricData"),
                        ("Version", "2010-08-01"),
                        ("Namespace", self.get("metricsNamespace")),
                        ("MetricData.member.1.MetricName", "dokploy_connection_test"),
                        ("MetricData.member.1.Value", "1"),
                    ];
                    let encoded = Url::parse_with_params("http://form", form);
                    let body = encoded
                        .ok()
                        .and_then(|u| u.query().map(str::to_string))
                        .unwrap_or_default();
                    let request = self.aws(
                        "monitoring",
                        "application/x-www-form-urlencoded",
                        None,
                        body,
                    );
                    self.expect(request, "test metric").await?;
                }
                Ok(())
            }
            "new_relic" => {
                let host = match self.get("region") {
                    "eu" => "metric-api.eu.newrelic.com",
                    _ => "metric-api.newrelic.com",
                };
                let metric = json!([{"metrics": [{"name": "dokploy.test", "type": "gauge", "value": 1, "timestamp": now}]}]);
                let request = HTTP
                    .post(format!("https://{host}/metric/v1"))
                    .header("Api-Key", key)
                    .json(&metric);
                self.expect(request, "test metric").await
            }
            _ => {
                let request = HTTP
                    .post(format!("{base}/api/v2/write"))
                    .query(&[
                        ("org", self.get("org")),
                        ("bucket", self.get("bucket")),
                        ("precision", "s"),
                    ])
                    .header("Authorization", format!("Token {key}"))
                    .body(format!("dokploy_test value=1 {now}"));
                self.expect(request, "test metric").await
            }
        }
    }
}

/// Vector's settings. Only containers of `organization` are sent, if it is given.
fn settings(providers: &[Provider], organization: Option<&str>, server: &str) -> Value {
    let (mut sources, mut transforms, mut sinks) = (Map::new(), Map::new(), Map::new());
    for signal in [Logs, Metrics] {
        let users: Vec<&Provider> = providers.iter().filter(|p| p.sends(signal)).collect();
        if users.is_empty() {
            continue;
        }
        let mut last = format!("{}_labeled", signal.id());
        let (inputs, source, own) = match signal {
            Logs => {
                sources.insert(
                    "containers".into(),
                    json!({"type": "docker_logs", "docker_host": "unix:///var/run/docker.sock"}),
                );
                let labels: String = LABELS
                    .iter()
                    .map(|(label, name)| format!("\n.{name} = .label.\"{label}\" || \"\""))
                    .collect();
                (
                    json!(["containers"]),
                    format!(".dokploy_server = {}{labels}", literal(server)),
                    ".dokploy_organization == ",
                )
            }
            Metrics => {
                sources.insert(
                    "machine".into(),
                    json!({
                        "type": "host_metrics", "scrape_interval_secs": EVERY_SECONDS,
                        "collectors": ["cpu", "memory", "disk", "filesystem", "network", "load", "host"],
                        "filesystem": {"filesystems": {"excludes": NO_DISKS}},
                        "network": {"devices": {"excludes": ["veth*", "br-*", "docker*"]}},
                    }),
                );
                sources.insert(
                    "containers_load".into(),
                    json!({
                        "type": "prometheus_scrape", "endpoints": [format!("http://127.0.0.1:{CADVISOR_PORT}/metrics")],
                        "scrape_interval_secs": EVERY_SECONDS, "scrape_timeout_secs": 10,
                    }),
                );
                let labels: String = LABELS
                    .iter()
                    .map(|(label, name)| {
                        let label = label.replace('.', "_");
                        format!("value = del(.tags.container_label_{label})\nif is_string(value) && value != \"\" {{ .tags.{name} = value }}\n")
                    })
                    .collect();
                (
                    json!(["machine", "containers_load"]),
                    // cAdvisor also reports on itself.
                    format!(
                        "if .namespace != \"host\" && !starts_with(string!(.name), \"container_\") {{ abort }}\n.tags.dokploy_server = {}\n{labels}del(.tags.id)",
                        literal(server)
                    ),
                    ".namespace == \"host\" || .tags.dokploy_organization == ",
                )
            }
        };
        transforms.insert(
            last.clone(),
            json!({"type": "remap", "inputs": inputs, "drop_on_abort": true, "source": source}),
        );
        if let Some(organization) = organization {
            let next = format!("{}_own", signal.id());
            let condition = format!("{own}{}", literal(organization));
            transforms.insert(
                next.clone(),
                json!({"type": "filter", "inputs": [last], "condition": condition}),
            );
            last = next;
        }
        for p in users {
            let name = format!("{}_{}", signal.id(), p.id);
            let mut input = last.clone();
            if let Some(mut transform) = p.transform(signal) {
                input = format!("{name}_prepared");
                transform["inputs"] = json!([last]);
                transforms.insert(input.clone(), transform);
            }
            let mut sink = p.sink(signal);
            sink["inputs"] = json!([input]);
            sinks.insert(name, sink);
        }
    }
    json!({"data_dir": "/var/lib/vector", "sources": sources, "transforms": transforms, "sinks": sinks})
}

fn service(name: &str, container: Value) -> Value {
    json!({
        "Name": name,
        "TaskTemplate": {
            "ContainerSpec": container,
            "Networks": [{"Target": "host"}],
            "Placement": {"Constraints": ["node.role==manager"]},
        },
        "Mode": {"Replicated": {"Replicas": 1}},
    })
}

fn bind(source: &str, target: &str, read_only: bool) -> Value {
    json!({"Type": "bind", "Source": source, "Target": target, "ReadOnly": read_only})
}

fn vector_service() -> Value {
    service(
        VECTOR,
        json!({
            "Image": VECTOR_IMAGE,
            "Args": ["--config", "/etc/vector/vector.json"],
            "Env": ["PROCFS_ROOT=/host/proc", "SYSFS_ROOT=/host/sys"],
            "Mounts": [
                bind("/var/run/docker.sock", "/var/run/docker.sock", true),
                bind(DIR, "/etc/vector", true),
                bind(&format!("{DIR}/data"), "/var/lib/vector", false),
                bind("/proc", "/host/proc", true),
                bind("/sys", "/host/sys", true),
            ],
        }),
    )
}

fn cadvisor_service(containerd: &str) -> Value {
    let labels: Vec<&str> = LABELS.iter().map(|(label, _)| *label).collect();
    service(
        CADVISOR,
        json!({
            "Image": CADVISOR_IMAGE,
            "Args": [
                "--listen_ip=127.0.0.1",
                format!("--port={CADVISOR_PORT}"),
                format!("--containerd={containerd}"),
                "--docker_only=true",
                "--store_container_labels=false",
                format!("--whitelisted_container_labels={}", labels.join(",")),
                format!("--housekeeping_interval={EVERY_SECONDS}s"),
                "--storage_duration=1m0s",
                "--event_storage_event_limit=default=0",
                "--event_storage_age_limit=default=0",
                "--disable_metrics=advtcp,cpu_topology,cpuset,hugetlb,memory_numa,oom_event,percpu,perf_event,process,referenced_memory,resctrl,sched,tcp,udp",
            ],
            // The image checks its usual port, and Swarm would restart the container again and again.
            "HealthCheck": {"Test": ["NONE"]},
            "Mounts": [
                bind("/", "/rootfs", true),
                bind("/run", "/run", true),
                bind("/sys", "/sys", true),
                bind("/var/lib/docker", "/var/lib/docker", true),
            ],
        }),
    )
}

/// Replaces keys and passwords, longest first, so that no part of one is left over.
fn hide(text: &str, providers: &[Provider]) -> String {
    let mut secrets: Vec<&str> = providers
        .iter()
        .flat_map(|p| {
            let fields = p.kind.fields.iter().filter(|f| f.secret);
            fields.map(|f| p.get(f.key))
        })
        .filter(|s| !s.is_empty())
        .collect();
    secrets.sort_by_key(|s| std::cmp::Reverse(s.len()));
    let start = text.to_string();
    secrets.iter().fold(start, |t, s| t.replace(s, "[hidden]"))
}

fn provider(row: &sqlx::postgres::PgRow) -> AppResult<Option<Provider>> {
    let kind: String = row.get(2);
    let Some(kind) = KINDS.iter().find(|k| k.id == kind) else {
        return Ok(None);
    };
    let extra: Option<Value> = row.get(7);
    let mut config = match extra {
        Some(Value::Object(map)) => map,
        _ => Map::new(),
    };
    for (key, column) in [("endpoint", 4), ("apiKey", 5), ("apiSecret", 6)] {
        let value = swarm::decrypt(row.get::<Option<&str>, _>(column))?;
        config.insert(key.into(), value.into());
    }
    Ok(Some(Provider {
        id: row.get(0),
        name: row.get(1),
        kind,
        signals: row.get(3),
        config,
        enabled: row.get(8),
    }))
}

async fn all(app: &App, org: &str) -> AppResult<Vec<Provider>> {
    let rows = sqlx::query(
        r#"select "telemetryProviderId", name, "providerType"::text, signals, endpoint, "apiKey", "apiSecret", "extraConfig", enabled
           from "telemetryProvider" where "organizationId" = $1 order by name"#,
    )
    .bind(org)
    .fetch_all(&app.pool)
    .await?;
    let mut providers = Vec::new();
    for row in &rows {
        providers.extend(provider(row)?);
    }
    Ok(providers)
}

async fn find(app: &App, org: &str, id: &str) -> AppResult<Provider> {
    let all = all(app, org).await?;
    all.into_iter()
        .find(|p| p.id == id)
        .ok_or(AppError::NotFound)
}

/// The providers that a server sends to.
async fn chosen(app: &App, actor: &Actor, server: &str) -> AppResult<Vec<String>> {
    let ids: Option<Vec<String>> = if server == "local" {
        sqlx::query_scalar(
            r#"select "telemetryProviderIds" from "webServerSettings" where "vectorAgentOrganizationId" = $1 limit 1"#,
        )
        .bind(&actor.org_id)
        .fetch_optional(&app.pool)
        .await?
    } else {
        sqlx::query_scalar(
            r#"select "telemetryProviderIds" from server where "serverId" = $1 and "organizationId" = $2"#,
        )
        .bind(server)
        .bind(&actor.org_id)
        .fetch_optional(&app.pool)
        .await?
    };
    Ok(ids.unwrap_or_default())
}

/// Whether a server still has the agent, which must be removed before the server is.
pub async fn in_use(app: &App, actor: &Actor, server: &str) -> AppResult<bool> {
    Ok(!chosen(app, actor, server).await?.is_empty())
}

async fn choose(app: &App, actor: &Actor, server: &str, ids: &[String]) -> AppResult<()> {
    if server == "local" {
        sqlx::query(
            r#"update "webServerSettings" set "telemetryProviderIds" = $1,
                 "vectorAgentOrganizationId" = case when cardinality($1) = 0 then null else $2 end"#,
        )
        .bind(ids)
        .bind(&actor.org_id)
        .execute(&app.pool)
        .await?;
    } else {
        sqlx::query(
            r#"update server set "telemetryProviderIds" = $1 where "serverId" = $3 and "organizationId" = $2"#,
        )
        .bind(ids)
        .bind(&actor.org_id)
        .bind(server)
        .execute(&app.pool)
        .await?;
    }
    Ok(())
}

/// Makes a server match what is saved for it.
async fn apply(app: &App, actor: &Actor, server: &str, job: &Job) -> AppResult<()> {
    let _lock = swarm::lock(app, &format!("telemetry:{server}"))?;
    let (view, target) = servers::open(app, actor, server).await?;
    let ids = chosen(app, actor, server).await?;
    let mut providers = all(app, &actor.org_id).await?;
    providers.retain(|p| p.enabled && ids.contains(&p.id));
    job.line(&format!("Server: {}", view.name));
    if providers.is_empty() {
        let script = format!(
            "{}{}rm -rf {DIR}\necho 'Nothing is sent any more.'",
            remove(CADVISOR),
            remove(VECTOR)
        );
        return target.root_job(&script, None, job).await;
    }
    let pull = |image: &str| {
        format!("docker image inspect {image} >/dev/null 2>&1 || docker pull -q {image}\n")
    };
    let metrics = providers.iter().any(|p| p.sends(Metrics));
    let mut images = format!("set -e\n{}", pull(VECTOR_IMAGE));
    if metrics {
        images += &pull(CADVISOR_IMAGE);
    }
    target.root_job(&images, None, job).await?;

    // Only an organization that owns this machine deploys to it, but its data is still kept apart.
    let organization = (server == "local").then_some(actor.org_id.as_str());
    let config = settings(&providers, organization, &view.name);
    let script = format!(
        "set -e
umask 077
mkdir -p {DIR}/data
chmod 700 {DIR} {DIR}/data
printf %s {} > {DIR}/new.json
if ! out=$(docker run --rm -v /var/run/docker.sock:/var/run/docker.sock:ro -v {DIR}/new.json:/etc/vector/vector.json:ro {VECTOR_IMAGE} validate --skip-healthchecks /etc/vector/vector.json 2>&1); then
  rm -f {DIR}/new.json
  printf '%s\\n' \"$out\" >&2
  exit 1
fi
mv {DIR}/new.json {DIR}/vector.json",
        quote(&config.to_string())
    );
    if let Err(e) = target.root_secret(&script).await?.ok() {
        return Err(AppError::Remote(hide(
            &format!("The settings are not valid. {}", jobs::reason(&e)),
            &providers,
        )));
    }
    if metrics {
        job.line("Measuring the containers:");
        // Docker starts a containerd of its own where the system has none.
        let find = "[ -S /run/containerd/containerd.sock ] || [ ! -S /run/docker/containerd/containerd.sock ] || printf docker/";
        let own = target.root(find).await?.ok()?;
        let containerd = format!("/run/{}containerd/containerd.sock", own.trim());
        swarm::deploy(&target, cadvisor_service(&containerd), None, job).await?;
    } else {
        target.root_job(&remove(CADVISOR), None, job).await?;
    }
    job.line("Sending the data:");
    swarm::deploy(&target, vector_service(), None, job).await?;
    job.line("Done. Data arrives within a minute.");
    Ok(())
}

fn remove(service: &str) -> String {
    format!(
        "if docker service inspect {service} >/dev/null 2>&1; then docker service rm {service} >/dev/null; \
i=0; while [ -n \"$(docker ps -q --filter label=com.docker.swarm.service.name={service})\" ] && [ $i -lt 60 ]; do i=$((i+1)); sleep 1; done; fi\n"
    )
}

/// The servers that send to a provider.
async fn users(app: &App, actor: &Actor, id: &str) -> AppResult<Vec<String>> {
    let mut found: Vec<String> = sqlx::query_scalar(
        r#"select "serverId" from server where "organizationId" = $1 and $2 = any("telemetryProviderIds") order by name"#,
    )
    .bind(&actor.org_id)
    .bind(id)
    .fetch_all(&app.pool)
    .await?;
    if chosen(app, actor, "local").await?.iter().any(|p| p == id) {
        found.insert(0, "local".into());
    }
    Ok(found)
}

/// Brings a changed provider to the servers that use it.
async fn apply_all(app: &App, actor: &Actor, servers: Vec<String>) -> AppResult<Redirect> {
    if servers.is_empty() {
        return Ok(Redirect::to("/telemetry"));
    }
    let (state, person) = (app.clone(), actor.clone());
    let url = jobs::spawn(app, actor, "Update telemetry".into(), |job| async move {
        let mut failed = 0;
        for server in servers {
            if let Err(e) = apply(&state, &person, &server, &job).await {
                job.line(&jobs::describe(e));
                failed += 1;
            }
        }
        match failed {
            0 => Ok(()),
            1 => bad("One server could not be updated. Save its choice again to retry."),
            n => bad(format!(
                "{n} servers could not be updated. Save their choice again to retry."
            )),
        }
    })
    .await?;
    Ok(Redirect::to(&url))
}

fn fields(kind: &Kind, saved: Option<&Provider>) -> Html {
    let input = |f: &Field| {
        let value = saved.map_or("", |p| p.get(f.key));
        html! {
            @if f.secret {
                label { (f.label) input name=(f.key) type="password" autocomplete="new-password" required[f.required && saved.is_none()]
                    placeholder=[(!value.is_empty()).then_some("Saved. Leave empty to keep it.")]; }
            } @else {
                label { (f.label) input name=(f.key) value=(value) autocapitalize="off"; }
            }
        }
    };
    html! {
        input type="hidden" name="kind" value=(kind.id);
        label { "Name" input name="name" required maxlength="100" value=(saved.map_or(kind.name, |p| &p.name)); }
        @for f in kind.fields { (input(f)) }
        @if kind.signals.len() > 1 {
            fieldset {
                legend { "What it receives" }
                label.check { input type="checkbox" name="logs" value="on" checked[saved.is_none_or(|p| p.sends(Logs))]; "Logs of the containers" }
                @for f in kind.logs { (input(f)) }
                label.check { input type="checkbox" name="metrics" value="on" checked[saved.is_some_and(|p| p.sends(Metrics))]; "Load of the servers and containers" }
                @for f in kind.metrics { (input(f)) }
            }
        } @else {
            input type="hidden" name=(kind.signals[0].id()) value="on";
        }
        label.check { input type="checkbox" name="enabled" value="on" checked[saved.is_none_or(|p| p.enabled)]; "Switched on" }
    }
}

fn receives(p: &Provider) -> &'static str {
    match (p.sends(Logs), p.sends(Metrics)) {
        (true, true) => "logs and load",
        (true, false) => "logs",
        _ => "load",
    }
}

#[derive(Deserialize)]
pub struct NewKind {
    #[serde(default)]
    new: String,
}

pub async fn list(
    State(app): State<App>,
    actor: Actor,
    Query(query): Query<NewKind>,
) -> AppResult<Html> {
    let providers = all(&app, &actor.org_id).await?;
    let mut rows = Vec::new();
    for (id, name) in servers::all(&app, &actor).await? {
        let ids = chosen(&app, &actor, &id).await?;
        let names: Vec<&str> = providers
            .iter()
            .filter(|p| ids.contains(&p.id))
            .map(|p| p.name.as_str())
            .collect();
        rows.push((id, name, names.join(", ")));
    }
    Ok(ui::page(
        &actor,
        "Logs & Metrics",
        html! {
            p { "Your servers can send the logs of their containers and their load to a monitoring service. Add the service here, then choose what each server sends." }
            @if !providers.is_empty() && !rows.is_empty() {
                h2 { "Servers" }
                (ui::table(&["Server", "Sends to"], html! {
                    @for (id, name, names) in &rows {
                        tr { td { a href=(format!("/telemetry/servers/{id}")) { (name) } } td { @if names.is_empty() { span.muted { "Nothing" } } @else { (names) } } }
                    }
                }))
            }
            @for p in &providers {
                h2 { (p.name) }
                p { (p.kind.name) ", receives " (receives(p)) " " @if !p.enabled { (ui::badge("off")) } }
                (ui::action(&format!("/telemetry/{}/test", p.id), "Test", None, &[]))
                details {
                    summary { "Edit" }
                    form method="post" action=(format!("/telemetry/{}", p.id)) { (fields(p.kind, Some(p))) button { "Save service" } }
                }
                (ui::action(&format!("/telemetry/{}/delete", p.id), "Delete", Some(&format!("Delete {} and stop sending to it?", p.name)), &[]))
            }
            h2 { "Add a service" }
            @if let Some(kind) = KINDS.iter().find(|k| k.id == query.new) {
                form method="post" action="/telemetry" { h3 { (kind.name) } (fields(kind, None)) button { "Add service" } }
                p { a href="/telemetry" { "Another kind" } }
            } @else {
                form method="get" action="/telemetry" {
                    label { "Kind" select name="new" { @for k in &KINDS { option value=(k.id) { (k.name) } } } }
                    button { "Continue" }
                }
            }
        },
    ))
}

type Pairs = Vec<(String, String)>;

fn read_input(form: &Pairs, old: Option<Provider>) -> AppResult<Provider> {
    let get = |key: &str| {
        let pair = form.iter().find(|(k, _)| k == key);
        pair.map_or("", |(_, v)| v.trim())
    };
    let Some(kind) = KINDS.iter().find(|k| k.id == get("kind")) else {
        return bad("Choose one of the kinds in the list.");
    };
    if old.as_ref().is_some_and(|o| o.kind.id != kind.id) {
        return bad("Add a new service to use another kind.");
    }
    let signals: Vec<String> = kind
        .signals
        .iter()
        .map(|s| s.id().to_string())
        .filter(|s| get(s) == "on")
        .collect();
    let on = |signal: Signal| signals.iter().any(|s| s == signal.id());
    if signals.is_empty() {
        return bad("Choose whether it receives logs, load, or both.");
    }
    let mut config = Map::new();
    let groups = [
        (kind.fields, true),
        (kind.logs, on(Logs)),
        (kind.metrics, on(Metrics)),
    ];
    for (f, needed) in groups
        .iter()
        .flat_map(|(g, n)| g.iter().map(move |f| (f, *n)))
    {
        let mut value = get(f.key);
        if value.chars().any(char::is_control) {
            return bad(format!("{} is not valid.", f.label));
        }
        if let (Some(old), true, "") = (&old, f.secret, value) {
            value = old.get(f.key);
            // The key must not go to an address that it was not entered for.
            let place = |k: &str| old.get(k) == get(k);
            if !value.is_empty() && !(place("endpoint") && place("site")) {
                return bad("Enter the key or password again, because the address has changed.");
            }
        }
        if value.is_empty() && f.required && needed {
            return bad(format!("{} is missing.", f.label));
        }
        let valid = match (f.key, value) {
            (_, "") => true,
            ("endpoint", v) => {
                let full = Url::parse(&with_scheme(v));
                // Prometheus gets the address exactly as it is written.
                let whole = kind.id != "prometheus_remote_write" || v.starts_with("http");
                whole && full.is_ok_and(|u| u.has_host() && u.password().is_none())
            }
            ("region", v) if kind.id == "new_relic" => matches!(v, "us" | "eu"),
            ("region" | "accountId", v) => v.chars().all(|c| c.is_ascii_alphanumeric() || c == '-'),
            ("site", v) => {
                let v = v.trim_start_matches("https://").trim_end_matches('/');
                v.chars()
                    .all(|c| c.is_ascii_alphanumeric() || "-.".contains(c))
            }
            ("metricsNamespace", v) => !v.starts_with("AWS/"),
            _ => true,
        };
        if !valid {
            return bad(format!("This is not valid: {}.", f.label));
        }
        config.insert(f.key.into(), value.into());
    }
    let text = |key: &str| config.get(key).and_then(Value::as_str).unwrap_or("");
    if !text("username").is_empty() && text("apiKey").is_empty() {
        return bad("Enter the password too, or leave the user name empty.");
    }
    Ok(Provider {
        id: old.map_or_else(|| random(21), |o| o.id),
        name: clean_name(get("name"))?.into(),
        kind,
        signals,
        config,
        enabled: get("enabled") == "on",
    })
}

async fn save(app: &App, actor: &Actor, p: &Provider) -> AppResult<()> {
    let column = |key: &str| match p.get(key) {
        "" => None,
        value => Some(crypto::encrypt(value)),
    };
    let mut extra = p.config.clone();
    extra.retain(|key, value| {
        !matches!(key.as_str(), "endpoint" | "apiKey" | "apiSecret") && *value != ""
    });
    sqlx::query(
        r#"insert into "telemetryProvider" ("telemetryProviderId", name, "providerType", signals, endpoint, "apiKey", "apiSecret",
             "extraConfig", enabled, "organizationId", "createdAt")
           values ($1, $2, $3::"TelemetryProviderType", $4, $5, $6, $7, $8, $9, $10, $11)
           on conflict ("telemetryProviderId") do update set name = $2, signals = $4, endpoint = $5, "apiKey" = $6,
             "apiSecret" = $7, "extraConfig" = $8, enabled = $9"#,
    )
    .bind(&p.id)
    .bind(&p.name)
    .bind(p.kind.id)
    .bind(&p.signals)
    .bind(column("endpoint"))
    .bind(column("apiKey"))
    .bind(column("apiSecret"))
    .bind(Value::Object(extra))
    .bind(p.enabled)
    .bind(&actor.org_id)
    .bind(now_iso())
    .execute(&app.pool)
    .await?;
    Ok(())
}

pub async fn create(
    State(app): State<App>,
    actor: Actor,
    Form(form): Form<Pairs>,
) -> AppResult<Redirect> {
    save(&app, &actor, &read_input(&form, None)?).await?;
    Ok(Redirect::to("/telemetry"))
}

pub async fn update(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(form): Form<Pairs>,
) -> AppResult<Redirect> {
    let old = find(&app, &actor.org_id, &id).await?;
    save(&app, &actor, &read_input(&form, Some(old))?).await?;
    let users = users(&app, &actor, &id).await?;
    apply_all(&app, &actor, users).await
}

pub async fn delete(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
) -> AppResult<Redirect> {
    find(&app, &actor.org_id, &id).await?;
    let users = users(&app, &actor, &id).await?;
    for server in &users {
        let mut ids = chosen(&app, &actor, server).await?;
        ids.retain(|i| *i != id);
        choose(&app, &actor, server, &ids).await?;
    }
    sqlx::query(r#"delete from "telemetryProvider" where "telemetryProviderId" = $1"#)
        .bind(&id)
        .execute(&app.pool)
        .await?;
    apply_all(&app, &actor, users).await
}

pub async fn test(State(app): State<App>, actor: Actor, Path(id): Path<String>) -> AppResult<Html> {
    let provider = find(&app, &actor.org_id, &id).await?;
    provider.test().await?;
    Ok(ui::page(
        &actor,
        &provider.name,
        html! { p { "The connection works." } p { a href="/telemetry" { "All services" } } },
    ))
}

async fn running(target: &Target) -> AppResult<Vec<String>> {
    let script = format!(
        "docker ps --format '{{{{.Label \"com.docker.swarm.service.name\"}}}}' | grep -E '^({VECTOR}|{CADVISOR})$' || true"
    );
    let text = target.root(&script).await?.ok()?;
    Ok(text.lines().map(str::to_string).collect())
}

pub async fn server(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
) -> AppResult<Html> {
    let (view, target) = servers::open(&app, &actor, &id).await?;
    let providers = all(&app, &actor.org_id).await?;
    let ids = chosen(&app, &actor, &id).await?;
    let (mut state, mut log) = (None, String::new());
    if !ids.is_empty() {
        let running = running(&target).await;
        let sends = |p: &Provider| p.enabled && ids.contains(&p.id) && p.sends(Metrics);
        let needed = 1 + usize::from(providers.iter().any(sends));
        state = Some(match &running {
            Ok(names) if names.len() >= needed => "running",
            Ok(_) => "stopped",
            Err(_) => "unknown",
        });
        if running.is_ok() {
            let script =
                format!("timeout 10 docker service logs --raw --tail 30 {VECTOR} 2>&1 || true");
            log = hide(&target.root(&script).await?.ok()?, &providers);
        }
    }
    Ok(ui::page(
        &actor,
        &format!("Telemetry of {}", view.name),
        html! {
            p { a href="/telemetry" { "All servers and services" } }
            @if let Some(state) = state { p { "Agent: " (ui::state(state)) } }
            form method="post" action=(format!("/telemetry/servers/{id}")) {
                fieldset {
                    legend { "Send to" }
                    @for p in &providers {
                        label.check { input type="checkbox" name="provider" value=(p.id) checked[ids.contains(&p.id)];
                            (p.name) " (" (receives(p)) ")" @if !p.enabled { ", switched off" } }
                    }
                }
                p.muted { "This installs a small program that can read the logs of all containers on the server. Without a choice it is removed." }
                button { "Save choice" }
            }
            @if !log.is_empty() { h2 { "Messages of the agent" } pre.log { (log) } }
        },
    ))
}

pub async fn save_server(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(form): Form<Pairs>,
) -> AppResult<Redirect> {
    servers::open(&app, &actor, &id).await?;
    let known = all(&app, &actor.org_id).await?;
    let ids: Vec<String> = form
        .into_iter()
        .filter(|(k, _)| k == "provider")
        .map(|(_, v)| v)
        .collect();
    let picked: Vec<&Provider> = known.iter().filter(|p| ids.contains(&p.id)).collect();
    if picked.len() != ids.len() {
        return bad("Choose services from the list.");
    }
    if !ids.is_empty() && !picked.iter().any(|p| p.enabled) {
        return bad("Choose at least one service that is switched on.");
    }
    choose(&app, &actor, &id, &ids).await?;
    apply_all(&app, &actor, vec![id]).await
}

#[cfg(test)]
mod tests {
    use super::*;

    pub fn sample(kind: &'static Kind) -> Provider {
        let mut config = Map::new();
        for f in kind.fields.iter().chain(kind.logs).chain(kind.metrics) {
            let value = match f.key {
                "endpoint" => "http://example.com:1/x",
                "region" if kind.id == "new_relic" => "eu",
                "region" => "eu-central-1",
                "accountId" => "123",
                "site" => "datadoghq.eu",
                "index" | "metricsIndex" => "idx",
                key => key,
            };
            config.insert(f.key.into(), value.into());
        }
        Provider {
            id: format!("id-{}", kind.id),
            name: kind.name.into(),
            kind,
            signals: kind.signals.iter().map(|s| s.id().to_string()).collect(),
            config,
            enabled: true,
        }
    }

    #[test]
    fn every_kind_gets_its_sinks() {
        let providers: Vec<Provider> = KINDS.iter().map(sample).collect();
        let config = settings(&providers, Some("org\"1"), "My \"server\"");
        // Lets the real program check them: `vector validate` on this file.
        if let Ok(path) = std::env::var("WRITE_VECTOR_CONFIG") {
            std::fs::write(path, config.to_string()).unwrap();
        }
        let wanted: usize = KINDS.iter().map(|k| k.signals.len()).sum();
        assert_eq!(config["sinks"].as_object().unwrap().len(), wanted);
        assert_eq!(config["sinks"]["logs_id-loki"]["inputs"][0], "logs_own");
        assert_eq!(
            config["sinks"]["logs_id-datadog"]["inputs"][0],
            "logs_id-datadog_prepared"
        );
        let condition = config["transforms"]["logs_own"]["condition"].as_str();
        assert_eq!(condition, Some(r#".dokploy_organization == "org\"1""#));
        let nothing = settings(&[], None, "x");
        assert_eq!(nothing["sources"], json!({}));
    }

    fn form(pairs: &[(&str, &str)]) -> Pairs {
        let own = |(k, v): &(&str, &str)| (k.to_string(), v.to_string());
        pairs.iter().map(own).collect()
    }

    #[test]
    fn a_key_stays_with_its_address() {
        let kind = KINDS.iter().find(|k| k.id == "influxdb").unwrap();
        let base = [
            ("kind", "influxdb"),
            ("name", "x"),
            ("metrics", "on"),
            ("org", "o"),
            ("bucket", "b"),
            ("apiKey", ""),
        ];
        let with = |address| {
            let mut pairs = base.to_vec();
            pairs.push(("endpoint", address));
            form(&pairs)
        };
        let same = read_input(&with("http://example.com:1/x"), Some(sample(kind))).unwrap();
        assert_eq!(same.get("apiKey"), "apiKey");
        assert!(read_input(&with("http://other.example"), Some(sample(kind))).is_err());
        assert!(read_input(&with("http://example.com:1/x"), None).is_err());
    }

    #[test]
    fn fields_of_a_signal_are_needed_only_for_it() {
        let mut pairs = vec![
            ("kind", "splunk_hec"),
            ("name", "x"),
            ("logs", "on"),
            ("endpoint", "splunk.example.com:8088"),
            ("apiKey", "t"),
        ];
        assert!(read_input(&form(&pairs), None).is_ok());
        pairs.push(("metrics", "on"));
        assert!(read_input(&form(&pairs), None).is_err());
        pairs.push(("metricsIndex", "m"));
        assert!(read_input(&form(&pairs), None).is_ok());
    }

    #[test]
    fn messages_hide_the_keys() {
        let kind = KINDS.iter().find(|k| k.id == "datadog").unwrap();
        let mut p = sample(kind);
        p.config.insert("apiKey".into(), "k3y".into());
        assert_eq!(hide("bad key k3y here", &[p]), "bad key [hidden] here");
    }
}
