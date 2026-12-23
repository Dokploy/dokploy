//! Accounts at GitHub, GitLab, Gitea and Bitbucket, and the repositories services use from them.
//! The addresses the services call back stay those of the TypeScript build, because they are
//! registered there.

pub mod api;

use std::sync::LazyLock;
use std::time::Duration;

use axum::Form;
use axum::extract::{Path, Query, State};
use axum::http::{HeaderMap, HeaderValue, header};
use axum::response::{IntoResponse, Redirect, Response};
use base64::Engine;
use base64::engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD};
use chrono::Utc;
use maud::{Html, html};
use reqwest::{Method, RequestBuilder, Url};
use ring::signature::{RSA_PKCS1_SHA256, RsaKeyPair};
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use sqlx::{AssertSqlSafe, Row};

use crate::access::Actor;
use crate::apps::{check, git_key, optional};
use crate::build::{Access, Source, is_git_ref, is_git_url, is_repo_path};
use crate::error::{AppError, AppResult, bad};
use crate::orgs::clean_name;
use crate::swarm::{self, Service};
use crate::util::{now_iso, random};
use crate::webhook::origin;
use crate::{App, ui};

static HTTP: LazyLock<reqwest::Client> = LazyLock::new(|| {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(20))
        .user_agent("OpenDeploy")
        .build()
        .expect("the HTTP client can be built")
});

const BITBUCKET_API: &str = "https://api.bitbucket.org";
const MAX_PAGES: usize = 50;

pub struct Kind {
    pub id: &'static str,
    pub name: &'static str,
    owner: &'static str,
    repository: &'static str,
    pub branch: &'static str,
    folder: &'static str,
    account: &'static str,
}

const KINDS: [Kind; 4] = [
    Kind {
        id: "github",
        name: "GitHub",
        owner: "owner",
        repository: "repository",
        branch: "branch",
        folder: "buildPath",
        account: "githubId",
    },
    Kind {
        id: "gitlab",
        name: "GitLab",
        owner: "gitlabOwner",
        repository: "gitlabRepository",
        branch: "gitlabBranch",
        folder: "gitlabBuildPath",
        account: "gitlabId",
    },
    Kind {
        id: "gitea",
        name: "Gitea",
        owner: "giteaOwner",
        repository: "giteaRepository",
        branch: "giteaBranch",
        folder: "giteaBuildPath",
        account: "giteaId",
    },
    Kind {
        id: "bitbucket",
        name: "Bitbucket",
        owner: "bitbucketOwner",
        repository: "bitbucketRepository",
        branch: "bitbucketBranch",
        folder: "bitbucketBuildPath",
        account: "bitbucketId",
    },
];

pub fn kind(id: &str) -> Option<&'static Kind> {
    KINDS.iter().find(|k| k.id == id)
}

struct Account {
    /// The ID that services refer to.
    id: String,
    provider: String,
    kind: &'static Kind,
    name: String,
    user: String,
    shared: bool,
    row: Value,
}

struct Repository {
    owner: String,
    name: String,
    /// The path in the address of the repository.
    path: String,
    id: Option<i64>,
    default_branch: String,
}

impl Account {
    fn text(&self, column: &str) -> &str {
        self.row[column].as_str().unwrap_or("")
    }

    fn has(&self, columns: &[&str]) -> bool {
        columns.iter().all(|c| !self.text(c).is_empty())
    }

    fn ready(&self) -> bool {
        match self.kind.id {
            "github" => self.has(&["githubPrivateKey", "githubInstallationId"]),
            "bitbucket" => self.has(&["apiToken"]) || self.has(&["appPassword"]),
            _ => self.has(&["access_token"]),
        }
    }

    fn editable(&self, actor: &Actor) -> bool {
        actor.is_admin() || (self.user == actor.id && actor.may("git"))
    }

    /// The address people see.
    fn url(&self) -> &str {
        match self.kind.id {
            "github" => self.text("githubUrl"),
            "gitlab" => self.text("gitlabUrl"),
            "gitea" => self.text("giteaUrl"),
            _ => "https://bitbucket.org",
        }
        .trim_end_matches('/')
    }

    /// The address this machine uses.
    fn base(&self) -> &str {
        let internal = match self.kind.id {
            "gitlab" => self.text("gitlabInternalUrl"),
            "gitea" => self.text("giteaInternalUrl"),
            _ => "",
        };
        match internal.trim_end_matches('/') {
            "" => self.url(),
            internal => internal,
        }
    }

    fn api(&self) -> AppResult<String> {
        Ok(match self.kind.id {
            "github" => github_api(self.url())?,
            "gitlab" => format!("{}/api/v4", self.base()),
            "gitea" => format!("{}/api/v1", self.base()),
            _ => format!("{BITBUCKET_API}/2.0"),
        })
    }
}

async fn send(request: RequestBuilder, service: &str) -> AppResult<Value> {
    let failed = |e: reqwest::Error| {
        AppError::Remote(format!("{service} did not answer: {}.", e.without_url()))
    };
    let response = request.send().await.map_err(failed)?;
    let status = response.status();
    let body = response.bytes().await.map_err(failed)?;
    let value: Value = serde_json::from_slice(&body).unwrap_or_default();
    if !status.is_success() || value["error"].is_string() {
        let reason = ["error_description", "message", "error"]
            .iter()
            .find_map(|k| value[k].as_str())
            .or(value["error"]["message"].as_str())
            .unwrap_or("");
        let reason: String = reason.chars().take(300).collect();
        return Err(AppError::Remote(
            format!("{service} refused the request ({status}). {reason}")
                .trim()
                .into(),
        ));
    }
    Ok(value)
}

/// Returns the address without a path, or an error. Only https, because app secrets go there.
fn github_url(text: &str) -> AppResult<String> {
    let text = text.trim();
    let text = match text {
        "" => "https://github.com".into(),
        t if t.contains("://") => t.to_string(),
        t => format!("https://{t}"),
    };
    let url = Url::parse(&text).ok().filter(|u| {
        u.scheme() == "https"
            && u.username().is_empty()
            && u.password().is_none()
            && u.host_str()
                .is_some_and(|h| h.contains('.') && !h.ends_with('.'))
    });
    match url {
        Some(url) => Ok(url.origin().ascii_serialization()),
        None => bad("Enter the https:// address of GitHub."),
    }
}

fn github_api(url: &str) -> AppResult<String> {
    let url = github_url(url)?;
    let host = url.trim_start_matches("https://");
    Ok(match host {
        "github.com" | "www.github.com" => "https://api.github.com".into(),
        h if h.ends_with(".ghe.com") => format!("https://api.{h}"),
        h => format!("https://{h}/api/v3"),
    })
}

fn github_request(method: Method, url: &str) -> RequestBuilder {
    HTTP.request(method, url)
        .header(header::ACCEPT, "application/vnd.github+json")
        .header("x-github-api-version", "2022-11-28")
}

/// Proves to GitHub that a request comes from the app itself.
fn app_token(id: i64, pem: &str) -> AppResult<String> {
    let wrong = || AppError::BadRequest("The private key of this GitHub app is not valid.".into());
    let body: String = pem
        .lines()
        .filter(|l| !l.starts_with("-----"))
        .flat_map(|l| l.trim().chars())
        .collect();
    let der = STANDARD.decode(body).map_err(|_| wrong())?;
    let key = if pem.contains("BEGIN RSA PRIVATE KEY") {
        RsaKeyPair::from_der(&der)
    } else {
        RsaKeyPair::from_pkcs8(&der)
    }
    .map_err(|_| wrong())?;
    let now = Utc::now().timestamp();
    let part = |v: Value| URL_SAFE_NO_PAD.encode(v.to_string());
    // GitHub refuses a token from the future, and clocks differ a little.
    let text = format!(
        "{}.{}",
        part(json!({"alg": "RS256", "typ": "JWT"})),
        part(json!({"iat": now - 60, "exp": now + 540, "iss": id.to_string()}))
    );
    let mut signature = vec![0; key.public().modulus_len()];
    key.sign(
        &RSA_PKCS1_SHA256,
        &ring::rand::SystemRandom::new(),
        text.as_bytes(),
        &mut signature,
    )
    .map_err(|_| wrong())?;
    Ok(format!("{text}.{}", URL_SAFE_NO_PAD.encode(signature)))
}

