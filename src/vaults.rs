//! Secrets that stay in an external vault. Variables refer to them as `${{vault.NAME.SECRET}}` and
//! get their value at every deployment.

pub mod api;

use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::LazyLock;
use std::time::Duration;

use axum::Form;
use axum::extract::{Path, Query, State};
use axum::response::Redirect;
use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use hmac::{Hmac, Mac};
use maud::{Html, html};
use reqwest::{Method, RequestBuilder, Url};
use serde::Deserialize;
use serde_json::{Map, Value, json};
use sha2::{Digest, Sha256};
use sqlx::Row;

use crate::access::Actor;
use crate::error::{AppError, AppResult, bad};
use crate::util::{now_iso, random};
use crate::{App, ui};

pub static HTTP: LazyLock<reqwest::Client> = LazyLock::new(|| {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(15))
        // A redirect would carry the credentials to another server.
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .expect("the HTTP client can be built")
});

const MAX_NAMES: usize = 500;

pub struct Field {
    /// The key in the saved settings, which the TypeScript build shares.
    pub key: &'static str,
    pub label: &'static str,
    pub secret: bool,
    pub required: bool,
    default: &'static str,
}

pub const fn field(key: &'static str, label: &'static str) -> Field {
    Field {
        key,
        label,
        secret: false,
        required: true,
        default: "",
    }
}

pub const fn secret(key: &'static str, label: &'static str) -> Field {
    Field {
        secret: true,
        ..field(key, label)
    }
}

const fn with_default(key: &'static str, label: &'static str, default: &'static str) -> Field {
    Field {
        default,
        ..field(key, label)
    }
}

pub const fn optional(key: &'static str, label: &'static str) -> Field {
    Field {
        required: false,
        ..field(key, label)
    }
}

struct Kind {
    id: &'static str,
    name: &'static str,
    /// How a secret is written behind the name of the vault.
    example: &'static str,
    fields: &'static [Field],
}

const AWS_KEY: Field = field("accessKeyId", "Access key ID");
const AWS_SECRET: Field = secret("secretAccessKey", "Secret access key");
const AWS_ENDPOINT: Field = optional("endpoint", "Address (empty for AWS itself)");

const KINDS: [Kind; 8] = [
    Kind {
        id: "hashicorp",
        name: "HashiCorp Vault",
        example: "myapp/prod:DB_PASSWORD",
        fields: &[
            field("url", "Address"),
            secret("token", "Token"),
            optional("namespace", "Namespace"),
            with_default(
                "mount",
                "Mount of the key-value engine, version 2",
                "secret",
            ),
        ],
    },
    Kind {
        id: "infisical",
        name: "Infisical",
        example: "DB_PASSWORD",
        fields: &[
            with_default("siteUrl", "Address", "https://app.infisical.com"),
            field("clientId", "Client ID"),
            secret("clientSecret", "Client secret"),
            field("projectId", "Project ID"),
            field("environmentSlug", "Environment, such as prod"),
            with_default("secretPath", "Folder", "/"),
        ],
    },
    Kind {
        id: "aws",
        name: "AWS Secrets Manager",
        example: "myapp/prod:DB_PASSWORD",
        fields: &[
            field("region", "Region, such as eu-central-1"),
            AWS_KEY,
            AWS_SECRET,
            AWS_ENDPOINT,
        ],
    },
    Kind {
        id: "aws-parameter-store",
        name: "AWS Parameter Store",
        example: "/myapp/prod/db-password",
        fields: &[
            field("region", "Region, such as eu-central-1"),
            AWS_KEY,
            AWS_SECRET,
            AWS_ENDPOINT,
            optional(
                "parameterPath",
                "List only parameters below this path, such as /myapp",
            ),
        ],
    },
    Kind {
        id: "doppler",
        name: "Doppler",
        example: "DB_PASSWORD",
        fields: &[
            secret("serviceToken", "Service token"),
            optional("project", "Project (not needed with a service token)"),
            optional("config", "Config (not needed with a service token)"),
        ],
    },
    Kind {
        id: "azure",
        name: "Azure Key Vault",
        example: "db-password",
        fields: &[
            field("vaultUri", "Address, such as https://name.vault.azure.net"),
            field("tenantId", "Tenant ID"),
            field("clientId", "Client ID"),
            secret("clientSecret", "Client secret"),
        ],
    },
    Kind {
        id: "scaleway",
        name: "Scaleway Secret Manager",
        example: "folder/name:DB_PASSWORD",
        fields: &[
            with_default("region", "Region", "fr-par"),
            field("projectId", "Project ID"),
            secret("secretKey", "Secret key"),
            with_default("apiUrl", "Address", "https://api.scaleway.com"),
        ],
    },
    Kind {
        id: "phase",
        name: "Phase",
        example: "DB_PASSWORD",
        fields: &[
            secret("token", "Service account token"),
            field("appId", "App ID"),
            field("env", "Environment, such as Production"),
            with_default("path", "Folder", "/"),
            with_default("apiUrl", "Address", "https://api.phase.dev"),
        ],
    },
];

fn kind(id: &str) -> AppResult<&'static Kind> {
    match KINDS.iter().find(|k| k.id == id) {
        Some(kind) => Ok(kind),
        None => bad("Choose one of the kinds of vault in the list."),
    }
}

