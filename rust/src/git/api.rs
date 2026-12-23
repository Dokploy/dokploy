//! Git accounts and their repositories in the public API.

use super::*;
use crate::api::{Input, Operation, done, get, post};

pub const OPERATIONS: &[Operation] = &[
    get(
        "gitProvider.getAll",
        "/git-accounts",
        "",
        "Git accounts you may use",
    ),
    post(
        "gitProvider.toggleShare",
        "/git-accounts/{id}",
        "gitProviderId! sharedWithOrganization!",
        "Let the whole organization use your account, or stop that",
    ),
    post(
        "gitProvider.remove",
        "/git-accounts/{id}",
        "gitProviderId!",
        "Forget a Git account",
    ),
    get(
        "github.githubProviders",
        "/git-accounts",
        "",
        "GitHub accounts that are ready to use",
    ),
    get(
        "github.one",
        "/git-accounts",
        "githubId!",
        "One GitHub account, without its secrets",
    ),
    post(
        "github.update",
        "/git-accounts/{id}",
        "githubId! name!",
        "Change a GitHub account. Secrets that are left out stay",
    ),
    get(
        "github.getGithubRepositories",
        "/git-accounts",
        "githubId!",
        "Repositories that the account can read",
    ),
    get(
        "github.getGithubBranches",
        "/git-accounts",
        "githubId! owner! repo!",
        "Branches of a repository",
    ),
    post(
        "github.testConnection",
        "/git-accounts/{id}",
        "githubId!",
        "Try the account and count its repositories",
    ),
    post(
        "application.saveGithubProvider",
        "/applications/{id}/repository",
        "applicationId! githubId! owner! repository! branch! buildPath enableSubmodules watchPaths triggerType",
        "Use a repository of a GitHub account",
    ),
    get(
        "gitlab.gitlabProviders",
        "/git-accounts",
        "",
        "GitLab accounts that are ready to use",
    ),
    get(
        "gitlab.one",
        "/git-accounts",
        "gitlabId!",
        "One GitLab account, without its secrets",
    ),
    post(
        "gitlab.create",
        "/git-accounts",
        "name! gitlabUrl applicationId! secret! groupName redirectUri! gitlabInternalUrl",
        "Add a GitLab account. Then open connectUrl of the answer in a browser where you are signed in",
    ),
    post(
        "gitlab.update",
        "/git-accounts/{id}",
        "gitlabId! name gitlabUrl applicationId secret groupName gitlabInternalUrl",
        "Change a GitLab account. Secrets that are left out stay",
    ),
    get(
        "gitlab.getGitlabRepositories",
        "/git-accounts",
        "gitlabId!",
        "Repositories that the account can read",
    ),
    get(
        "gitlab.getGitlabBranches",
        "/git-accounts",
        "gitlabId! owner! repo!",
        "Branches of a repository",
    ),
    post(
        "gitlab.testConnection",
        "/git-accounts/{id}",
        "gitlabId!",
        "Try the account and count its repositories",
    ),
    post(
        "application.saveGitlabProvider",
        "/applications/{id}/repository",
        "applicationId! gitlabId! gitlabOwner! gitlabRepository! gitlabBranch! gitlabBuildPath enableSubmodules watchPaths gitlabProjectId gitlabPathNamespace",
        "Use a repository of a GitLab account",
    ),
    get(
        "gitea.giteaProviders",
        "/git-accounts",
        "",
        "Gitea accounts that are ready to use",
    ),
    get(
        "gitea.one",
        "/git-accounts",
        "giteaId!",
        "One Gitea account, without its secrets",
    ),
    post(
        "gitea.create",
        "/git-accounts",
        "name! giteaUrl clientId! clientSecret! redirectUri! giteaInternalUrl",
        "Add a Gitea account. Then open connectUrl of the answer in a browser where you are signed in",
    ),
    post(
        "gitea.update",
        "/git-accounts/{id}",
        "giteaId! name giteaUrl clientId clientSecret giteaInternalUrl",
        "Change a Gitea account. Secrets that are left out stay",
    ),
    get(
        "gitea.getGiteaRepositories",
        "/git-accounts",
        "giteaId!",
        "Repositories that the account can read",
    ),
    get(
        "gitea.getGiteaBranches",
        "/git-accounts",
        "giteaId! owner! repositoryName!",
        "Branches of a repository",
    ),
    post(
        "gitea.testConnection",
        "/git-accounts/{id}",
        "giteaId!",
        "Try the account and count its repositories",
    ),
    post(
        "application.saveGiteaProvider",
        "/applications/{id}/repository",
        "applicationId! giteaId! giteaOwner! giteaRepository! giteaBranch! giteaBuildPath enableSubmodules watchPaths",
        "Use a repository of a Gitea account",
    ),
    get(
        "bitbucket.bitbucketProviders",
        "/git-accounts",
        "",
        "Bitbucket accounts that are ready to use",
    ),
    get(
        "bitbucket.one",
        "/git-accounts",
        "bitbucketId!",
        "One Bitbucket account, without its secrets",
    ),
    post(
        "bitbucket.create",
        "/git-accounts",
        "name! bitbucketUsername! bitbucketEmail apiToken! bitbucketWorkspaceName",
        "Add a Bitbucket account",
    ),
    post(
        "bitbucket.update",
        "/git-accounts/{id}",
        "bitbucketId! name bitbucketUsername bitbucketEmail apiToken bitbucketWorkspaceName",
        "Change a Bitbucket account. Secrets that are left out stay",
    ),
    get(
        "bitbucket.getBitbucketRepositories",
        "/git-accounts",
        "bitbucketId!",
        "Repositories that the account can read",
    ),
    get(
        "bitbucket.getBitbucketBranches",
        "/git-accounts",
        "bitbucketId! owner! repo!",
        "Branches of a repository",
    ),
    post(
        "bitbucket.testConnection",
        "/git-accounts/{id}",
        "bitbucketId!",
        "Try the account and count its repositories",
    ),
    post(
        "application.saveBitbucketProvider",
        "/applications/{id}/repository",
        "applicationId! bitbucketId! bitbucketOwner! bitbucketRepository! bitbucketBranch! bitbucketBuildPath enableSubmodules watchPaths bitbucketRepositorySlug",
        "Use a repository of a Bitbucket account",
    ),
    post(
        "application.disconnectGitProvider",
        "/applications/{id}/source",
        "applicationId!",
        "Forget the repository of an application",
    ),
    post(
        "compose.disconnectGitProvider",
        "/compose/{id}/source",
        "composeId!",
        "Forget the repository of a Compose service",
    ),
];