async fn as_app(account: &Account, method: Method, path: &str) -> AppResult<Value> {
    let id = account.row["githubAppId"].as_i64().unwrap_or(0);
    let token = app_token(id, account.text("githubPrivateKey"))?;
    let request = github_request(method, &format!("{}{path}", account.api()?)).bearer_auth(token);
    send(request, "GitHub").await
}

/// Exchanges a code or a refresh token for an access token and saves it.
async fn exchange(
    account: &Account,
    form: &[(&str, &str)],
    tx: &mut sqlx::Transaction<'static, sqlx::Postgres>,
) -> AppResult<String> {
    let (path, id, secret) = match account.kind.id {
        "gitlab" => ("/oauth/token", "application_id", "secret"),
        _ => ("/login/oauth/access_token", "client_id", "client_secret"),
    };
    let mut fields = form.to_vec();
    fields.push(("client_id", account.text(id)));
    fields.push(("client_secret", account.text(secret)));
    let body = serde_urlencoded::to_string(&fields).expect("text pairs can be encoded");
    let request = HTTP
        .post(format!("{}{path}", account.base()))
        .header(header::ACCEPT, "application/json")
        .header(header::CONTENT_TYPE, "application/x-www-form-urlencoded")
        .body(body);
    let answer = send(request, account.kind.name).await?;
    let Some(token) = answer["access_token"].as_str() else {
        return Err(AppError::Remote(format!(
            "{} sent no access token.",
            account.kind.name
        )));
    };
    let table = account.kind.id;
    sqlx::query(AssertSqlSafe(format!(
        r#"update {table} set access_token = $1, refresh_token = coalesce($2, refresh_token), expires_at = $3 where "{table}Id" = $4"#
    )))
    .bind(token)
    .bind(answer["refresh_token"].as_str())
    .bind(
        answer["expires_in"]
            .as_i64()
            .and_then(|s| i32::try_from(Utc::now().timestamp() + s).ok()),
    )
    .bind(&account.id)
    .execute(&mut **tx)
    .await?;
    Ok(token.into())
}

/// A token for the API and for cloning. Bitbucket has none, see `sign`.
async fn token(app: &App, account: &Account) -> AppResult<String> {
    let name = &account.name;
    if !account.ready() {
        return bad(format!(
            "The account {name} is not connected yet. Finish that under Git accounts first."
        ));
    }
    if account.kind.id == "github" {
        let path = format!(
            "/app/installations/{}/access_tokens",
            account.text("githubInstallationId")
        );
        let answer = as_app(account, Method::POST, &path).await?;
        return match answer["token"].as_str() {
            Some(token) => Ok(token.into()),
            None => Err(AppError::Remote("GitHub sent no access token.".into())),
        };
    }
    // A refresh token works once, so others wait here for the new one instead of using it again.
    let mut tx = app.pool.begin().await?;
    let table = account.kind.id;
    let row: Value = sqlx::query_scalar(AssertSqlSafe(format!(
        r#"select to_jsonb(t) from {table} t where "{table}Id" = $1 for update"#
    )))
    .bind(&account.id)
    .fetch_one(&mut *tx)
    .await?;
    let fresh = Account {
        row,
        id: account.id.clone(),
        provider: account.provider.clone(),
        name: account.name.clone(),
        user: account.user.clone(),
        ..*account
    };
    let expires = fresh.row["expires_at"].as_i64();
    let valid = expires.is_none_or(|at| at > Utc::now().timestamp() + 120);
    let refresh = fresh.text("refresh_token").to_string();
    if valid || refresh.is_empty() {
        return Ok(fresh.text("access_token").into());
    }
    let form = [
        ("grant_type", "refresh_token"),
        ("refresh_token", refresh.as_str()),
    ];
    let token = exchange(&fresh, &form, &mut tx).await.map_err(|e| {
        AppError::Remote(format!(
            "The access of the account {name} has expired and could not be renewed. Connect it again under Git accounts. {}",
            crate::jobs::describe(e)
        ))
    })?;
    tx.commit().await?;
    Ok(token)
}

/// Adds what the service wants to see from someone with this token.
fn sign(account: &Account, request: RequestBuilder, token: &str) -> RequestBuilder {
    match account.kind.id {
        "gitlab" | "github" => request.bearer_auth(token),
        "gitea" => request.header(header::AUTHORIZATION, format!("token {token}")),
        _ => match account.text("apiToken") {
            "" => request.basic_auth(
                account.text("bitbucketUsername"),
                Some(account.text("appPassword")),
            ),
            api => request.basic_auth(account.text("bitbucketEmail"), Some(api)),
        },
    }
}

struct Client<'a> {
    account: &'a Account,
    token: String,
}

impl<'a> Client<'a> {
    async fn new(app: &App, account: &'a Account) -> AppResult<Self> {
        let token = match account.kind.id {
            "bitbucket" => String::new(),
            _ => token(app, account).await?,
        };
        Ok(Self { account, token })
    }

    async fn get(&self, url: &str) -> AppResult<Value> {
        let request = match self.account.kind.id {
            "github" => github_request(Method::GET, url),
            _ => HTTP.get(url).header(header::ACCEPT, "application/json"),
        };
        send(
            sign(self.account, request, &self.token),
            self.account.kind.name,
        )
        .await
    }

    /// Reads every page of a list.
    async fn all(&self, path: &str, field: &str) -> AppResult<Vec<Value>> {
        let api = self.account.api()?;
        let mark = if path.contains('?') { '&' } else { '?' };
        let mut list = Vec::new();
        if self.account.kind.id == "bitbucket" {
            let mut next = Some(format!("{api}{path}{mark}pagelen=100"));
            for _ in 0..MAX_PAGES {
                // The password goes along, so an address elsewhere is not followed.
                let Some(url) = next.filter(|u| u.starts_with(&format!("{BITBUCKET_API}/"))) else {
                    break;
                };
                let mut page = self.get(&url).await?;
                next = page["next"].as_str().map(str::to_string);
                if let Value::Array(items) = page["values"].take() {
                    list.extend(items);
                }
            }
            return Ok(list);
        }
        let size = if self.account.kind.id == "gitea" {
            "limit=50"
        } else {
            "per_page=100"
        };
        for number in 1..=MAX_PAGES {
            let mut page = self
                .get(&format!("{api}{path}{mark}{size}&page={number}"))
                .await?;
            let items = if field.is_empty() {
                page
            } else {
                page[field].take()
            };
            match items {
                // Servers may allow fewer entries than asked for, so only an empty page is the end.
                Value::Array(items) if !items.is_empty() => list.extend(items),
                _ => break,
            }
        }
        Ok(list)
    }