/// `path:field`, where the field may be missing.
fn split(name: &str) -> (&str, Option<&str>) {
    match name.rsplit_once(':') {
        Some((path, field)) => (path, Some(field)),
        None => (name, None),
    }
}

fn plain(value: &Value) -> Option<String> {
    match value {
        Value::Null => None,
        Value::String(s) => Some(s.clone()),
        other => Some(other.to_string()),
    }
}

/// One entry of a secret that holds a JSON object.
fn entry(text: String, field: Option<&str>) -> Option<String> {
    match field {
        None => Some(text),
        Some(field) => plain(&serde_json::from_str::<Value>(&text).ok()?[field]),
    }
}

fn hmac(key: &[u8], text: &str) -> Vec<u8> {
    let mut mac = Hmac::<Sha256>::new_from_slice(key).expect("HMAC takes keys of any length");
    mac.update(text.as_bytes());
    mac.finalize().into_bytes().to_vec()
}

/// A request to AWS, for Signature Version 4.
pub struct Signed<'a> {
    pub method: &'a str,
    pub path: &'a str,
    /// Encoded and sorted.
    pub query: &'a str,
    /// Lower-case names, sorted.
    pub headers: &'a [(&'a str, &'a str)],
    pub body: &'a str,
    pub region: &'a str,
    pub service: &'a str,
    /// Such as 20260131T235959Z.
    pub time: &'a str,
}

impl Signed<'_> {
    pub fn authorization(&self, key: &str, secret: &str) -> String {
        let names: Vec<&str> = self.headers.iter().map(|(name, _)| *name).collect();
        let names = names.join(";");
        let headers: String = self
            .headers
            .iter()
            .map(|(name, value)| format!("{name}:{value}\n"))
            .collect();
        let request = format!(
            "{}\n{}\n{}\n{headers}\n{names}\n{}",
            self.method,
            self.path,
            self.query,
            hex::encode(Sha256::digest(self.body))
        );
        let day = &self.time[..8];
        let scope = format!("{day}/{}/{}/aws4_request", self.region, self.service);
        let text = format!(
            "AWS4-HMAC-SHA256\n{}\n{scope}\n{}",
            self.time,
            hex::encode(Sha256::digest(request))
        );
        let mut signing = format!("AWS4{secret}").into_bytes();
        for part in [day, self.region, self.service, "aws4_request"] {
            signing = hmac(&signing, part);
        }
        format!(
            "AWS4-HMAC-SHA256 Credential={key}/{scope}, SignedHeaders={names}, Signature={}",
            hex::encode(hmac(&signing, &text))
        )
    }
}

struct Vault {
    id: String,
    name: String,
    kind: &'static Kind,
    config: Value,
    assignments: Value,
}

impl Vault {
    fn get(&self, key: &str) -> &str {
        match self.config[key].as_str() {
            Some(value) if !value.is_empty() => value,
            _ => {
                let field = self.kind.fields.iter().find(|f| f.key == key);
                field.map_or("", |f| f.default)
            }
        }
    }

    fn fail<T>(&self, what: impl std::fmt::Display) -> AppResult<T> {
        bad(format!("{} ({}): {what}", self.name, self.kind.name))
    }