/// Columns that hold no secret.
const PUBLIC: [&str; 12] = [
    "application_id",
    "client_id",
    "redirect_uri",
    "group_name",
    "githubAppName",
    "githubAppId",
    "bitbucketUsername",
    "bitbucketEmail",
    "bitbucketWorkspaceName",
    "gitlabInternalUrl",
    "giteaInternalUrl",
    "githubInstallationId",
];

pub const KINDS_WITH_ACCOUNT: [(&str, &str); 4] = [
    ("github", "githubId"),
    ("gitlab", "gitlabId"),
    ("gitea", "giteaId"),
    ("bitbucket", "bitbucketId"),
];

pub fn is_chosen(s: &Service, kind: &Kind) -> bool {
    !s.text(kind.account).is_empty() && !s.text(kind.repository).is_empty()
}

fn shown(a: &Account) -> Value {
    let mut out = json!({
        "gitProviderId": a.provider, a.kind.account: a.id, "providerType": a.kind.id, "name": a.name,
        "userId": a.user, "sharedWithOrganization": a.shared, "ready": a.ready(), "url": a.url(),
    });
    for column in PUBLIC.into_iter().filter(|c| !a.row[*c].is_null()) {
        out[column] = a.row[column].clone();
    }
    out
}

/// The form of the page. What the caller leaves out keeps its stored value.
fn input(i: &Input, kind: &Kind, old: Option<&Account>) -> AccountInput {
    let (url, internal) = (format!("{}Url", kind.id), format!("{}InternalUrl", kind.id));
    let or = |field: &str, stored: &str| match (i.has(field), old) {
        (false, Some(old)) => old.text(stored).to_string(),
        _ => i.text(field),
    };
    let (client, secret, groups) = match kind.id {
        "gitlab" => (
            or("applicationId", "application_id"),
            "secret",
            or("groupName", "group_name"),
        ),
        "gitea" => (or("clientId", "client_id"), "clientSecret", String::new()),
        _ => (
            or("bitbucketUsername", "bitbucketUsername"),
            "apiToken",
            or("bitbucketWorkspaceName", "bitbucketWorkspaceName"),
        ),
    };
    let address = match (or(&url, &url), old) {
        (text, Some(old)) if text.is_empty() => old.url().to_string(),
        (text, None) if text.is_empty() && kind.id == "gitlab" => "https://gitlab.com".into(),
        (text, None) if text.is_empty() => "https://gitea.com".into(),
        (text, _) => text,
    };
    AccountInput {
        name: match (i.text("name"), old) {
            (name, Some(old)) if name.is_empty() => old.name.clone(),
            (name, _) => name,
        },
        url: address,
        internal: or(&internal, &internal),
        client,
        secret: i.text(secret),
        email: or("bitbucketEmail", "bitbucketEmail"),
        groups,
    }
}