    async fn repositories(&self) -> AppResult<Vec<String>> {
        let account = self.account;
        let (path, field) = match account.kind.id {
            "github" => ("/installation/repositories".to_string(), "repositories"),
            "gitlab" => ("/projects?membership=true".into(), ""),
            "gitea" => ("/user/repos".into(), ""),
            _ => {
                let owner = match account.text("bitbucketWorkspaceName") {
                    "" => account.text("bitbucketUsername"),
                    workspace => workspace,
                };
                (format!("/repositories/{}", encode(owner)), "")
            }
        };
        let groups = account.text("group_name").to_lowercase();
        let groups: Vec<&str> = groups
            .split(',')
            .map(str::trim)
            .filter(|g| !g.is_empty())
            .collect();
        let shown = |r: &Value| {
            let space = &r["namespace"];
            let path = space["full_path"].as_str().unwrap_or("").to_lowercase();
            match account.kind.id {
                "gitlab" if groups.is_empty() => space["kind"] == "user",
                "gitlab" => groups.iter().any(|g| path.starts_with(g)),
                _ => true,
            }
        };
        let mut list: Vec<String> = self
            .all(&path, field)
            .await?
            .iter()
            .filter(|r| shown(r))
            .filter_map(|r| {
                r["path_with_namespace"]
                    .as_str()
                    .or(r["full_name"].as_str())
                    .map(str::to_string)
            })
            .collect();
        list.sort_by_key(|p| p.to_lowercase());
        Ok(list)
    }

    fn repository_path(&self, path: &str) -> AppResult<String> {
        check_path(path)?;
        Ok(match self.account.kind.id {
            "github" | "gitea" => format!("/repos/{path}"),
            "gitlab" => format!("/projects/{}", encode(path)),
            _ => format!("/repositories/{path}"),
        })
    }

    /// Asks the service, which also proves that this account may read the repository.
    async fn repository(&self, path: &str) -> AppResult<Repository> {
        let r = self
            .get(&format!(
                "{}{}",
                self.account.api()?,
                self.repository_path(path)?
            ))
            .await?;
        let text = |v: &Value| v.as_str().unwrap_or("").to_string();
        let gitlab = self.account.kind.id == "gitlab";
        let path = text(
            &r[if gitlab {
                "path_with_namespace"
            } else {
                "full_name"
            }],
        );
        check_path(&path)?;
        Ok(Repository {
            owner: match self.account.kind.id {
                "gitlab" => text(&r["namespace"]["path"]),
                "bitbucket" => text(&r["workspace"]["slug"]),
                _ => text(&r["owner"]["login"]),
            },
            name: text(&r["name"]),
            id: r["id"].as_i64().filter(|_| gitlab),
            default_branch: r["default_branch"]
                .as_str()
                .or(r["mainbranch"]["name"].as_str())
                .unwrap_or("")
                .into(),
            path,
        })
    }

    async fn branches(&self, path: &str) -> AppResult<Vec<String>> {
        let end = match self.account.kind.id {
            "gitlab" => "/repository/branches",
            "bitbucket" => "/refs/branches",
            _ => "/branches",
        };
        let path = format!("{}{end}", self.repository_path(path)?);
        Ok(self
            .all(&path, "")
            .await?
            .iter()
            .filter_map(|b| b["name"].as_str().map(str::to_string))
            .collect())
    }

    fn access(&self) -> Access {
        let login = match (self.account.kind.id, self.account.text("apiToken")) {
            ("bitbucket", "") => format!(
                "{}:{}",
                self.account.text("bitbucketUsername"),
                self.account.text("appPassword")
            ),
            ("bitbucket", api) => format!("x-bitbucket-api-token-auth:{api}"),
            _ => format!("oauth2:{}", self.token),
        };
        Access::Header(format!("Authorization: Basic {}", STANDARD.encode(login)))
    }
}

/// Encodes one part of a path.
fn encode(text: &str) -> String {
    text.bytes()
        .map(|b| match b {
            b'a'..=b'z' | b'A'..=b'Z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                (b as char).to_string()
            }
            _ => format!("%{b:02X}"),
        })
        .collect()
}

fn check_path(path: &str) -> AppResult<()> {
    let part = |p: &str| {
        !p.is_empty()
            && p != "."
            && p != ".."
            && !p.starts_with('-')
            && p.chars()
                .all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c))
    };
    if !path.contains('/') || !path.split('/').all(part) {
        return bad("Choose a repository.");
    }
    Ok(())
}

const ACCOUNTS: &str = r#"select g."gitProviderId", g.name, g."userId", g."sharedWithOrganization", g."providerType"::text,
         coalesce(to_jsonb(a), to_jsonb(b), to_jsonb(c), to_jsonb(d))
       from git_provider g left join github a on a."gitProviderId" = g."gitProviderId"
       left join gitlab b on b."gitProviderId" = g."gitProviderId"
       left join gitea c on c."gitProviderId" = g."gitProviderId"
       left join bitbucket d on d."gitProviderId" = g."gitProviderId"
       where g."organizationId" = $1"#;

/// Accounts of the organization. Members see their own and shared ones.
async fn accounts(app: &App, actor: &Actor) -> AppResult<Vec<Account>> {
    let rows = sqlx::query(AssertSqlSafe(format!(
        r#"{ACCOUNTS} and ($2 or g."userId" = $3 or g."sharedWithOrganization") order by g."createdAt" desc"#
    )))
    .bind(&actor.org_id)
    .bind(actor.is_admin())
    .bind(&actor.id)
    .fetch_all(&app.pool)
    .await?;
    Ok(rows.iter().filter_map(read).collect())
}

fn read(r: &sqlx::postgres::PgRow) -> Option<Account> {
    let kind = kind(r.get(4))?;
    let row: Value = r.get::<Option<Value>, _>(5)?;
    Some(Account {
        id: row[kind.account].as_str()?.into(),
        provider: r.get(0),
        kind,
        name: r.get(1),
        user: r.get(2),
        shared: r.get(3),
        row,
    })
}

async fn find(app: &App, actor: &Actor, id: &str) -> AppResult<Account> {
    accounts(app, actor)
        .await?
        .into_iter()
        .find(|a| a.id == id)
        .ok_or(AppError::NotFound)
}

async fn editable(app: &App, actor: &Actor, id: &str) -> AppResult<Account> {
    let account = find(app, actor, id).await?;
    if !account.editable(actor) {
        return Err(AppError::Forbidden(
            "Only the person who added this account or an admin can change it.",
        ));
    }
    Ok(account)
}

/// Where the code of a service comes from and how to get it. The service was already checked, so
/// this also works for people who could not choose the account themselves.
pub async fn source(app: &App, actor: &Actor, s: &Service) -> AppResult<Source> {
    let submodules = s.flag("enableSubmodules");
    let chosen = s.text("sourceType");
    if chosen == "git" {
        let access = match s.text("customGitSSHKeyId") {
            "" => Access::Open,
            key => Access::Key(git_key(&app.pool, actor, key).await?),
        };
        return Ok(Source {
            url: s.text("customGitUrl").into(),
            branch: s.text("customGitBranch").into(),
            folder: s.text("customGitBuildPath").into(),
            submodules,
            access,
        });
    }
    let (account, kind) = service_account(app, s).await?;
    let client = Client::new(app, &account).await?;
    Ok(Source {
        url: format!("{}/{}.git", account.base(), service_path(s, kind)?),
        branch: s.text(kind.branch).into(),
        folder: s.text(kind.folder).into(),
        submodules,
        access: client.access(),
    })
}

async fn service_account(app: &App, s: &Service) -> AppResult<(Account, &'static Kind)> {
    let Some(kind) = kind(s.text("sourceType")) else {
        return bad("This source type is not supported by this version yet.");
    };
    let row = sqlx::query(AssertSqlSafe(format!(
        r#"{ACCOUNTS} and coalesce(a."githubId", b."gitlabId", c."giteaId", d."bitbucketId") = $2"#
    )))
    .bind(&s.organization_id)
    .bind(s.text(kind.account))
    .fetch_optional(&app.pool)
    .await?;
    let Some(account) = row.as_ref().and_then(read).filter(|a| a.kind.id == kind.id) else {
        return bad(format!(
            "The {} account of this service no longer exists. Choose a repository again.",
            kind.name
        ));
    };
    Ok((account, kind))
}

/// The pull requests of a service's repository at GitHub.
pub struct PullRequests {
    account: Account,
    token: String,
    path: String,
}