    /// The saved address `key` with these path parts behind it.
    fn url<'a>(&self, key: &str, parts: impl IntoIterator<Item = &'a str>) -> AppResult<Url> {
        let Some(mut url) = address(self.get(key)) else {
            return self.fail("its address is not valid.");
        };
        if let Ok(mut path) = url.path_segments_mut() {
            path.pop_if_empty().extend(parts);
        }
        Ok(url)
    }

    async fn send(&self, request: RequestBuilder) -> AppResult<(u16, Value)> {
        let answer = match request.send().await {
            Ok(answer) => answer,
            Err(e) if e.is_timeout() => return self.fail("it did not answer in 15 seconds."),
            Err(_) => return self.fail("it could not be reached."),
        };
        let status = answer.status().as_u16();
        let body = answer.text().await.unwrap_or_default();
        Ok((status, serde_json::from_str(&body).unwrap_or(Value::Null)))
    }

    /// The body of a successful answer, or the reason the service gives.
    async fn ask(&self, request: RequestBuilder) -> AppResult<Value> {
        let (status, body) = self.send(request).await?;
        if (200..300).contains(&status) {
            return Ok(body);
        }
        let reason = [
            "error_description",
            "message",
            "Message",
            "messages",
            "errors",
            "error",
            "__type",
        ]
        .iter()
        .find_map(|key| match &body[key] {
            Value::String(s) => s.lines().next().map(str::to_string),
            Value::Array(a) => a.first().and_then(plain),
            Value::Object(o) => o.get("message").and_then(plain),
            _ => None,
        });
        match reason {
            Some(reason) => self.fail(format!("it answered {status}: {reason}")),
            None => self.fail(format!("it answered {status}.")),
        }
    }

    async fn aws(&self, service: &str, action: &str, body: Value) -> AppResult<Value> {
        let region = self.get("region");
        let own = self.get("endpoint");
        let host = format!("https://{service}.{region}.amazonaws.com/");
        let Some(url) = address(if own.is_empty() { &host } else { own }) else {
            return self.fail("its address is not valid.");
        };
        let host = match url.port() {
            Some(port) => format!("{}:{port}", url.host_str().unwrap_or("")),
            None => url.host_str().unwrap_or("").to_string(),
        };
        let (body, time) = (
            body.to_string(),
            chrono::Utc::now().format("%Y%m%dT%H%M%SZ").to_string(),
        );
        let signature = Signed {
            method: "POST",
            path: url.path(),
            query: "",
            headers: &[
                ("content-type", "application/x-amz-json-1.1"),
                ("host", &host),
                ("x-amz-date", &time),
                ("x-amz-target", action),
            ],
            body: &body,
            region,
            service,
            time: &time,
        }
        .authorization(self.get("accessKeyId"), self.get("secretAccessKey"));
        let request = HTTP
            .post(url.clone())
            .header("content-type", "application/x-amz-json-1.1")
            .header("x-amz-date", &time)
            .header("x-amz-target", action)
            .header("authorization", signature)
            .body(body);
        self.ask(request).await
    }

    fn hashicorp(&self, method: Method, parts: &[&str]) -> AppResult<RequestBuilder> {
        let request = HTTP
            .request(method, self.url("url", parts.iter().copied())?)
            .header("X-Vault-Token", self.get("token"));
        Ok(match self.get("namespace") {
            "" => request,
            namespace => request.header("X-Vault-Namespace", namespace),
        })
    }

    async fn hashicorp_secret(&self, path: &str) -> AppResult<Value> {
        let mut parts = vec!["v1", self.get("mount"), "data"];
        parts.extend(path.split('/'));
        let body = self.ask(self.hashicorp(Method::GET, &parts)?).await;
        Ok(match body {
            Ok(body) => body["data"]["data"].clone(),
            Err(e) => return Err(at(e, path)),
        })
    }

    async fn infisical_login(&self) -> AppResult<String> {
        let url = self.url("siteUrl", ["api", "v1", "auth", "universal-auth", "login"])?;
        let login =
            json!({"clientId": self.get("clientId"), "clientSecret": self.get("clientSecret")});
        let body = self.ask(HTTP.post(url).json(&login)).await?;
        match body["accessToken"].as_str() {
            Some(token) => Ok(token.into()),
            None => self.fail("it gave no access token."),
        }
    }

    async fn infisical_folder(&self, token: &str, folder: &str) -> AppResult<Value> {
        let mut url = self.url("siteUrl", ["api", "v3", "secrets", "raw"])?;
        url.query_pairs_mut().extend_pairs([
            ("workspaceId", self.get("projectId")),
            ("environment", self.get("environmentSlug")),
            ("secretPath", folder),
            // Without these two, references inside a secret stay unfilled and imported secrets are
            // missing, although the answer looks successful.
            ("expandSecretReferences", "true"),
            ("include_imports", "true"),
        ]);
        let body = self.ask(HTTP.get(url).bearer_auth(token)).await;
        let body = body.map_err(|e| at(e, folder))?;
        let list = |v: &Value| v.as_array().cloned().unwrap_or_default();
        // The folder's own secrets come last because they win over imported ones.
        let imported = list(&body["imports"]);
        let all = imported.iter().flat_map(|i| list(&i["secrets"]));
        Ok(all
            .chain(list(&body["secrets"]))
            .filter_map(|s| {
                Some((
                    s["secretKey"].as_str()?.to_string(),
                    s["secretValue"].clone(),
                ))
            })
            .collect::<Map<_, _>>()
            .into())
    }

    fn infisical_path(&self, path: Option<&str>) -> String {
        let base = self.get("secretPath");
        match path {
            None => base.into(),
            Some(p) if p.starts_with('/') => p.into(),
            Some(p) => format!("{}/{p}", base.trim_end_matches('/')),
        }
    }

    async fn doppler(&self) -> AppResult<Value> {
        let mut url = Url::parse("https://api.doppler.com/v3/configs/config/secrets/download")
            .expect("a valid address");
        url.query_pairs_mut().append_pair("format", "json");
        for key in ["project", "config"] {
            if !self.get(key).is_empty() {
                url.query_pairs_mut().append_pair(key, self.get(key));
            }
        }
        self.ask(HTTP.get(url).bearer_auth(self.get("serviceToken")))
            .await
    }

    async fn azure_login(&self) -> AppResult<String> {
        let mut url = Url::parse("https://login.microsoftonline.com").expect("a valid address");
        url.path_segments_mut()
            .expect("an https address has a path")
            .extend([self.get("tenantId"), "oauth2", "v2.0", "token"]);
        let login = [
            ("grant_type", "client_credentials"),
            ("client_id", self.get("clientId")),
            ("client_secret", self.get("clientSecret")),
            ("scope", "https://vault.azure.net/.default"),
        ];
        let body = serde_urlencoded::to_string(login).expect("plain text pairs");
        let request = HTTP
            .post(url)
            .header("content-type", "application/x-www-form-urlencoded")
            .body(body);
        match self.ask(request).await?["access_token"].as_str() {
            Some(token) => Ok(token.into()),
            None => self.fail("it gave no access token."),
        }
    }

    async fn azure(&self, token: &str, name: Option<&str>, limit: &str) -> AppResult<Value> {
        let mut url = self.url("vaultUri", ["secrets"].into_iter().chain(name))?;
        url.query_pairs_mut().append_pair("api-version", "7.4");
        if name.is_none() {
            url.query_pairs_mut().append_pair("maxresults", limit);
        }
        self.ask(HTTP.get(url).bearer_auth(token)).await
    }

    async fn scaleway(&self, parts: &[&str], query: &[(&str, &str)]) -> AppResult<Value> {
        let base = ["secret-manager", "v1beta1", "regions", self.get("region")];
        let mut url = self.url("apiUrl", base.into_iter().chain(parts.iter().copied()))?;
        url.query_pairs_mut()
            .append_pair("project_id", self.get("projectId"))
            .extend_pairs(query);
        self.ask(HTTP.get(url).header("X-Auth-Token", self.get("secretKey")))
            .await
    }

    async fn phase(&self, parts: &[&str], query: &[(&str, &str)]) -> AppResult<Value> {
        let mut url = self.url("apiUrl", parts.iter().copied())?;
        if !query.is_empty() {
            url.query_pairs_mut().extend_pairs(query);
        }
        // The copy button at Phase includes this word, or even both.
        let mut token = self.get("token").trim();
        for word in ["Bearer ", "ServiceAccount "] {
            token = token.strip_prefix(word).unwrap_or(token).trim();
        }
        self.ask(HTTP.get(url).bearer_auth(format!("ServiceAccount {token}")))
            .await
    }

    async fn phase_secrets(&self) -> AppResult<Value> {
        let query = [
            ("app_id", self.get("appId")),
            ("env", self.get("env")),
            ("path", self.get("path")),
        ];
        let body = self.phase(&["v1", "secrets", ""], &query).await?;
        Ok(body
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|s| Some((s["key"].as_str()?.to_string(), s["value"].clone())))
            .collect::<Map<_, _>>()
            .into())
    }

    /// The values of `names`. A name without a value is an error.
    async fn read(&self, names: &[String]) -> AppResult<Vec<String>> {
        let mut token = String::new();
        let mut all = Value::Null;
        match self.kind.id {
            "infisical" => token = self.infisical_login().await?,
            "azure" => token = self.azure_login().await?,
            "doppler" => all = self.doppler().await?,
            "phase" => all = self.phase_secrets().await?,
            _ => {}
        }
        // Several entries of one secret need only one request.
        let mut seen: HashMap<String, Value> = HashMap::new();
        let mut values = Vec::new();
        for name in names {
            let (path, field) = split(name);
            let value = match self.kind.id {
                "hashicorp" => {
                    let Some(field) = field.filter(|f| !f.is_empty() && !path.is_empty()) else {
                        return self.fail(format!("write {name} as path:field."));
                    };
                    if !seen.contains_key(path) {
                        seen.insert(path.into(), self.hashicorp_secret(path).await?);
                    }
                    plain(&seen[path][field])
                }
                "infisical" => {
                    let folder = self.infisical_path(field.map(|_| path));
                    if !seen.contains_key(&folder) {
                        let secrets = self.infisical_folder(&token, &folder).await?;
                        seen.insert(folder.clone(), secrets);
                    }
                    plain(&seen[&folder][field.unwrap_or(path)])
                }
                "aws" => {
                    if name.starts_with("arn:") {
                        return self.fail("use the name of the secret instead of its ARN.");
                    }
                    if !seen.contains_key(path) {
                        let body = json!({"SecretId": path});
                        let secret = self
                            .aws("secretsmanager", "secretsmanager.GetSecretValue", body)
                            .await
                            .map_err(|e| at(e, path))?;
                        seen.insert(path.into(), secret["SecretString"].clone());
                    }
                    plain(&seen[path]).and_then(|text| entry(text, field))
                }
                "aws-parameter-store" => {
                    let body = json!({"Name": name, "WithDecryption": true});
                    let answer = self
                        .aws("ssm", "AmazonSSM.GetParameter", body)
                        .await
                        .map_err(|e| at(e, name))?;
                    plain(&answer["Parameter"]["Value"])
                }
                "azure" => {
                    let secret = self.azure(&token, Some(name), "").await;
                    plain(&secret.map_err(|e| at(e, name))?["value"])
                }
                "scaleway" => {
                    let (folder, last) = path.rsplit_once('/').unwrap_or(("", path));
                    let folder = format!("/{}", folder.trim_matches('/'));
                    let query = [("secret_name", last), ("secret_path", folder.as_str())];
                    if !seen.contains_key(path) {
                        let parts = ["secrets-by-path", "versions", "latest_enabled", "access"];
                        let answer = self.scaleway(&parts, &query).await;
                        seen.insert(path.into(), answer.map_err(|e| at(e, path))?);
                    }
                    let data = seen[path]["data"].as_str().unwrap_or("");
                    let text = STANDARD.decode(data).ok();
                    text.and_then(|t| String::from_utf8(t).ok())
                        .and_then(|text| entry(text, field))
                }
                _ => plain(&all[name.as_str()]),
            };
            match value {
                Some(value) => values.push(value),
                None => return self.fail(format!("there is no secret {name}.")),
            }
        }
        Ok(values)
    }

    /// The names of the secrets, as they are written in variables.
    async fn names(&self) -> AppResult<Vec<String>> {
        let keys = |v: &Value| -> Vec<String> {
            let map = v.as_object();
            map.into_iter().flat_map(Map::keys).cloned().collect()
        };
        let mut names = vec![];
        match self.kind.id {
            "hashicorp" => {
                let mut folders = vec![String::new()];
                let mut requests = 0;
                while let Some(folder) = folders.pop() {
                    let mut parts = vec!["v1", self.get("mount"), "metadata"];
                    parts.extend(folder.split_terminator('/'));
                    let list = Method::from_bytes(b"LIST").expect("a valid method");
                    let (_, body) = self.send(self.hashicorp(list, &parts)?).await?;
                    for key in body["data"]["keys"].as_array().into_iter().flatten() {
                        let path = format!("{folder}{}", key.as_str().unwrap_or(""));
                        requests += 1;
                        if names.len() >= MAX_NAMES || requests > 200 {
                            return Ok(names);
                        }
                        if path.ends_with('/') {
                            folders.push(path);
                            continue;
                        }
                        let secret = self.hashicorp_secret(&path).await.unwrap_or_default();
                        names.extend(keys(&secret).iter().map(|k| format!("{path}:{k}")));
                    }
                }
            }
            "infisical" => {
                let token = self.infisical_login().await?;
                names = keys(
                    &self
                        .infisical_folder(&token, self.get("secretPath"))
                        .await?,
                );
            }
            "doppler" => names = keys(&self.doppler().await?),
            "phase" => names = keys(&self.phase_secrets().await?),
            "aws" | "aws-parameter-store" => {
                let secrets = self.kind.id == "aws";
                let mut next = Value::Null;
                while names.len() < MAX_NAMES {
                    let mut body = json!({"MaxResults": 50});
                    if !next.is_null() {
                        body["NextToken"] = next;
                    }
                    let folder = self.get("parameterPath");
                    let folder = match folder.trim_end_matches('/') {
                        "" => folder,
                        path => path,
                    };
                    if !secrets && !folder.is_empty() {
                        body["ParameterFilters"] =
                            json!([{"Key": "Path", "Option": "Recursive", "Values": [folder]}]);
                    }
                    let answer = if secrets {
                        self.aws("secretsmanager", "secretsmanager.ListSecrets", body)
                            .await?
                    } else {
                        self.aws("ssm", "AmazonSSM.DescribeParameters", body)
                            .await?
                    };
                    let list = &answer[if secrets { "SecretList" } else { "Parameters" }];
                    let list = list.as_array().into_iter().flatten();
                    names.extend(list.filter_map(|s| plain(&s["Name"])));
                    next = answer["NextToken"].clone();
                    if next.is_null() {
                        break;
                    }
                }
            }
            "azure" => {
                let token = self.azure_login().await?;
                let mut page = self.azure(&token, None, "25").await?;
                loop {
                    let list = page["value"].as_array().into_iter().flatten();
                    let last = |s: &Value| {
                        let id = s["id"].as_str()?;
                        id.rsplit('/').next().map(str::to_string)
                    };
                    names.extend(list.filter_map(last));
                    let next = page["nextLink"].as_str().and_then(address);
                    // The token must not follow a link to another server.
                    let same = |url: &Url| {
                        self.url("vaultUri", [])
                            .is_ok_and(|own| own.origin() == url.origin())
                    };
                    match next.filter(same) {
                        Some(url) if names.len() < MAX_NAMES => {
                            page = self.ask(HTTP.get(url).bearer_auth(&token)).await?;
                        }
                        _ => break,
                    }
                }
            }
            _ => {
                for number in 1..=5 {
                    let number = number.to_string();
                    let query = [("page", number.as_str()), ("page_size", "100")];
                    let body = self.scaleway(&["secrets"], &query).await?;
                    let list = body["secrets"].as_array().cloned().unwrap_or_default();
                    names.extend(list.iter().map(|s| {
                        let folder = s["path"].as_str().unwrap_or("").trim_matches('/');
                        let name = s["name"].as_str().unwrap_or("");
                        format!("{folder}/{name}").trim_start_matches('/').into()
                    }));
                    if list.len() < 100 {
                        break;
                    }
                }
            }
        }
        names.truncate(MAX_NAMES);
        names.sort();
        Ok(names)
    }

    async fn test(&self) -> AppResult<()> {
        match self.kind.id {
            "hashicorp" => {
                let parts = ["v1", "auth", "token", "lookup-self"];
                self.ask(self.hashicorp(Method::GET, &parts)?).await?;
            }
            "phase" => {
                let parts = ["v1", "apps", self.get("appId"), ""];
                if self.phase(&parts, &[]).await?["sseEnabled"] == false {
                    return self
                        .fail("turn on server-side encryption for this app at Phase first.");
                }
                self.phase_secrets().await?;
            }
            _ => {
                self.names().await?;
            }
        }
        Ok(())
    }

    fn serves(&self, project: &str, environment: &str) -> bool {
        self.assignments.as_array().is_some_and(|list| {
            list.iter().any(|a| {
                let environments = a["environmentIds"].as_array();
                a["projectId"] == project
                    && environments
                        .is_none_or(|e| e.is_empty() || e.iter().any(|e| e == environment))
            })
        })
    }
}

