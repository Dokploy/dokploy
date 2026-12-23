//! A password is used by one request only. The pinned public-key connection
//! must work independently before any server appears in the organization.
use std::net::{IpAddr, SocketAddr};
use std::time::Duration;

use anyhow::Context;
use axum::Form;
use axum::extract::{ConnectInfo, Path, State};
use axum::http::{HeaderMap, header};
use axum::response::{IntoResponse, Redirect, Response};
use base64::{Engine, engine::general_purpose::STANDARD_NO_PAD};
use maud::{Html, html};
use russh::keys::{Algorithm, PrivateKey, ssh_key::LineEnding};
use serde::Deserialize;
use sqlx::Row;
use tokio::time::timeout;

use crate::access::{self, Actor};
use crate::error::{AppError, AppResult, bad};
use crate::exec::{HostKeyCheck, Input, Remote, Target, as_root};
use crate::util::{app_name, is_username, now_iso, quote, random};
use crate::{App, crypto, jobs, orgs, servers, two_factor, ui};

type Session = russh::client::Handle<HostKeyCheck>;
const LIMIT: Duration = Duration::from_secs(25);

pub(crate) fn https(peer: SocketAddr, headers: &HeaderMap) -> bool {
    let trusted = peer.ip().is_loopback()
        || std::env::var("OPENDEPLOY_TRUSTED_PROXY")
            .ok()
            .and_then(|v| v.parse().ok())
            == Some(peer.ip());
    trusted
        && headers
            .get("x-forwarded-proto")
            .is_some_and(|v| v == "https")
}

pub(crate) fn transport(peer: SocketAddr, headers: &HeaderMap) -> AppResult<()> {
    if https(peer, headers)
        && headers
            .get(header::ORIGIN)
            .is_some_and(|v| v.as_bytes().starts_with(b"https://"))
        && crate::auth::same_origin(headers)
    {
        return Ok(());
    }
    Err(AppError::Forbidden(
        "Use HTTPS through the trusted reverse proxy.",
    ))
}

fn destination(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v) => {
            let [a, b, c, _] = v.octets();
            !v.is_private()
                && !v.is_loopback()
                && !v.is_link_local()
                && !v.is_documentation()
                && !v.is_multicast()
                && a != 0
                && a < 240
                && !(a == 100 && (64..128).contains(&b))
                && !(a == 198 && (18..=19).contains(&b))
                && !(a == 192 && (b == 0 && c == 0 || b == 88 && c == 99))
                && v.octets() != [168, 63, 129, 16]
        }
        IpAddr::V6(v) => {
            let [a, b, ..] = v.segments();
            (0x2000..=0x3fff).contains(&a)
                && a != 0x2002
                && !(a == 0x2001 && (b < 0x200 || b == 0xdb8))
                && !(0x3ff0..=0x3fff).contains(&a)
        }
    }
}

fn pin(value: &str) -> bool {
    value
        .strip_prefix("SHA256:")
        .and_then(|v| STANDARD_NO_PAD.decode(v).ok())
        .is_some_and(|bytes| bytes.len() == 32)
}

pub fn code_field() -> Html {
    html! {
        label { "New authenticator code"
            input name="code" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" required autocomplete="one-time-code";
        }
    }
}