impl PullRequests {
    pub async fn of(app: &App, s: &Service) -> AppResult<Self> {
        let (account, kind) = service_account(app, s).await?;
        if kind.id != "github" {
            return bad("Previews need a repository at GitHub as the source.");
        }
        Ok(Self {
            token: token(app, &account).await?,
            path: format!("/repos/{}", service_path(s, kind)?),
            account,
        })
    }

    fn client(&self) -> Client<'_> {
        Client {
            account: &self.account,
            token: self.token.clone(),
        }
    }

    pub async fn may_write(&self, login: &str) -> AppResult<bool> {
        let url = format!(
            "{}{}/collaborators/{}/permission",
            self.account.api()?,
            self.path,
            encode(login)
        );
        let answer = self.client().get(&url).await?;
        Ok(matches!(
            answer["permission"].as_str(),
            Some("write" | "maintain" | "admin")
        ))
    }

    pub async fn comments(&self, number: &str) -> AppResult<Vec<Value>> {
        let path = format!("{}/issues/{number}/comments", self.path);
        self.client().all(&path, "").await
    }

    /// Changes the comment `id`, or writes a new one if there is none. Returns its ID.
    pub async fn comment(&self, number: &str, id: &str, text: &str) -> AppResult<String> {
        let api = format!("{}{}/issues", self.account.api()?, self.path);
        let write = async |method, url: String| {
            let request = github_request(method, &url).json(&json!({"body": text}));
            send(sign(&self.account, request, &self.token), "GitHub").await
        };
        if !id.is_empty() && id.bytes().all(|b| b.is_ascii_digit()) {
            match write(Method::PATCH, format!("{api}/comments/{id}")).await {
                Ok(_) => return Ok(id.into()),
                Err(AppError::Remote(reason)) if reason.contains("(404") => {}
                Err(e) => return Err(e),
            }
        }
        let answer = write(Method::POST, format!("{api}/{number}/comments")).await?;
        Ok(answer["id"].to_string())
    }
}

fn service_path(s: &Service, kind: &Kind) -> AppResult<String> {
    let path = match (kind.id, s.text("bitbucketRepositorySlug")) {
        ("gitlab", _) => s.text("gitlabPathNamespace").to_string(),
        ("bitbucket", slug) if !slug.is_empty() => format!("{}/{slug}", s.text(kind.owner)),
        _ => format!("{}/{}", s.text(kind.owner), s.text(kind.repository)),
    };
    check_path(&path)?;
    Ok(path)
}

/// Ties a visit from outside to the session that started it.
fn mark(actor: &Actor, what: &str) -> String {
    let digest = Sha256::digest(format!("git account\n{}\n{what}", actor.token));
    URL_SAFE_NO_PAD.encode(&digest[..18])
}

pub async fn list(State(app): State<App>, actor: Actor) -> AppResult<Html> {
    let accounts = accounts(&app, &actor).await?;
    Ok(ui::page(
        &actor,
        "Git",
        html! {
            p { "Connect an account to choose its repositories, private ones too, as the source of applications and Compose services." }
            @if accounts.is_empty() { p.muted { "No accounts yet." } } @else {
                (ui::table(&["Name", "Service", "Status", ""], html! {
                    @for a in &accounts {
                        @let base = format!("/git-accounts/{}", a.id);
                        tr {
                            td { (a.name) @if a.shared { br; span.muted { "Shared with the organization" } } }
                            td { (a.kind.name) br; span.muted { (a.url()) } }
                            td { (ui::badge(if a.ready() { "active" } else { "not connected" })) }
                            td {
                                @if a.ready() { a href=(format!("{base}/repositories")) { "Repositories" } " " }
                                @if a.editable(&actor) {
                                    @if a.kind.id != "bitbucket" {
                                        a href=(format!("{base}/connect")) { @if a.kind.id == "github" { "Install" } @else if a.ready() { "Connect again" } @else { "Connect" } } " "
                                    }
                                    @if a.kind.id == "github" && !a.ready() {
                                        (ui::action(&format!("{base}/find"), "I have installed it", None, &[]))
                                    }
                                    a href=(base) { "Edit" } " "
                                    @if a.user == actor.id {
                                        (ui::action(&format!("{base}/share"), if a.shared { "Stop sharing" } else { "Share" },
                                            (!a.shared).then_some("Let every member of the organization use the repositories of this account?"), &[("on", if a.shared { "" } else { "yes" })]))
                                    }
                                    (ui::action(&format!("{base}/delete"), "Delete", Some(&format!("Delete the account {}? Services that use it keep running, but cannot be deployed until you choose another source.", a.name)), &[]))
                                }
                            }
                        }
                    }
                }))
            }
            h2 { "Add an account" }
            p { @for k in &KINDS { a href=(format!("/git-accounts/new/{}", k.id)) { (k.name) } " " } }
        },
    ))
}

#[derive(Deserialize)]
pub struct NewQuery {
    url: Option<String>,
    #[serde(default)]
    organization: String,
}

pub async fn new(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Query(query): Query<NewQuery>,
    headers: HeaderMap,
) -> AppResult<Response> {
    let kind = kind(&id).ok_or(AppError::NotFound)?;
    if kind.id == "github" {
        let domain = crate::traefik::panel_host(&app.pool).await?;
        return new_github(&actor, query, &headers, domain);
    }
    let title = format!("Connect {}", kind.name);
    Ok(ui::page(
        &actor,
        &title,
        html! {
            (help(kind, &origin(&headers)))
            form method="post" action=(format!("/git-accounts/new/{}", kind.id)) {
                (fields(kind, None))
                button { "Save" }
            }
        },
    )
    .into_response())
}

fn callback(kind: &Kind, origin: &str) -> String {
    format!("{origin}/api/providers/{}/callback", kind.id)
}

fn help(kind: &Kind, origin: &str) -> Html {
    html! {
        @match kind.id {
            "gitlab" => ol {
                li { "Open your GitLab profile settings and add an application." }
                li { "Use this redirect URI: " code { (callback(kind, origin)) } }
                li { "Choose the scopes api, read_user and read_repository." }
                li { "Copy the application ID and the secret into the form below." }
            },
            "gitea" => ol {
                li { "Open your Gitea settings, then Applications, and create an OAuth2 application." }
                li { "Use this redirect URI: " code { (callback(kind, origin)) } }
                li { "Copy the client ID and the client secret into the form below." }
            },
            _ => ol {
                li { "Create an API token with scopes for Bitbucket at " a href="https://id.atlassian.com/manage-profile/security/api-tokens" rel="noreferrer" { "id.atlassian.com" } "." }
                li { "Choose the scopes read:repository:bitbucket and read:workspace:bitbucket." }
                li { "Copy the token into the form below. It expires after a year at most." }
            },
        }
    }
}

fn fields(kind: &Kind, a: Option<&Account>) -> Html {
    let text = |column: &str| a.map_or("", |a| a.text(column));
    let secret = |name: &'static str, label: &str, saved: bool| {
        html! {
            label { (label) input name=(name) type="password" autocomplete="new-password" required[a.is_none()]
                placeholder=[saved.then_some("Saved. Leave empty to keep it.")]; }
        }
    };
    html! {
        label { "Name" input name="name" required maxlength="100" value=(a.map_or("", |a| &a.name)); }
        @match kind.id {
            "gitlab" | "gitea" => {
                @let (address, internal, client, hidden) = if kind.id == "gitlab" {
                    ("gitlabUrl", "gitlabInternalUrl", "application_id", "secret")
                } else {
                    ("giteaUrl", "giteaInternalUrl", "client_id", "client_secret")
                };
                label { (kind.name) " address" input name="url" type="url" required value=(match text(address) { "" => format!("https://{}.com", kind.id), t => t.into() }); }
                label { "Address inside the server's network (usually empty)" input name="internal" type="url" value=(text(internal)) placeholder="http://gitlab:80"; }
                label { @if kind.id == "gitlab" { "Application ID" } @else { "Client ID" } input name="client" required autocomplete="off" value=(text(client)); }
                (secret("secret", "Secret", !text(hidden).is_empty()))
                @if kind.id == "gitlab" {
                    label { "Groups, separated by commas (empty for your own projects)" input name="groups" autocapitalize="off" value=(text("group_name")); }
                }
            }
            "bitbucket" => {
                label { "Bitbucket user name" input name="client" required autocapitalize="off" autocomplete="off" value=(text("bitbucketUsername")); }
                label { "Email of the Atlassian account" input name="email" type="email" required value=(text("bitbucketEmail")); }
                (secret("secret", "API token", !text("apiToken").is_empty()))
                label { "Workspace (empty for your own)" input name="groups" autocapitalize="off" value=(text("bitbucketWorkspaceName")); }
            }
            _ => {}
        }
    }
}