fn address(text: &str) -> Option<Url> {
    Url::parse(text.trim())
        .ok()
        .filter(|u| matches!(u.scheme(), "http" | "https") && u.has_host())
}

fn at(e: AppError, name: &str) -> AppError {
    match e {
        AppError::BadRequest(text) => AppError::BadRequest(format!("{text} ({name})")),
        e => e,
    }
}

async fn all(app: &App, org: &str) -> AppResult<Vec<Vault>> {
    let rows = sqlx::query(
        r#"select "vaultProviderId", name, "providerType"::text, config, assignments
           from vault_provider where "organizationId" = $1 order by name"#,
    )
    .bind(org)
    .fetch_all(&app.pool)
    .await?;
    rows.iter()
        .map(|r| {
            Ok(Vault {
                id: r.get(0),
                name: r.get(1),
                kind: kind(r.get(2))?,
                config: r.get(3),
                assignments: r.get(4),
            })
        })
        .collect()
}

async fn find(app: &App, org: &str, id: &str) -> AppResult<Vault> {
    let vaults = all(app, org).await?;
    vaults
        .into_iter()
        .find(|v| v.id == id)
        .ok_or(AppError::NotFound)
}

/// Reads the secrets behind `refs`, each written as `NAME.SECRET`, for a service in this place.
pub async fn fetch(
    app: &App,
    org: &str,
    project: &str,
    environment: &str,
    refs: HashSet<String>,
) -> AppResult<HashMap<String, String>> {
    let mut wanted: BTreeMap<String, Vec<String>> = BTreeMap::new();
    for text in refs {
        let (vault, name) = text.split_once('.').unwrap_or((&text, ""));
        wanted.entry(vault.into()).or_default().push(name.into());
    }
    let mut found = HashMap::new();
    if wanted.is_empty() {
        return Ok(found);
    }
    let vaults = all(app, org).await?;
    for (vault, names) in wanted {
        let Some(v) = vaults.iter().find(|v| v.name == vault) else {
            return bad(format!("There is no vault named {vault}."));
        };
        if !v.serves(project, environment) {
            return bad(format!(
                "The vault {vault} is not open to this project. An admin can change that under Vaults."
            ));
        }
        for (name, value) in names.iter().zip(v.read(&names).await?) {
            found.insert(format!("{vault}.{name}"), value);
        }
    }
    Ok(found)
}