pub fn form() -> Html {
    html! {
        h2 { "Quick Connect" }
        p { "Connect a Linux VPS you administer. Use HTTPS and enable two-factor authentication in Account." }
        form method="post" action="/servers/quick-connect" autocomplete="off" {
            label { "Server name" input name="name" required maxlength="100"; }
            label { "Public IP address" input name="host" required maxlength="45"; }
            label { "SSH port" input name="port" type="number" min="1" max="65535" value="22" required; }
            label { "SSH username" input name="username" value="root" maxlength="32" required; }
            label { "Connection mode"
                select name="mode" {
                    option value="existing" { "Existing VPS · connect without installing software" }
                    option value="inspect" { "Inspect once · no saved access or changes" }
                    option value="fresh" { "Fresh Ubuntu 24.04 · install Docker, Compose and Swarm" }
                }
            }
            label { "Server role"
                select name="kind" {
                    option value="deploy" { "Deploy applications and databases" }
                    option value="build" { "Build images only" }
                }
            }
            label { "SSH host fingerprint"
                input name="fingerprint" placeholder="SHA256:…" required maxlength="60" spellcheck="false";
            }
            p.muted { "Copy the host fingerprint from your provider or a trusted console. It is checked before authentication." }
            label { "VPS password · used once"
                input name="password" type="password" required autocomplete="off" maxlength="1024";
            }
            (code_field())
            p.muted { "Management adds a dedicated public key and needs root or passwordless sudo. Only Fresh installs packages. Inspect runs read-only checks as your SSH user." }
            button { "Verify and connect" }
        }
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Connect {
    name: String,
    host: String,
    port: u16,
    username: String,
    fingerprint: String,
    mode: String,
    kind: String,
    password: String,
    code: String,
}

impl Connect {
    fn validate(&self) -> AppResult<IpAddr> {
        orgs::clean_name(&self.name)?;
        let Ok(ip) = self.host.trim().parse::<IpAddr>() else {
            return bad("Enter the public IP of your VPS.");
        };
        if !destination(ip) || self.port == 0 || !is_username(&self.username) {
            return bad("Use a public IP address, valid SSH port and Linux user.");
        }
        if !pin(self.fingerprint.trim()) {
            return bad("Use the SHA256 fingerprint supplied by the server owner.");
        }
        if !matches!(self.kind.as_str(), "deploy" | "build")
            || !matches!(self.mode.as_str(), "existing" | "fresh" | "inspect")
            || self.password.is_empty()
            || self.password.len() > 4096
        {
            return bad("Check the connection mode, role and password.");
        }
        Ok(ip)
    }
}

fn timed_out(_: tokio::time::error::Elapsed) -> AppError {
    AppError::Remote("SSH timed out. Check the server address and firewall.".into())
}

async fn run(session: &Session, script: &str) -> AppResult<String> {
    let command = format!("sh -c {}", quote(script));
    let result = timeout(LIMIT, Remote::execute(session, &command, Input::None, None))
        .await
        .map_err(timed_out)??;
    if result.code != 0 {
        return bad(
            "The remote check failed. Verify the selected mode, SSH permissions and operating system.",
        );
    }
    Ok(result.stdout)
}

const KEY_FILE: &str = r#"set -eu
umask 077
cd "$HOME"
test ! -L .ssh
mkdir -p .ssh
cd .ssh
test ! -L authorized_keys
test ! -e authorized_keys || test -f authorized_keys
command -v flock >/dev/null
exec 9>>.opendeploy.lock
flock -w 8 9
"#;

fn add_key(line: &str) -> String {
    format!("{KEY_FILE}key={}\n", quote(line))
        + r#"
if ! grep -Fqx -- "$key" authorized_keys 2>/dev/null; then
    if test -s authorized_keys && test -n "$(tail -c 1 authorized_keys)"; then
        printf '\n' >> authorized_keys
    fi
    printf '%s\n' "$key" >> authorized_keys
fi
"#
}

fn remove_key(line: &str) -> String {
    format!("{KEY_FILE}key={}\n", quote(line))
        + r#"
test -f authorized_keys || exit 0
tmp=$(mktemp .opendeploy.XXXXXXXX)
trap 'rm -f "$tmp"' EXIT
awk -v key="$key" '$0 != key' authorized_keys > "$tmp"
material=$(printf '%s\n' "$key" | awk '{print $(NF-1)}')
if grep -Fq -- "$material" "$tmp"; then
    echo 'Another entry uses the same public key. Reconcile it before disconnecting.' >&2
    exit 1
fi
if cmp -s authorized_keys "$tmp"; then exit 0; fi
chmod --reference=authorized_keys "$tmp"
mv -f "$tmp" authorized_keys
"#
}

const EMPTY: &str = r#"set -eu
. /etc/os-release
test "$ID" = ubuntu && test "$VERSION_ID" = 24.04 || exit 1
test -d /run/systemd/system
command -v ss >/dev/null
command -v ip >/dev/null
for tool in docker podman containerd nerdctl k3s kubelet; do
    if command -v "$tool" >/dev/null; then exit 1; fi
done
for dir in /etc/dokploy /var/lib/docker /etc/docker /var/lib/containerd /var/lib/kubelet; do
    test ! -e "$dir"
done
ports=$(ss -Hlnt 'sport = :80 or sport = :443 or sport = :2377')
test -z "$ports"
"#;

const INSTALL: &str = r#"
echo 'Installing Ubuntu Docker and Compose packages'
export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y --no-install-recommends docker.io docker-compose-v2
systemctl enable --now docker
docker compose version
docker info >/dev/null
echo 'Preparing Swarm and the deployment network'
addr=$(ip -4 route get 1.1.1.1 | awk '{for (i=1;i<NF;i++) if ($i=="src") {print $(i+1); exit}}')
test -n "$addr"
docker swarm init --advertise-addr "$addr" >/dev/null
docker network create --driver overlay --attachable dokploy-network >/dev/null
docker network inspect dokploy-network >/dev/null
echo 'Server ready'
"#;

async fn register(
    app: &App,
    actor: &Actor,
    input: &Connect,
    remote: &Remote,
    line: &str,
    key_id: &str,
) -> AppResult<()> {
    if !access::still_allowed(app, actor, false).await? {
        return Err(AppError::LoginRequired);
    }
    let mut tx = app.pool.begin().await?;
    // The early duplicate check is only a convenience. Serialize concurrent saves as well.
    sqlx::query("select pg_advisory_xact_lock(hashtextextended($1, 724003))")
        .bind(format!("{}:{}:{}", actor.org_id, remote.host, remote.port))
        .execute(&mut *tx)
        .await?;
    let exists: bool = sqlx::query_scalar(
        r#"select exists(select 1 from server where "organizationId"=$1 and "ipAddress"=$2 and port=$3)"#,
    )
    .bind(&actor.org_id)
    .bind(&remote.host)
    .bind(i32::from(remote.port))
    .fetch_one(&mut *tx)
    .await?;
    if exists {
        return bad("This VPS is already connected.");
    }
    sqlx::query(
        r#"insert into "ssh-key" ("sshKeyId","privateKey","publicKey",name,"createdAt","organizationId")
           values ($1,$2,$3,$4,$5,$6)"#,
    )
    .bind(key_id)
    .bind(crypto::encrypt_ssh(&remote.private_key)?)
    .bind(line)
    .bind(input.name.trim())
    .bind(now_iso())
    .bind(&actor.org_id)
    .execute(&mut *tx)
    .await?;
    sqlx::query(
        r#"insert into server ("serverId",name,"ipAddress",port,username,"appName","createdAt","organizationId","sshKeyId","serverType")
           values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::"serverType")"#,
    )
    .bind(&remote.server_id)
    .bind(input.name.trim())
    .bind(&remote.host)
    .bind(i32::from(remote.port))
    .bind(&remote.user)
    .bind(app_name("server"))
    .bind(now_iso())
    .bind(&actor.org_id)
    .bind(key_id)
    .bind(&input.kind)
    .execute(&mut *tx)
    .await?;
    sqlx::query("insert into opendeploy.host_key (server_id, fingerprint) values ($1,$2)")
        .bind(&remote.server_id)
        .bind(&remote.pinned_key)
        .execute(&mut *tx)
        .await?;
    sqlx::query("insert into opendeploy.managed_access (server_id,key_id,mode) values ($1,$2,$3)")
        .bind(&remote.server_id)
        .bind(key_id)
        .bind(&input.mode)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(())
}

fn generate(remote: &mut Remote, key_id: &str) -> AppResult<String> {
    let key = PrivateKey::random(&mut rand::rng(), Algorithm::Ed25519)
        .context("generating server key")?;
    remote.private_key = key
        .to_openssh(LineEnding::LF)
        .context("encoding server key")?
        .to_string();
    let public = key
        .public_key()
        .to_openssh()
        .context("encoding public key")?;
    let line = format!(
        "no-agent-forwarding,no-port-forwarding,no-X11-forwarding {public} opendeploy-{key_id}"
    );
    Ok(line)
}

async fn provision(
    app: &App,
    actor: &Actor,
    input: Connect,
    mut remote: Remote,
    session: Session,
) -> AppResult<String> {
    run(&session, &as_root("test \"$(id -u)\" = 0"))
        .await
        .map_err(|_| {
            AppError::BadRequest(
                "Management needs root or passwordless sudo. No key was added.".into(),
            )
        })?;
    if input.mode == "fresh" {
        run(&session, &as_root(EMPTY)).await.map_err(|_| AppError::BadRequest(
            "Fresh setup needs an empty Ubuntu 24.04 host with systemd and free ports. Use Existing to connect without installing.".into()
        ))?;
    }
    let key_id = random(21);
    let line = generate(&mut remote, &key_id)?;
    let id = remote.server_id.clone();
    let target = Target::Remote(Box::new(remote));
    let result = async {
        run(&session, &add_key(&line)).await?;
        target.root("test \"$(id -u)\" = 0").await?.ok()?;
        let Target::Remote(remote) = &target else {
            unreachable!()
        };
        register(app, actor, &input, remote, &line, &key_id).await
    }
    .await;
    if let Err(error) = result {
        if run(&session, &remove_key(&line)).await.is_err() {
            tracing::warn!(%id, %key_id, "SSH key cleanup could not be confirmed");
            return bad(format!(
                "Connection failed. Verify removal of opendeploy-{key_id} in authorized_keys."
            ));
        }
        return Err(error);
    }
    drop(session);
    tracing::info!(server = %id, user = %actor.id, mode = %input.mode, "VPS connected");
    if input.mode == "fresh" {
        let script = format!("{EMPTY}{INSTALL}");
        return jobs::root_script(
            app,
            actor,
            target,
            format!("Prepare {}", input.name),
            script,
            None,
        )
        .await;
    }
    Ok(format!("/servers/{id}"))
}

pub async fn connect(
    State(app): State<App>,
    actor: Actor,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Form(mut input): Form<Connect>,
) -> AppResult<Response> {
    transport(peer, &headers)?;
    if !actor.is_admin() || !actor.local {
        return Err(AppError::Forbidden(
            "Only administrators trusted with this host can connect by password.",
        ));
    }
    let ip = input.validate()?;
    if !crypto::ssh_ready() {
        return bad("Set a strong BETTER_AUTH_SECRET and encryption key before connecting.");
    }
    two_factor::require_fresh(&app, &actor, &input.code).await?;
    app.logins.ssh_attempt(ip, &actor.id)?;
    let host = ip.to_string();
    let id = random(21);
    let remote = Remote {
        server_id: id,
        user: input.username.clone(),
        port: input.port,
        host,
        private_key: String::new(),
        pinned_key: Some(input.fingerprint.trim().to_owned()),
        pool: app.pool.clone(),
    };
    if input.mode != "inspect" {
        let exists: bool = sqlx::query_scalar(
            r#"select exists(select 1 from server where "organizationId"=$1 and "ipAddress"=$2 and port=$3)"#
        ).bind(&actor.org_id).bind(&remote.host).bind(i32::from(input.port)).fetch_one(&app.pool).await?;
        if exists {
            return bad("This VPS is already in Remote Servers.");
        }
    }
    let password = std::mem::take(&mut input.password);
    let session = timeout(LIMIT, remote.bootstrap(password))
        .await
        .map_err(timed_out)??;
    if input.mode == "inspect" {
        let facts = run(&session, servers::FACTS).await?;
        return Ok(ui::page(
            &actor,
            "Server inspection",
            html! {
                p { (input.name) " · " (remote.host) }
                pre { (facts) }
                p.muted { "Snapshot only. No key was added and no connection was saved." }
                a href="/servers" { "Back to servers" }
            },
        )
        .into_response());
    }
    // Once remote state can change, finish verification or cleanup even if the tab closes.
    let url = tokio::spawn(async move { provision(&app, &actor, input, remote, session).await })
        .await
        .context("VPS setup task stopped")??;
    Ok(Redirect::to(&url).into_response())
}

pub async fn managed(app: &App, actor: &Actor, id: &str) -> AppResult<bool> {
    Ok(sqlx::query_scalar(
        r#"select exists(select 1 from opendeploy.managed_access a
           join server s on s."serverId"=a.server_id
           where a.server_id=$1 and s."organizationId"=$2)"#,
    )
    .bind(id)
    .bind(&actor.org_id)
    .fetch_one(&app.pool)
    .await?)
}