/// Where GitHub reports pushes, if it can reach this OpenDeploy at all.
fn hook_origin(origin: &str, domain: Option<String>) -> Option<String> {
    let host = origin.split_once("://").map_or(origin, |(_, h)| h);
    let host = host.strip_prefix('[').map_or_else(
        || host.split(':').next().unwrap_or(""),
        |h| h.split(']').next().unwrap_or(""),
    );
    let here = host == "localhost"
        || host.ends_with(".localhost")
        || host
            .parse::<std::net::IpAddr>()
            .is_ok_and(|ip| ip.is_loopback());
    domain
        .map(|d| format!("https://{d}"))
        .or_else(|| (!here).then(|| origin.to_string()))
}

/// GitHub creates the app from a description that the browser sends, so two steps are needed:
/// first where, then the button that goes there.
fn new_github(
    actor: &Actor,
    query: NewQuery,
    headers: &HeaderMap,
    domain: Option<String>,
) -> AppResult<Response> {
    let Some(url) = query.url else {
        return Ok(ui::page(actor, "Connect GitHub", html! {
            p { "OpenDeploy uses a GitHub app of your own. GitHub creates it for you, and then you choose which repositories it may read." }
            form method="get" action="/git-accounts/new/github" {
                label { "GitHub address" input name="url" type="url" required value="https://github.com"; }
                label { "GitHub organization (empty for your own account)" input name="organization" autocapitalize="off"; }
                button { "Continue" }
            }
        })
        .into_response());
    };
    let url = github_url(&url)?;
    let organization = query.organization.trim();
    if !organization
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    {
        return bad("Enter the name of the organization as it is in its GitHub address.");
    }
    let origin = origin(headers);
    let setup = format!("{origin}/api/providers/github/setup");
    let hook = hook_origin(&origin, domain);
    let manifest = json!({
        "name": format!("OpenDeploy-{}-{}", Utc::now().format("%Y-%m-%d"), random(6).to_lowercase()),
        "url": origin,
        "redirect_url": format!("{setup}?githubUrl={}", encode(&url)),
        "callback_urls": [setup],
        // GitHub refuses the whole app if it could never reach this address, so it gets a stand-in.
        "hook_attributes": {
            "url": format!("{}/api/deploy/github", hook.as_deref().unwrap_or("https://example.com")),
            "active": hook.is_some(),
        },
        "public": false,
        "request_oauth_on_install": true,
        "default_permissions": {"contents": "read", "metadata": "read", "emails": "read", "pull_requests": "write"},
        "default_events": ["pull_request", "push"],
    });
    let place = match organization {
        "" => String::new(),
        o => format!("/organizations/{o}"),
    };
    let action = format!(
        "{url}{place}/settings/apps/new?state=gh_init.{}",
        mark(actor, &url)
    );
    let mut response = ui::page(actor, "Connect GitHub", html! {
        p { "GitHub now asks for the name of the app. Afterwards, come back here and press Install to choose the repositories." }
        @match &hook {
            None => p.muted { "You opened OpenDeploy at an address that only this computer knows, so GitHub cannot report pushes. Deploying by hand works. To deploy on every push, open OpenDeploy at an address that GitHub can reach before you create the app." },
            Some(hook) if hook.starts_with("http://") => p.muted { "Pushes start deployments only if GitHub can reach " code { (hook) } "." },
            Some(_) => {},
        }
        form method="post" action=(action) {
            input type="hidden" name="manifest" value=(manifest);
            button { "Create the app at GitHub" }
        }
    })
    .into_response();
    let policy = format!(
        "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self' {url}"
    );
    if let Ok(value) = HeaderValue::from_str(&policy) {
        response
            .headers_mut()
            .insert(header::CONTENT_SECURITY_POLICY, value);
    }
    Ok(response)
}

#[derive(Deserialize)]
pub struct AccountInput {
    name: String,
    #[serde(default)]
    url: String,
    #[serde(default)]
    internal: String,
    #[serde(default)]
    client: String,
    #[serde(default)]
    secret: String,
    #[serde(default)]
    email: String,
    #[serde(default)]
    groups: String,
}

fn service_url(text: &str) -> AppResult<String> {
    let url = Url::parse(text.trim()).ok().filter(|u| {
        matches!(u.scheme(), "http" | "https")
            && u.username().is_empty()
            && u.password().is_none()
            && u.query().is_none()
            && u.fragment().is_none()
    });
    match url {
        Some(u) => Ok(u.as_str().trim_end_matches('/').into()),
        None => bad("Enter an address that starts with https:// or http://."),
    }
}

/// The columns to save. An address that changes takes the saved secrets with it, so nobody can
/// send them somewhere else by editing it.
fn columns(kind: &Kind, i: &AccountInput, old: Option<&Account>) -> AppResult<Value> {
    let (client, secret) = (i.client.trim(), i.secret.trim());
    if kind.id == "github" {
        return Ok(json!({}));
    }
    if client.is_empty() || (secret.is_empty() && old.is_none()) {
        return bad("Fill in all fields.");
    }
    if kind.id == "bitbucket" {
        let mut row = json!({
            "bitbucketUsername": client, "bitbucketEmail": optional(i.email.trim()),
            "bitbucketWorkspaceName": optional(i.groups.trim()),
        });
        if !secret.is_empty() {
            row["apiToken"] = secret.into();
            row["appPassword"] = Value::Null;
        }
        return Ok(row);
    }
    let url = service_url(&i.url)?;
    let internal = match i.internal.trim() {
        "" => None,
        text => Some(service_url(text)?),
    };
    let gitlab = kind.id == "gitlab";
    let (id, hidden) = if gitlab {
        ("application_id", "secret")
    } else {
        ("client_id", "client_secret")
    };
    let mut row = json!({});
    if let Some(old) = old {
        let moved = old.url() != url || old.base() != internal.as_deref().unwrap_or(&url);
        if moved && secret.is_empty() {
            return bad("Enter the secret again, because the address has changed.");
        }
        if moved || old.text(id) != client || !secret.is_empty() {
            for column in ["access_token", "refresh_token", "expires_at"] {
                row[column] = Value::Null;
            }
        }
    }
    row[id] = client.into();
    if !secret.is_empty() {
        row[hidden] = secret.into();
    }
    row[format!("{}Url", kind.id)] = url.into();
    row[format!("{}InternalUrl", kind.id)] = internal.into();
    if gitlab {
        row["group_name"] = optional(i.groups.trim()).into();
    }
    Ok(row)
}