type Place = (String, String, String, String);

async fn places(app: &App, org: &str) -> AppResult<Vec<Place>> {
    let rows = sqlx::query(
        r#"select p."projectId", p.name, e."environmentId", e.name from project p
           join environment e on e."projectId" = p."projectId"
           where p."organizationId" = $1 order by p.name, p."projectId", e.name"#,
    )
    .bind(org)
    .fetch_all(&app.pool)
    .await?;
    Ok(rows
        .iter()
        .map(|r| (r.get(0), r.get(1), r.get(2), r.get(3)))
        .collect())
}

fn fields(kind: &Kind, vault: Option<&Vault>, places: &[Place]) -> Html {
    let open = |project: &str, environment: Option<&str>| {
        let list = vault.and_then(|v| v.assignments.as_array());
        list.into_iter().flatten().any(|a| {
            let chosen = a["environmentIds"].as_array().filter(|e| !e.is_empty());
            a["projectId"] == project
                && match environment {
                    None => chosen.is_none(),
                    Some(id) => chosen.is_some_and(|e| e.iter().any(|e| e == id)),
                }
        })
    };
    html! {
        input type="hidden" name="kind" value=(kind.id);
        label { "Name, as it is written in variables" input name="name" required maxlength="50" pattern="[a-zA-Z0-9_-]+" autocapitalize="off" value=(vault.map_or("", |v| &v.name)); }
        @for f in kind.fields {
            @let saved = vault.map(|v| v.get(f.key)).unwrap_or(f.default);
            @if f.secret {
                label { (f.label) input name=(f.key) type="password" autocomplete="new-password" required[vault.is_none()]
                    placeholder=[vault.map(|_| "Saved. Leave empty to keep it.")]; }
            } @else {
                label { (f.label) input name=(f.key) required[f.required] value=(saved) autocapitalize="off"; }
            }
        }
        fieldset {
            legend { "Open to" }
            @if places.is_empty() { p.muted { "There are no projects yet." } }
            @for (i, (project, name, ..)) in places.iter().enumerate() {
                @if i == 0 || places[i - 1].0 != *project {
                    label.check { input type="checkbox" name="open" value=(project) checked[open(project, None)]; strong { (name) } " (all environments)" }
                    @for (_, _, id, environment) in places.iter().filter(|p| p.0 == *project) {
                        label.check { input type="checkbox" name="open" value=(format!("{project}:{id}")) checked[open(project, Some(id))]; (name) " / " (environment) }
                    }
                }
            }
        }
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
    let vaults = all(&app, &actor.org_id).await?;
    let places = places(&app, &actor.org_id).await?;
    Ok(ui::page(
        &actor,
        "Secrets",
        html! {
            p { "Variables can take their value from a vault at every deployment, so that the secret itself is not saved in OpenDeploy. Write " code { "PASSWORD=${{vault.NAME.SECRET}}" } "." }
            @for v in &vaults {
                h2 { (v.name) }
                p { (v.kind.name) ". Example: " code { "${{vault." (v.name) "." (v.kind.example) "}}" } }
                @if v.assignments.as_array().is_none_or(Vec::is_empty) { p.muted { "Not open to any project yet." } }
                (ui::action(&format!("/vaults/{}/test", v.id), "Test", None, &[]))
                a href=(format!("/vaults/{}/names", v.id)) { "Names of the secrets" }
                details {
                    summary { "Edit" }
                    form method="post" action=(format!("/vaults/{}", v.id)) { (fields(v.kind, Some(v), &places)) button { "Save vault" } }
                }
                (ui::action(&format!("/vaults/{}/delete", v.id), "Delete",
                    Some("Delete this vault from OpenDeploy? Services that use it can then not be deployed."), &[]))
            }
            h2 { "Add a vault" }
            @if let Some(kind) = KINDS.iter().find(|k| k.id == query.new) {
                form method="post" action="/vaults" { h3 { (kind.name) } (fields(kind, None, &places)) button { "Add vault" } }
                p { a href="/vaults" { "Another kind" } }
            } @else {
                form method="get" action="/vaults" {
                    label { "Kind" select name="new" { @for k in &KINDS { option value=(k.id) { (k.name) } } } }
                    button { "Continue" }
                }
            }
        },
    ))
}

struct Input {
    name: String,
    kind: &'static Kind,
    config: Value,
    assignments: Value,
}

/// `old` provides the secrets that were left empty.
fn read_input(
    form: &[(String, String)],
    old: Option<&Vault>,
    places: &[Place],
) -> AppResult<Input> {
    let get = |key: &str| {
        let pair = form.iter().find(|(k, _)| k == key);
        pair.map_or("", |(_, v)| v.trim())
    };
    let name = get("name");
    if name.is_empty()
        || name.len() > 50
        || !name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "-_".contains(c))
    {
        return bad("Use only letters, digits, dashes and underscores in the name.");
    }
    let kind = kind(get("kind"))?;
    let mut config = json!({"providerType": kind.id});
    let mut moved = false;
    for f in kind.fields {
        let value = match get(f.key) {
            "" => f.default,
            value => value,
        };
        if value.chars().any(char::is_control) {
            return bad(format!("{} is not valid.", f.label));
        }
        let is_address = matches!(
            f.key,
            "url" | "siteUrl" | "vaultUri" | "apiUrl" | "endpoint"
        );
        if is_address && !value.is_empty() && address(value).is_none() {
            return bad("The address must start with https:// or http://.");
        }
        if f.key == "region" && !value.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
            return bad("The region is not valid.");
        }
        if is_address && old.is_some_and(|o| o.get(f.key) != value) {
            moved = true;
        }
        if !value.is_empty() {
            config[f.key] = value.into();
        } else if f.required && (!f.secret || old.is_none()) {
            return bad(format!("{} is missing.", f.label));
        }
    }
    if let Some(old) = old {
        if old.kind.id != kind.id {
            return bad("Add a new vault to use another kind.");
        }
        for f in kind.fields.iter().filter(|f| f.secret) {
            if config[f.key].is_null() {
                if moved {
                    return bad("Enter the secret again, because the address has changed.");
                }
                config[f.key] = old.get(f.key).into();
            }
        }
    }
    let mut open: BTreeMap<&str, Vec<&str>> = BTreeMap::new();
    let chosen: Vec<&str> = form
        .iter()
        .filter(|(k, _)| k == "open")
        .map(|(_, v)| v.as_str())
        .collect();
    for value in &chosen {
        let (project, environment) = match value.split_once(':') {
            Some((project, id)) => (project, Some(id)),
            None => (*value, None),
        };
        let known = |p: &Place| p.0 == project && environment.is_none_or(|e| p.2 == e);
        if !places.iter().any(known) {
            return bad("Choose projects and environments from the list.");
        }
        let environments = open.entry(project).or_default();
        // An empty list stands for the whole project.
        if let Some(id) = environment
            && !chosen.contains(&project)
        {
            environments.push(id);
        }
    }
    let assignments = open
        .into_iter()
        .map(
            |(project, environments)| json!({"projectId": project, "environmentIds": environments}),
        )
        .collect::<Vec<_>>();
    Ok(Input {
        name: name.into(),
        kind,
        config,
        assignments: assignments.into(),
    })
}