/// What a service gets from the fields named after its kind of account, such as `gitlabBranch`.
pub fn choice(i: &Input, kind: &Kind, folder: String) -> ChooseInput {
    let own = i.text(match kind.id {
        "bitbucket" => "bitbucketRepositorySlug",
        _ => kind.repository,
    });
    let name = if own.is_empty() {
        i.text(kind.repository)
    } else {
        own
    };
    let repository = match i.text("gitlabPathNamespace") {
        path if kind.id == "gitlab" && !path.is_empty() => path,
        _ => format!("{}/{name}", i.text(kind.owner)),
    };
    ChooseInput {
        account: i.text(kind.account),
        repository,
        branch: i.text(kind.branch),
        folder,
        trigger: i.text("triggerType"),
        submodules: i.checked("enableSubmodules").map(str::to_string),
    }
}

async fn disconnect(app: &App, actor: &Actor, table: &'static str, id: &str) -> AppResult<Value> {
    swarm::load(app, actor, table, id).await?;
    let mut row = json!({
        "sourceType": "git", "customGitUrl": null, "customGitBranch": null, "customGitSSHKeyId": null,
    });
    for k in &KINDS {
        for column in [k.account, k.owner, k.repository, k.branch] {
            row[column] = Value::Null;
        }
    }
    swarm::update(app, table, id, &row).await?;
    Ok(done())
}

pub async fn run(
    app: App,
    actor: Actor,
    area: &str,
    action: &str,
    id: String,
    i: Input,
) -> AppResult<Value> {
    let state = State(app.clone());
    let Some(kind) = kind(area) else {
        let accounts = accounts(&app, &actor).await?;
        if action == "getAll" {
            return Ok(accounts.iter().map(shown).collect());
        }
        let found = accounts.into_iter().find(|a| a.provider == id);
        let path = Path(found.ok_or(AppError::NotFound)?.id);
        let _ = match action {
            "remove" => delete(state, actor, path).await?,
            _ => {
                let on = i.checked("sharedWithOrganization").unwrap_or("").into();
                share(state, actor, path, Form(ShareInput { on })).await?
            }
        };
        return Ok(done());
    };
    if action.ends_with("Providers") {
        let accounts = accounts(&app, &actor).await?;
        let ready = accounts
            .iter()
            .filter(|a| a.kind.id == kind.id && a.ready());
        return Ok(ready.map(shown).collect());
    }
    if action == "create" {
        let input = input(&i, kind, None);
        let name = clean_name(&input.name)?;
        let mut row = columns(kind, &input, None)?;
        if kind.id != "bitbucket" {
            row["redirect_uri"] = service_url(&i.text("redirectUri"))?.into();
        }
        let id = insert(&app, &actor, kind, name, row).await?;
        let mut out = shown(&find(&app, &actor, &id).await?);
        if kind.id != "bitbucket" {
            out["connectUrl"] = format!("/git-accounts/{id}/connect").into();
        }
        return Ok(out);
    }
    let account = find(&app, &actor, &id).await?;
    if account.kind.id != kind.id {
        return Err(AppError::NotFound);
    }
    if action == "one" {
        return Ok(shown(&account));
    }
    if action == "update" {
        let input = input(&i, kind, Some(&account));
        let _ = save(state, actor.clone(), Path(id.clone()), Form(input)).await?;
        return Ok(shown(&find(&app, &actor, &id).await?));
    }
    let client = Client::new(&app, &account).await?;
    if action.ends_with("Branches") {
        let name = match i.text("repo") {
            name if name.is_empty() => i.text("repositoryName"),
            name => name,
        };
        let path = format!("{}/{name}", i.text("owner"));
        let branches = client.branches(&path).await?;
        return Ok(branches.iter().map(|b| json!({"name": b})).collect());
    }
    let list = client.repositories().await?;
    if action == "testConnection" {
        return Ok(
            json!({"success": true, "message": format!("Found {} repositories", list.len())}),
        );
    }
    Ok(list
        .iter()
        .map(|path| {
            let (owner, name) = path.rsplit_once('/').unwrap_or(("", path));
            json!({"name": name, "full_name": path, "owner": {"login": owner, "username": owner}})
        })
        .collect())
}

/// `saveGithubProvider` and its siblings, and `disconnectGitProvider`.
pub async fn service(
    app: &App,
    actor: &Actor,
    table: &'static str,
    action: &str,
    id: &str,
    i: &Input,
) -> AppResult<Value> {
    if action == "disconnectGitProvider" {
        return disconnect(app, actor, table, id).await;
    }
    let name = action
        .strip_prefix("save")
        .and_then(|a| a.strip_suffix("Provider"));
    let kind = name.and_then(|n| kind(&n.to_lowercase()));
    let kind = kind.ok_or(AppError::NotFound)?;
    let paths = match i.has("watchPaths") {
        true => Some(crate::webhook::clean_patterns(i.list("watchPaths")?)?),
        false => None,
    };
    choose(app, actor, table, id, choice(i, kind, i.text(kind.folder))).await?;
    if let Some(paths) = paths {
        swarm::update(app, table, id, &json!({"watchPaths": paths})).await?;
    }
    Ok(done())
}