pub async fn manual_only(app: &App, actor: &Actor, id: &str) -> AppResult<()> {
    if managed(app, actor, id).await? {
        return bad("Quick Connect protects this server. Use its Settings to revoke access.");
    }
    Ok(())
}

#[derive(Deserialize)]
pub struct Confirm {
    pub code: String,
}

pub async fn rotate(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Form(confirm): Form<Confirm>,
) -> AppResult<Redirect> {
    transport(peer, &headers)?;
    if !actor.local || !actor.is_admin() || !managed(&app, &actor, &id).await? {
        return Err(AppError::NotFound);
    }
    two_factor::require_fresh(&app, &actor, &confirm.code).await?;
    let url = format!("/servers/{id}/settings");
    tokio::spawn(async move { rotate_key(&app, &actor, &id).await })
        .await
        .context("key rotation stopped")??;
    Ok(Redirect::to(&url))
}

async fn rotate_key(app: &App, actor: &Actor, id: &str) -> AppResult<()> {
    let mut tx = app.pool.begin().await?;
    let row = sqlx::query(
        r#"select a.key_id, k."publicKey", a.retired from opendeploy.managed_access a
           join server s on s."serverId"=a.server_id and s."sshKeyId"=a.key_id
           join "ssh-key" k on k."sshKeyId"=a.key_id and k."organizationId"=s."organizationId"
           where a.server_id=$1 and s."organizationId"=$2 for update nowait"#,
    )
    .bind(id)
    .bind(&actor.org_id)
    .fetch_one(&mut *tx)
    .await?;
    let (_, mut target) = servers::open(app, actor, id).await?;
    let key_id: String = row.get(0);
    let previous: String = row.get(1);
    let pending: Option<String> = row.get(2);
    let old = if let Some(retired) = pending {
        tx.rollback().await?;
        retired
    } else {
        let Target::Remote(remote) = &mut target else {
            return Err(AppError::NotFound);
        };
        let session = timeout(LIMIT, remote.connect())
            .await
            .map_err(timed_out)??;
        let next = generate(remote, &key_id)?;
        sqlx::query(r#"update "ssh-key" set "privateKey"=$1, "publicKey"=$2 where "sshKeyId"=$3"#)
            .bind(crypto::encrypt_ssh(&remote.private_key)?)
            .bind(&next)
            .bind(&key_id)
            .execute(&mut *tx)
            .await?;
        sqlx::query("update opendeploy.managed_access set retired=$1 where server_id=$2")
            .bind(&previous)
            .bind(id)
            .execute(&mut *tx)
            .await?;
        run(&session, &add_key(&next)).await?;
        if let Err(e) = target.root("true").await.and_then(|o| o.ok()) {
            run(&session, &remove_key(&next)).await?;
            return Err(e);
        }
        // Commit the working replacement before removing the old key. A retry
        // after a network failure needs the original public line, never its secret.
        tx.commit().await?;
        previous
    };
    if !old.ends_with(&format!(" opendeploy-{key_id}")) {
        return bad("Verify the original SSH key in the provider console.");
    }
    let cleanup = format!("sh -c {}", quote(&remove_key(&old)));
    target.user(&cleanup).await?.ok()?;
    sqlx::query(
        "update opendeploy.managed_access set retired=null where server_id=$1 and retired=$2",
    )
    .bind(id)
    .bind(&old)
    .execute(&app.pool)
    .await?;
    tracing::info!(server = %id, user = %actor.id, "Dedicated key rotated");
    Ok(())
}

pub async fn disconnect(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Form(confirm): Form<Confirm>,
) -> AppResult<Redirect> {
    transport(peer, &headers)?;
    if !actor.is_admin() || !actor.local {
        return Err(AppError::Forbidden(
            "Only host administrators may disconnect.",
        ));
    }
    let (_, target) = servers::open(&app, &actor, &id).await?;
    servers::removable(&app, &actor, &id).await?;
    two_factor::require_fresh(&app, &actor, &confirm.code).await?;
    let mut tx = app.pool.begin().await?;
    let row = sqlx::query(
        r#"select a.key_id, k."publicKey", a.retired from opendeploy.managed_access a
           join server s on s."serverId"=a.server_id and s."sshKeyId"=a.key_id
           join "ssh-key" k on k."sshKeyId"=a.key_id and k."organizationId"=s."organizationId"
           where a.server_id=$1 and s."organizationId"=$2 for update"#,
    )
    .bind(&id)
    .bind(&actor.org_id)
    .fetch_one(&mut *tx)
    .await?;
    let key_id: String = row.get(0);
    let line: String = row.get(1);
    if row.get::<Option<String>, _>(2).is_some() {
        return bad("Complete pending key rotation in Settings before disconnecting.");
    }
    if !line.ends_with(&format!(" opendeploy-{key_id}")) {
        return bad("The dedicated key could not be identified. No changes made.");
    }
    sqlx::query(r#"delete from server where "serverId"=$1 and "organizationId"=$2"#)
        .bind(&id)
        .bind(&actor.org_id)
        .execute(&mut *tx)
        .await?;
    sqlx::query(r#"delete from "ssh-key" where "sshKeyId"=$1 and "organizationId"=$2"#)
        .bind(&key_id)
        .bind(&actor.org_id)
        .execute(&mut *tx)
        .await?;
    target
        .user(&format!("sh -c {}", quote(&remove_key(&line))))
        .await?
        .ok()?;
    tx.commit().await?;
    tracing::info!(server = %id, user = %actor.id, "Dedicated key revoked");
    Ok(Redirect::to("/servers"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    #[ignore = "requires the disposable OpenSSH and PostgreSQL fixtures"]
    async fn local_fixture() -> anyhow::Result<()> {
        use crate::{auth, migrate};
        let pool = sqlx::PgPool::connect(&std::env::var("VPS_FIXTURE_DB")?).await?;
        migrate::run(&pool).await?;
        migrate::run(&pool).await?;
        let app = App {
            pool: pool.clone(),
            jobs: Default::default(),
            logins: Default::default(),
            two_factor: Default::default(),
            busy: Default::default(),
            waiting: Default::default(),
            builds: Default::default(),
            passkeys: Default::default(),
        };
        let _router = crate::router(app.clone());
        let mut db = pool.acquire().await?;
        let user = auth::insert_user(&mut db, "Fixture", "test@example.org", "disabled".into())
            .await
            .unwrap();
        orgs::insert(&mut db, "fixture", "Fixture", &user, true)
            .await
            .unwrap();
        let secret = random(32);
        sqlx::query("insert into two_factor (id,secret,backup_codes,user_id,verified) values ('fixture',$1,$2,$3,true)")
            .bind(crypto::seal(&secret)).bind(crypto::seal("[]")).bind(&user).execute(&pool).await?;
        sqlx::query(r#"update "user" set two_factor_enabled=true where id=$1"#)
            .bind(&user)
            .execute(&pool)
            .await?;
        let mut h = HeaderMap::new();
        h.insert(header::HOST, "panel.example.org".parse()?);
        h.insert(header::ORIGIN, "https://panel.example.org".parse()?);
        h.insert("x-forwarded-proto", "https".parse()?);
        auth::start_session(&app, &h, &user, "/").await.unwrap();
        let token = sqlx::query_scalar("select token from session where user_id=$1")
            .bind(&user)
            .fetch_one(&pool)
            .await?;
        let actor = Actor {
            user: auth::User {
                id: user,
                token,
                org_id: "fixture".into(),
                role: "owner".into(),
                local: true,
                ..Default::default()
            },
            limits: None,
        };
        let input = Connect {
            name: "Fixture".into(),
            host: "127.0.0.1".into(),
            port: 20222,
            username: "root".into(),
            fingerprint: std::env::var("VPS_FIXTURE_PIN")?,
            mode: "existing".into(),
            kind: "deploy".into(),
            password: String::new(),
            code: String::new(),
        };
        let mut remote = Remote {
            server_id: "fixture".into(),
            user: input.username.clone(),
            port: input.port,
            host: input.host.clone(),
            private_key: String::new(),
            pool: pool.clone(),
            pinned_key: Some(format!("SHA256:{}", STANDARD_NO_PAD.encode([1; 32]))),
        };
        let password = std::env::var("VPS_FIXTURE_PASSWORD")?;
        assert!(remote.bootstrap(password.clone()).await.is_err());
        remote.pinned_key = Some(input.fingerprint.clone());
        let session = remote.bootstrap(password).await.unwrap();
        assert!(run(&session, &as_root(EMPTY)).await.is_err());
        assert!(
            run(&session, servers::FACTS)
                .await
                .unwrap()
                .contains("Hostname=")
        );
        assert_eq!(
            provision(&app, &actor, input, remote, session)
                .await
                .unwrap(),
            "/servers/fixture"
        );
        let stored: String = sqlx::query_scalar(r#"select "privateKey" from "ssh-key""#)
            .fetch_one(&pool)
            .await?;
        assert!(stored.starts_with("ssh:v1:"));
        let count: i64 = sqlx::query_scalar("select count(*) from opendeploy.shared_ssh_keys")
            .fetch_one(&pool)
            .await?;
        assert_eq!(count, 0);
        assert!(manual_only(&app, &actor, "fixture").await.is_err());
        let (_, target) = servers::open(&app, &actor, "fixture").await.unwrap();
        assert_eq!(
            target.user("id -u").await.unwrap().ok().unwrap().trim(),
            "0"
        );
        rotate_key(&app, &actor, "fixture").await.unwrap();
        assert!(target.user("true").await.is_err());
        let (_, target) = servers::open(&app, &actor, "fixture").await.unwrap();
        assert_eq!(
            target.user("id -u").await.unwrap().ok().unwrap().trim(),
            "0"
        );
        let code = two_factor::code_at(&secret, chrono::Utc::now().timestamp() / 30);
        let _ = disconnect(
            State(app.clone()),
            actor.clone(),
            Path("fixture".into()),
            ConnectInfo("127.0.0.1:8080".parse()?),
            h.clone(),
            Form(Confirm { code }),
        )
        .await
        .unwrap();
        assert!(servers::open(&app, &actor, "fixture").await.is_err());
        assert!(target.user("true").await.is_err());
        let panel = servers::list(
            State(app.clone()),
            actor.clone(),
            ConnectInfo("127.0.0.1:8080".parse()?),
            h.clone(),
        )
        .await
        .unwrap()
        .into_string();
        assert!(panel.contains("/servers/quick-connect"));
        let insecure = servers::list(
            State(app.clone()),
            actor.clone(),
            ConnectInfo("127.0.0.1:8080".parse()?),
            HeaderMap::new(),
        )
        .await
        .unwrap()
        .into_string();
        assert!(!insecure.contains("/servers/quick-connect"));
        let legacy = random(64);
        sqlx::query(
            r#"insert into "ssh-key" ("sshKeyId","privateKey","publicKey",name,"createdAt","organizationId")
               values ('legacy',$1,'test','Legacy',$2,'fixture')"#,
        )
        .bind(&legacy)
        .bind(now_iso())
        .execute(&pool)
        .await?;
        crate::keys::protect_existing(&pool).await?;
        crate::keys::protect_existing(&pool).await?;
        let protected: String =
            sqlx::query_scalar(r#"select "privateKey" from "ssh-key" where "sshKeyId"='legacy'"#)
                .fetch_one(&pool)
                .await?;
        assert!(protected.starts_with("ssh:v1:"));
        assert_eq!(
            crate::apps::git_key(&pool, &actor, "legacy").await.unwrap(),
            legacy
        );
        Ok(())
    }

    #[test]
    fn rejects_internal_and_special_addresses() {
        for host in [
            "::",
            "::1",
            "fe80::2",
            "fc00::1",
            "::ffff:127.0.0.1",
            "2001:db8::1",
            "0.0.0.0",
            "127.1.2.3",
            "10.0.0.1",
            "192.168.2.1",
            "172.18.0.2",
            "100.64.0.2",
            "169.254.169.254",
            "168.63.129.16",
            "224.0.0.1",
            "255.255.255.255",
        ] {
            assert!(!destination(host.parse().unwrap()), "{host}");
        }
        assert!(destination("1.1.1.1".parse().unwrap()));
        assert!(destination("2606:4700:4700::1111".parse().unwrap()));
    }

    #[test]
    fn requires_a_valid_pin_and_an_https_origin() {
        assert!(pin(&format!("SHA256:{}", STANDARD_NO_PAD.encode([1; 32]))));
        assert!(!pin("SHA256:"));
        let peer = "127.0.0.1:8080".parse().unwrap();
        let mut h = HeaderMap::new();
        h.insert(header::HOST, "panel.example.org".parse().unwrap());
        h.insert(header::ORIGIN, "https://panel.example.org".parse().unwrap());
        assert!(transport(peer, &h).is_err());
        h.insert("x-forwarded-proto", "https".parse().unwrap());
        assert!(transport(peer, &h).is_ok());
        h.insert(header::ORIGIN, "http://panel.example.org".parse().unwrap());
        assert!(transport(peer, &h).is_err());
    }

    #[test]
    fn only_the_dedicated_line_is_removed() {
        use std::{fs, process::Command};
        let home = std::env::temp_dir().join(random(21));
        fs::create_dir_all(home.join(".ssh")).unwrap();
        let file = home.join(".ssh/authorized_keys");
        let other = "ssh-ed25519 original owner";
        fs::write(&file, other).unwrap();
        let key = "ssh-ed25519 small opendeploy-test";
        let run = |s: String| {
            Command::new("sh")
                .arg("-c")
                .arg(s)
                .env("HOME", &home)
                .status()
                .unwrap()
                .success()
        };
        assert!(run(add_key(key)));
        assert!(run(add_key(key)));
        assert_eq!(
            fs::read_to_string(&file).unwrap(),
            format!("{other}\n{key}\n")
        );
        assert!(run(remove_key(key)));
        assert_eq!(fs::read_to_string(&file).unwrap(), format!("{other}\n"));
        fs::remove_dir_all(home).unwrap();
    }
}