fn taken(e: sqlx::Error) -> AppError {
    let unique = e
        .as_database_error()
        .is_some_and(|e| e.is_unique_violation());
    if unique {
        AppError::BadRequest("Another vault already has this name.".into())
    } else {
        e.into()
    }
}

pub async fn create(
    State(app): State<App>,
    actor: Actor,
    Form(form): Form<Vec<(String, String)>>,
) -> AppResult<Redirect> {
    let i = read_input(&form, None, &places(&app, &actor.org_id).await?)?;
    sqlx::query(
        r#"insert into vault_provider ("vaultProviderId", name, "providerType", config, assignments, "organizationId", "createdAt")
           values ($1, $2, $3::"VaultProviderType", $4, $5, $6, $7)"#,
    )
    .bind(random(21))
    .bind(i.name)
    .bind(i.kind.id)
    .bind(i.config)
    .bind(i.assignments)
    .bind(&actor.org_id)
    .bind(now_iso())
    .execute(&app.pool)
    .await
    .map_err(taken)?;
    Ok(Redirect::to("/vaults"))
}

pub async fn update(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(form): Form<Vec<(String, String)>>,
) -> AppResult<Redirect> {
    let old = find(&app, &actor.org_id, &id).await?;
    let i = read_input(&form, Some(&old), &places(&app, &actor.org_id).await?)?;
    sqlx::query(
        r#"update vault_provider set name = $2, config = $3, assignments = $4 where "vaultProviderId" = $1"#,
    )
    .bind(&id)
    .bind(i.name)
    .bind(i.config)
    .bind(i.assignments)
    .execute(&app.pool)
    .await
    .map_err(taken)?;
    Ok(Redirect::to("/vaults"))
}