async fn insert(
    app: &App,
    actor: &Actor,
    kind: &'static Kind,
    name: &str,
    mut row: Value,
) -> AppResult<String> {
    let (provider, id) = (random(21), random(21));
    row[kind.account] = id.as_str().into();
    row["gitProviderId"] = provider.as_str().into();
    let columns: Vec<String> = row
        .as_object()
        .expect("columns are an object")
        .keys()
        .map(|c| format!("\"{c}\""))
        .collect();
    let columns = columns.join(", ");
    let mut tx = app.pool.begin().await?;
    sqlx::query(
        r#"insert into git_provider ("gitProviderId", name, "providerType", "createdAt", "organizationId", "userId")
           values ($1, $2, $3::"gitProviderType", $4, $5, $6)"#,
    )
    .bind(&provider)
    .bind(name)
    .bind(kind.id)
    .bind(now_iso())
    .bind(&actor.org_id)
    .bind(&actor.id)
    .execute(&mut *tx)
    .await?;
    sqlx::query(AssertSqlSafe(format!(
        r#"insert into {t} ({columns}) select {columns} from jsonb_populate_record(null::{t}, $1)"#,
        t = kind.id
    )))
    .bind(&row)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(id)
}

pub async fn create(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    headers: HeaderMap,
    Form(i): Form<AccountInput>,
) -> AppResult<Redirect> {
    let kind = kind(&id)
        .filter(|k| k.id != "github")
        .ok_or(AppError::NotFound)?;
    let name = clean_name(&i.name)?;
    let mut row = columns(kind, &i, None)?;
    if kind.id != "bitbucket" {
        row["redirect_uri"] = callback(kind, &origin(&headers)).into();
    }
    let id = insert(&app, &actor, kind, name, row).await?;
    Ok(Redirect::to(&match kind.id {
        "bitbucket" => format!("/git-accounts/{id}/repositories"),
        _ => format!("/git-accounts/{id}/connect"),
    }))
}

pub async fn edit(State(app): State<App>, actor: Actor, Path(id): Path<String>) -> AppResult<Html> {
    let a = editable(&app, &actor, &id).await?;
    Ok(ui::page(
        &actor,
        &a.name,
        html! {
            p { a href="/git-accounts" { "Git accounts" } }
            @if a.has(&["redirect_uri"]) { p { "Redirect URI: " code { (a.text("redirect_uri")) } } }
            @if a.has(&["githubAppName"]) { p { a href=(a.text("githubAppName")) rel="noreferrer" { "The app at GitHub" } } }
            form method="post" action=(format!("/git-accounts/{id}")) {
                (fields(a.kind, Some(&a)))
                button { "Save" }
            }
        },
    ))
}

pub async fn save(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(i): Form<AccountInput>,
) -> AppResult<Redirect> {
    let a = editable(&app, &actor, &id).await?;
    let name = clean_name(&i.name)?;
    let row = columns(a.kind, &i, Some(&a))?;
    swarm::update(&app, a.kind.id, &a.id, &row).await?;
    sqlx::query(r#"update git_provider set name = $1 where "gitProviderId" = $2"#)
        .bind(name)
        .bind(&a.provider)
        .execute(&app.pool)
        .await?;
    Ok(Redirect::to("/git-accounts"))
}

#[derive(Deserialize)]
pub struct ShareInput {
    on: String,
}

pub async fn share(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(i): Form<ShareInput>,
) -> AppResult<Redirect> {
    let a = editable(&app, &actor, &id).await?;
    if a.user != actor.id {
        return Err(AppError::Forbidden(
            "Only the person who added this account can share it.",
        ));
    }
    sqlx::query(
        r#"update git_provider set "sharedWithOrganization" = $1 where "gitProviderId" = $2"#,
    )
    .bind(!i.on.is_empty())
    .bind(&a.provider)
    .execute(&app.pool)
    .await?;
    Ok(Redirect::to("/git-accounts"))
}

pub async fn delete(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
) -> AppResult<Redirect> {
    let a = editable(&app, &actor, &id).await?;
    sqlx::query(r#"delete from git_provider where "gitProviderId" = $1"#)
        .bind(&a.provider)
        .execute(&app.pool)
        .await?;
    Ok(Redirect::to("/git-accounts"))
}

pub async fn repositories(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
) -> AppResult<Html> {
    let a = find(&app, &actor, &id).await?;
    let list = Client::new(&app, &a).await?.repositories().await?;
    Ok(ui::page(
        &actor,
        &a.name,
        html! {
            p { a href="/git-accounts" { "Git accounts" } }
            p { "OpenDeploy can read " (list.len()) " " @if list.len() == 1 { "repository" } @else { "repositories" } " through this account." }
            ul { @for r in &list { li { (r) } } }
        },
    ))
}

/// Sends the browser to the service, which asks the person for permission.
pub async fn connect(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
) -> AppResult<Redirect> {
    let a = editable(&app, &actor, &id).await?;
    let state = format!("{}.{}", a.id, mark(&actor, &a.id));
    let to = match a.kind.id {
        "github" => format!(
            "{}/installations/new?state={state}",
            a.text("githubAppName")
        ),
        "gitlab" | "gitea" => {
            let (path, client, scope) = if a.kind.id == "gitlab" {
                (
                    "/oauth/authorize",
                    "application_id",
                    "api read_user read_repository",
                )
            } else {
                (
                    "/login/oauth/authorize",
                    "client_id",
                    "read:user read:repository",
                )
            };
            let query = serde_urlencoded::to_string([
                ("client_id", a.text(client)),
                ("redirect_uri", a.text("redirect_uri")),
                ("response_type", "code"),
                ("scope", scope),
                ("state", &state),
            ])
            .expect("text pairs can be encoded");
            format!("{}{path}?{query}", a.url())
        }
        _ => return bad("A Bitbucket account needs only its token."),
    };
    Ok(Redirect::to(&to))
}

#[derive(Deserialize)]
pub struct Returned {
    #[serde(default)]
    code: String,
    #[serde(default)]
    state: String,
    #[serde(default)]
    installation_id: String,
    #[serde(default, rename = "githubUrl")]
    github_url: String,
    #[serde(default)]
    error: String,
    #[serde(default)]
    error_description: String,
}

const STALE: &str =
    "This link does not belong to your session. Start again under Git accounts, in this browser.";

async fn returned(app: &App, actor: &Actor, q: &Returned, kind: &str) -> AppResult<Account> {
    if !q.error.is_empty() {
        let reason: String = [&q.error_description, &q.error]
            .into_iter()
            .find(|t| !t.is_empty())
            .map(|t| t.chars().take(300).collect())
            .unwrap_or_default();
        return bad(format!("The account was not connected: {reason}."));
    }
    let (id, proof) = q.state.rsplit_once('.').unwrap_or_default();
    if proof.is_empty() || proof != mark(actor, id) {
        return bad(STALE);
    }
    let account = editable(app, actor, id).await?;
    if account.kind.id != kind {
        return bad(STALE);
    }
    Ok(account)
}

pub async fn oauth_callback(
    State(app): State<App>,
    actor: Actor,
    Path(kind): Path<String>,
    Query(q): Query<Returned>,
) -> AppResult<Redirect> {
    if !matches!(kind.as_str(), "gitlab" | "gitea") {
        return Err(AppError::NotFound);
    }
    let account = returned(&app, &actor, &q, &kind).await?;
    let mut tx = app.pool.begin().await?;
    let form = [
        ("grant_type", "authorization_code"),
        ("code", q.code.as_str()),
        ("redirect_uri", account.text("redirect_uri")),
    ];
    exchange(&account, &form, &mut tx).await?;
    tx.commit().await?;
    Ok(Redirect::to(&format!(
        "/git-accounts/{}/repositories",
        account.id
    )))
}

pub async fn github_setup(
    State(app): State<App>,
    actor: Actor,
    Query(q): Query<Returned>,
) -> AppResult<Redirect> {
    if let Some(proof) = q.state.strip_prefix("gh_init.") {
        let url = github_url(&q.github_url)?;
        if proof != mark(&actor, &url) {
            return bad(STALE);
        }
        let address = format!(
            "{}/app-manifests/{}/conversions",
            github_api(&url)?,
            encode(&q.code)
        );
        let data = send(github_request(Method::POST, &address), "GitHub").await?;
        let row = json!({
            "githubAppName": data["html_url"], "githubAppId": data["id"], "githubClientId": data["client_id"],
            "githubClientSecret": data["client_secret"], "githubWebhookSecret": data["webhook_secret"],
            "githubPrivateKey": data["pem"], "githubUrl": url,
        });
        let kind = kind("github").expect("GitHub is listed");
        let name = data["name"].as_str().unwrap_or("GitHub");
        let id = insert(&app, &actor, kind, name, row).await?;
        return Ok(Redirect::to(&format!("/git-accounts/{id}/connect")));
    }
    let account = returned(&app, &actor, &q, "github").await?;
    if q.installation_id.is_empty() || !q.installation_id.bytes().all(|b| b.is_ascii_digit()) {
        return bad("GitHub did not say which installation this is. Press Install again.");
    }
    // GitHub answers only for installations of this very app.
    let path = format!("/app/installations/{}", q.installation_id);
    as_app(&account, Method::GET, &path).await?;
    install(&app, &account, &q.installation_id).await
}

async fn install(app: &App, account: &Account, installation: &str) -> AppResult<Redirect> {
    sqlx::query(r#"update github set "githubInstallationId" = $1 where "githubId" = $2"#)
        .bind(installation)
        .bind(&account.id)
        .execute(&app.pool)
        .await?;
    Ok(Redirect::to(&format!(
        "/git-accounts/{}/repositories",
        account.id
    )))
}

/// For an app that was installed at GitHub without coming from here.
pub async fn find_installation(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
) -> AppResult<Redirect> {
    let account = editable(&app, &actor, &id).await?;
    if account.kind.id != "github" {
        return Err(AppError::NotFound);
    }
    let list = as_app(&account, Method::GET, "/app/installations").await?;
    match list[0]["id"].as_i64() {
        Some(installation) => install(&app, &account, &installation.to_string()).await,
        None => bad("GitHub says that this app is not installed yet. Press Install first."),
    }
}

/// What the page of a service shows about a repository from an account.
pub fn summary(s: &Service, base: &str) -> Html {
    let Some(kind) = kind(s.text("sourceType")) else {
        return html! {};
    };
    html! {
        @match service_path(s, kind) {
            Ok(path) if !s.text(kind.account).is_empty() => p {
                strong { (path) } " at " (kind.name) ", branch " (s.text(kind.branch))
                @if !matches!(s.text(kind.folder), "" | "/") { ", folder " (s.text(kind.folder)) }
                @if !s.text("composePath").is_empty() { ", file " (s.text("composePath")) }
            },
            _ => p { "No repository is chosen yet." },
        }
        p { a href=(format!("{base}/repository")) { "Choose a repository" } }
    }
}

#[derive(Deserialize)]
pub struct ChooseQuery {
    #[serde(default)]
    account: String,
    #[serde(default)]
    repository: String,
}

async fn choose_page(
    app: App,
    actor: Actor,
    table: &'static str,
    id: String,
    q: ChooseQuery,
) -> AppResult<Html> {
    let s = swarm::load(&app, &actor, table, &id).await?;
    let base = base(table, &id);
    let accounts: Vec<Account> = accounts(&app, &actor)
        .await?
        .into_iter()
        .filter(Account::ready)
        .collect();
    let account = accounts.iter().find(|a| a.id == q.account);
    let client = match account {
        Some(a) => Some(Client::new(&app, a).await?),
        None => None,
    };
    let mut repositories = Vec::new();
    let mut chosen = None;
    if let Some(client) = &client {
        if q.repository.is_empty() {
            repositories = client.repositories().await?;
        } else {
            let r = client.repository(&q.repository).await?;
            let branches = client.branches(&r.path).await?;
            chosen = Some((r, branches));
        }
    }
    let here = format!("{base}/repository");
    Ok(ui::page(
        &actor,
        &format!("{}: repository", s.name()),
        html! {
            p { a href=(base) { "Back" } }
            @if accounts.is_empty() {
                p { "No Git account is connected. " @if actor.may("git") { a href="/git-accounts" { "Connect one" } " first." } @else { "Ask an owner or admin of the organization to share one." } }
            } @else if let (Some(a), Some((r, branches))) = (account, &chosen) {
                @let kind = a.kind;
                @let current = s.text(kind.branch);
                @let wanted = if branches.iter().any(|b| b == current) { current } else { &r.default_branch };
                p { strong { (r.path) } " at " (a.name) " " a href=(format!("{here}?account={}", a.id)) { "Change" } }
                form method="post" action=(here) {
                    input type="hidden" name="account" value=(a.id);
                    input type="hidden" name="repository" value=(r.path);
                    label { "Branch" select name="branch" required { @for b in branches { option value=(b) selected[b == wanted] { (b) } } } }
                    @if table == "application" {
                        label { "Folder in the repository" input name="folder" value=(s.text(kind.folder)) placeholder="/" autocapitalize="off"; }
                    } @else {
                        label { "Compose file" input name="folder" value=(s.text("composePath")) required autocapitalize="off"; }
                    }
                    @if kind.id == "github" {
                        label { "Deploy by itself" select name="trigger" {
                            option value="push" { "When someone pushes to the branch" }
                            option value="tag" selected[s.text("triggerType") == "tag"] { "When a tag is created" }
                        } }
                    }
                    (check("submodules", s.flag("enableSubmodules"), "Include submodules"))
                    button { "Use this repository" }
                }
            } @else if let Some(a) = account {
                form method="get" action=(here) {
                    input type="hidden" name="account" value=(a.id);
                    label { "Repository" input name="repository" list="repositories" required autocomplete="off" autocapitalize="off" placeholder="owner/name"; }
                    datalist id="repositories" { @for r in &repositories { option value=(r) {} } }
                    p.muted { (repositories.len()) " found. Start typing to see them." }
                    button { "Continue" }
                }
                p { a href=(here) { "Use another account" } }
            } @else {
                form method="get" action=(here) {
                    label { "Account" select name="account" { @for a in &accounts { option value=(a.id) { (a.name) " (" (a.kind.name) ")" } } } }
                    button { "Continue" }
                }
            }
        },
    ))
}

/// A repository that a connected account can read.
pub struct Reached {
    pub account: String,
    pub path: String,
    pub default_branch: String,
}

pub async fn account_for(app: &App, actor: &Actor, url: &str) -> AppResult<Option<Reached>> {
    for account in accounts(app, actor).await? {
        let Some(path) = url.strip_prefix(&format!("{}/", account.base())) else {
            continue;
        };
        if !account.ready() {
            continue;
        }
        let found = async {
            Client::new(app, &account)
                .await?
                .repository(path.trim_end_matches(".git"))
                .await
        };
        // Another account may reach it, and a public repository needs none.
        if let Ok(r) = found.await {
            return Ok(Some(Reached {
                account: account.id,
                path: r.path,
                default_branch: r.default_branch,
            }));
        }
    }
    Ok(None)
}

fn base(table: &str, id: &str) -> String {
    match table {
        "application" => format!("/applications/{id}"),
        _ => format!("/compose/{id}"),
    }
}

#[derive(Deserialize)]
pub struct ChooseInput {
    pub account: String,
    pub repository: String,
    pub branch: String,
    #[serde(default)]
    pub folder: String,
    #[serde(default)]
    pub trigger: String,
    pub submodules: Option<String>,
}

pub async fn choose(
    app: &App,
    actor: &Actor,
    table: &'static str,
    id: &str,
    i: ChooseInput,
) -> AppResult<()> {
    swarm::load(app, actor, table, id).await?;
    let account = find(app, actor, &i.account).await?;
    let (branch, folder) = (i.branch.trim(), i.folder.trim());
    if !is_git_ref(branch) {
        return bad("Choose a branch.");
    }
    if !is_repo_path(folder) {
        return bad("Enter a path inside the repository.");
    }
    let kind = account.kind;
    let r = Client::new(app, &account)
        .await?
        .repository(&i.repository)
        .await?;
    if !is_git_url(&format!("{}/{}.git", account.base(), r.path)) {
        return bad("The address of this repository is not valid.");
    }
    let mut row = json!({
        "sourceType": kind.id, kind.account: account.id, kind.owner: r.owner, kind.repository: r.name,
        kind.branch: branch, "enableSubmodules": i.submodules.is_some(),
    });
    match kind.id {
        "gitlab" => {
            row["gitlabProjectId"] = r.id.into();
            row["gitlabPathNamespace"] = r.path.into();
        }
        "bitbucket" => {
            row["bitbucketRepositorySlug"] = r.path.rsplit('/').next().unwrap_or("").into();
        }
        "github" => {
            row["triggerType"] = match i.trigger.as_str() {
                "tag" => "tag",
                _ => "push",
            }
            .into();
        }
        _ => {}
    }
    if table == "application" {
        row[kind.folder] = if folder.is_empty() { "/" } else { folder }.into();
    } else if folder.is_empty() {
        return bad("Enter the path of the Compose file.");
    } else {
        row["composePath"] = folder.into();
    }
    swarm::update(app, table, id, &row).await
}

pub async fn application_page(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Query(q): Query<ChooseQuery>,
) -> AppResult<Html> {
    choose_page(app, actor, "application", id, q).await
}

pub async fn compose_page(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Query(q): Query<ChooseQuery>,
) -> AppResult<Html> {
    choose_page(app, actor, "compose", id, q).await
}

pub async fn choose_application(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(i): Form<ChooseInput>,
) -> AppResult<Redirect> {
    choose(&app, &actor, "application", &id, i).await?;
    Ok(Redirect::to(&base("application", &id)))
}

pub async fn choose_compose(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(i): Form<ChooseInput>,
) -> AppResult<Redirect> {
    choose(&app, &actor, "compose", &id, i).await?;
    Ok(Redirect::to(&base("compose", &id)))
}

#[derive(Deserialize)]
pub struct SwitchInput {
    source: String,
}

fn own_sources(table: &str) -> &'static [(&'static str, &'static str)] {
    match table {
        "compose" => &[
            ("git", "Any Git address"),
            ("raw", "A Compose file written here"),
        ],
        _ => &[
            ("git", "Any Git address"),
            ("docker", "Docker image"),
            ("drop", "Uploaded zip file"),
        ],
    }
}

/// Lets a service use another kind of source. What was set for the old one stays saved.
pub fn switch_form(s: &Service, base: &str) -> Html {
    let own = own_sources(if base.starts_with("/compose") {
        "compose"
    } else {
        "application"
    });
    let current = s.text("sourceType");
    html! {
        details {
            summary { "Use another source" }
            @if kind(current).is_none() { p { a href=(format!("{base}/repository")) { "A repository of a connected Git account" } } }
            @for (value, text) in own {
                @if *value != current { (ui::action(&format!("{base}/source"), text, None, &[("source", *value)])) }
            }
        }
    }
}

pub async fn switch(
    app: App,
    actor: Actor,
    table: &'static str,
    id: String,
    source: &str,
) -> AppResult<Redirect> {
    swarm::load(&app, &actor, table, &id).await?;
    if !own_sources(table).iter().any(|(value, _)| *value == source) {
        return bad("Choose a source.");
    }
    swarm::update(&app, table, &id, &json!({"sourceType": source})).await?;
    Ok(Redirect::to(&base(table, &id)))
}

pub async fn switch_application(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(i): Form<SwitchInput>,
) -> AppResult<Redirect> {
    switch(app, actor, "application", id, &i.source).await
}

pub async fn switch_compose(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(i): Form<SwitchInput>,
) -> AppResult<Redirect> {
    switch(app, actor, "compose", id, &i.source).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn github_only_gets_addresses_that_it_can_reach() {
        let hook = |origin, domain: Option<&str>| hook_origin(origin, domain.map(Into::into));
        assert_eq!(hook("http://localhost:3000", None), None);
        assert_eq!(hook("http://127.0.0.1:3000", None), None);
        assert_eq!(hook("http://[::1]:3000", None), None);
        assert_eq!(
            hook("http://203.0.113.5:3000", None).as_deref(),
            Some("http://203.0.113.5:3000")
        );
        assert_eq!(
            hook("http://localhost:3000", Some("panel.example.com")).as_deref(),
            Some("https://panel.example.com")
        );
    }
    use crate::swarm::tests::service;

    #[test]
    fn github_addresses() {
        assert_eq!(github_url("").unwrap(), "https://github.com");
        assert_eq!(
            github_url("acme.ghe.com/x").unwrap(),
            "https://acme.ghe.com"
        );
        for wrong in [
            "http://github.com",
            "https://localhost",
            "https://a.b.",
            "https://u:p@a.b",
            "ftp://a.b",
        ] {
            assert!(github_url(wrong).is_err(), "{wrong}");
        }
        let api = |u: &str| github_api(u).unwrap();
        assert_eq!(api("https://github.com"), "https://api.github.com");
        assert_eq!(api("https://acme.ghe.com"), "https://api.acme.ghe.com");
        assert_eq!(
            api("https://git.acme.com:8443"),
            "https://git.acme.com:8443/api/v3"
        );
    }

    #[test]
    fn repository_paths_cannot_leave_their_place() {
        for good in ["a/b", "Group/sub-group/app.js", "a_b/.github"] {
            assert!(check_path(good).is_ok(), "{good}");
        }
        for wrong in [
            "a", "a/", "/a", "a/../b", "a/b?c", "a/b#c", "a/%2e", "a b/c", "-a/b", "",
        ] {
            assert!(check_path(wrong).is_err(), "{wrong}");
        }
        assert_eq!(encode("a/b c"), "a%2Fb%20c");
    }

    #[test]
    fn services_name_their_repository() {
        let path = |row: Value| {
            let s = service(row);
            service_path(&s, kind(s.text("sourceType")).unwrap()).ok()
        };
        assert_eq!(
            path(json!({"sourceType": "gitlab", "gitlabOwner": "sub", "gitlabRepository": "My App", "gitlabPathNamespace": "g/sub/my-app"})).unwrap(),
            "g/sub/my-app"
        );
        assert_eq!(
            path(json!({"sourceType": "bitbucket", "bitbucketOwner": "w", "bitbucketRepository": "My App", "bitbucketRepositorySlug": "my-app"})).unwrap(),
            "w/my-app"
        );
        assert_eq!(path(json!({"sourceType": "github", "owner": "a"})), None);
    }

    #[test]
    fn a_new_address_needs_the_secret_again() {
        let input = |url: &str, secret: &str| AccountInput {
            name: "x".into(),
            url: url.into(),
            internal: String::new(),
            client: "id".into(),
            secret: secret.into(),
            email: String::new(),
            groups: String::new(),
        };
        let kind = kind("gitlab").unwrap();
        let old = Account {
            id: "a".into(),
            provider: "p".into(),
            kind,
            name: "x".into(),
            user: "u".into(),
            shared: false,
            row: json!({"gitlabUrl": "https://gitlab.com", "application_id": "id", "access_token": "t"}),
        };
        let same = columns(kind, &input("https://gitlab.com/", ""), Some(&old)).unwrap();
        assert!(same.get("access_token").is_none() && same.get("secret").is_none());
        assert!(columns(kind, &input("https://evil.example", ""), Some(&old)).is_err());
        let moved = columns(kind, &input("https://git.acme.com", "s"), Some(&old)).unwrap();
        assert!(moved["access_token"].is_null() && moved.get("access_token").is_some());
    }
}