pub async fn delete(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
) -> AppResult<Redirect> {
    find(&app, &actor.org_id, &id).await?;
    sqlx::query(r#"delete from vault_provider where "vaultProviderId" = $1"#)
        .bind(&id)
        .execute(&app.pool)
        .await?;
    Ok(Redirect::to("/vaults"))
}

pub async fn test(State(app): State<App>, actor: Actor, Path(id): Path<String>) -> AppResult<Html> {
    let vault = find(&app, &actor.org_id, &id).await?;
    vault.test().await?;
    Ok(ui::page(
        &actor,
        &vault.name,
        html! { p { "The connection works." } p { a href="/vaults" { "All vaults" } } },
    ))
}

pub async fn names(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
) -> AppResult<Html> {
    let vault = find(&app, &actor.org_id, &id).await?;
    let names = vault.names().await?;
    Ok(ui::page(
        &actor,
        &format!("Secrets in {}", vault.name),
        html! {
            p { a href="/vaults" { "All vaults" } }
            @if names.is_empty() { p.muted { "No secrets were found." } }
            @if names.len() >= MAX_NAMES { p.muted { "Only the first " (MAX_NAMES) " are listed." } }
            ul { @for name in &names { li { code { "${{vault." (vault.name) "." (name) "}}" } } } }
        },
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn form(pairs: &[(&str, &str)]) -> Vec<(String, String)> {
        pairs
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect()
    }

    fn place(project: &str, environment: &str) -> Place {
        (project.into(), "P".into(), environment.into(), "E".into())
    }

    #[test]
    fn signatures_match_the_aws_library() {
        let call = Signed {
            method: "POST",
            path: "/",
            query: "",
            headers: &[
                ("content-type", "application/x-amz-json-1.1"),
                ("host", "secretsmanager.eu-central-1.amazonaws.com"),
                ("x-amz-date", "20260131T235959Z"),
                ("x-amz-target", "secretsmanager.GetSecretValue"),
            ],
            body: r#"{"SecretId":"a"}"#,
            region: "eu-central-1",
            service: "secretsmanager",
            time: "20260131T235959Z",
        };
        assert_eq!(
            call.authorization("AKIDEXAMPLE", "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY"),
            "AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20260131/eu-central-1/secretsmanager/aws4_request, SignedHeaders=content-type;host;x-amz-date;x-amz-target, Signature=375f1137b7862c93c2c4d313b5e30311f0a0e3d2131d25fbbe89a59210553751"
        );
    }

    #[test]
    fn saved_secrets_do_not_follow_a_new_address() {
        let base = [
            ("name", "main"),
            ("kind", "hashicorp"),
            ("url", "https://a.example"),
        ];
        let places = [place("p1", "e1"), place("p1", "e2")];
        assert!(read_input(&form(&base), None, &places).is_err());
        let mut first = form(&base);
        first.extend(form(&[("token", "t0p"), ("open", "p1:e2")]));
        let i = read_input(&first, None, &places).unwrap();
        assert_eq!(i.config["mount"], "secret");
        let vault = Vault {
            id: "v".into(),
            name: i.name,
            kind: i.kind,
            config: i.config,
            assignments: i.assignments,
        };
        assert!(vault.serves("p1", "e2") && !vault.serves("p1", "e1"));
        let kept = read_input(&form(&base), Some(&vault), &places).unwrap();
        assert_eq!(kept.config["token"], "t0p");
        let mut moved = form(&base);
        moved[2].1 = "https://b.example".into();
        assert!(read_input(&moved, Some(&vault), &places).is_err());
        first.push(("open".into(), "p2".into()));
        assert!(read_input(&first, None, &places).is_err());
    }

    #[test]
    fn a_whole_project_wins_over_its_environments() {
        let places = [place("p1", "e1")];
        let f = form(&[
            ("name", "d"),
            ("kind", "doppler"),
            ("serviceToken", "x"),
            ("open", "p1:e1"),
            ("open", "p1"),
        ]);
        let i = read_input(&f, None, &places).unwrap();
        assert_eq!(
            i.assignments,
            json!([{"projectId": "p1", "environmentIds": []}])
        );
    }
}
