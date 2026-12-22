use std::process::Stdio;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use anyhow::Context;
use russh::ChannelMsg;
use russh::client;
use russh::keys::{HashAlg, PrivateKeyWithHashAlg, PublicKeyOrCertificate, decode_secret_key};
use sqlx::PgPool;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

use crate::error::{AppError, AppResult};
use crate::jobs::Job;
use crate::util::quote;

pub const QUICK: Duration = Duration::from_secs(40);
pub const LONG: Duration = Duration::from_secs(6 * 60 * 60);

pub struct Remote {
    pub server_id: String,
    pub host: String,
    pub port: u16,
    pub user: String,
    pub private_key: String,
    pub pinned_key: Option<String>,
    pub pool: PgPool,
}

/// What a command reads from its standard input.
#[derive(Clone, Copy)]
pub enum Input<'a> {
    None,
    Data(&'a [u8]),
    /// Sends the data but leaves the stream open until the command ends by itself.
    Open(&'a [u8]),
}

pub enum Target {
    Local,
    Remote(Box<Remote>),
}

#[derive(Debug)]
pub struct Output {
    pub code: u32,
    pub stdout: String,
    pub stderr: String,
}

impl Output {
    pub fn ok(self) -> AppResult<String> {
        if self.code == 0 {
            return Ok(self.stdout);
        }
        let detail = if self.stderr.trim().is_empty() {
            self.stdout
        } else {
            self.stderr
        };
        Err(AppError::Remote(format!(
            "The command failed (exit code {}).\n{}",
            self.code,
            detail.trim()
        )))
    }
}

#[derive(Default)]
struct Collector<'a> {
    stdout: Vec<u8>,
    stderr: Vec<u8>,
    job: Option<&'a Job>,
}

impl Collector<'_> {
    fn push(&mut self, data: &[u8], is_err: bool) {
        if let Some(job) = self.job {
            job.write(&String::from_utf8_lossy(data));
        } else if is_err {
            self.stderr.extend_from_slice(data);
        } else {
            self.stdout.extend_from_slice(data);
        }
    }

    fn finish(self, code: u32) -> Output {
        Output {
            code,
            stdout: String::from_utf8_lossy(&self.stdout).into_owned(),
            stderr: String::from_utf8_lossy(&self.stderr).into_owned(),
        }
    }
}

struct HostKeyCheck {
    pinned: Option<String>,
    seen: Arc<Mutex<Option<String>>>,
}

impl client::Handler for HostKeyCheck {
    type Error = russh::Error;

    async fn check_server_key(
        &mut self,
        key: &PublicKeyOrCertificate,
    ) -> Result<bool, Self::Error> {
        let PublicKeyOrCertificate::PublicKey { key, .. } = key else {
            return Ok(false);
        };
        let fingerprint = key.fingerprint(HashAlg::Sha256).to_string();
        let trusted = self.pinned.as_ref().is_none_or(|p| *p == fingerprint);
        *self.seen.lock().unwrap() = Some(fingerprint);
        Ok(trusted)
    }
}

/// Wraps a script so it runs as root, through passwordless sudo when the login user is not root.
pub fn as_root(script: &str) -> String {
    let q = quote(script);
    format!(
        "if [ \"$(id -u)\" = 0 ]; then exec sh -c {q}; \
         elif command -v sudo >/dev/null 2>&1; then exec sudo -n sh -c {q}; \
         else echo 'This action needs root, and sudo is not installed.' >&2; exit 1; fi"
    )
}

/// The function makes sh read the whole script before running it, so commands inside cannot
/// consume the rest of it from stdin.
fn stdin_script(script: &str) -> String {
    format!("main() {{\n{script}\n}}\nmain </dev/null\n")
}

impl Target {
    pub fn is_local(&self) -> bool {
        matches!(self, Self::Local)
    }

    pub async fn user(&self, script: &str) -> AppResult<Output> {
        self.run(script, Input::None, None, QUICK).await
    }

    pub async fn root(&self, script: &str) -> AppResult<Output> {
        self.run(&as_root(script), Input::None, None, QUICK).await
    }

    pub async fn root_job(&self, script: &str, stdin: Option<&[u8]>, job: &Job) -> AppResult<()> {
        let stdin = stdin.map_or(Input::None, Input::Data);
        let out = self.run(&as_root(script), stdin, Some(job), LONG).await?;
        if out.code != 0 {
            return Err(AppError::Remote(format!("exit code {}", out.code)));
        }
        Ok(())
    }

    /// Runs a script as root without putting it on any command line, for scripts that hold secrets.
    pub async fn root_secret_job(&self, script: &str, job: &Job) -> AppResult<()> {
        self.root_job("exec sh -s", Some(stdin_script(script).as_bytes()), job)
            .await
    }

    /// Like `root_secret_job`, but short and with its output returned.
    pub async fn root_secret(&self, script: &str) -> AppResult<Output> {
        let body = stdin_script(script);
        let command = as_root("exec sh -s");
        self.run(&command, Input::Data(body.as_bytes()), None, QUICK)
            .await
    }

    pub async fn run(
        &self,
        command: &str,
        stdin: Input<'_>,
        job: Option<&Job>,
        limit: Duration,
    ) -> AppResult<Output> {
        let work = async {
            match self {
                Self::Local => local(command, stdin, job).await,
                Self::Remote(r) => r.run(command, stdin, job).await,
            }
        };
        tokio::time::timeout(limit, work).await.unwrap_or_else(|_| {
            Err(AppError::Remote(format!(
                "The server did not finish within {} seconds.",
                limit.as_secs()
            )))
        })
    }
}

/// Dokploy's own settings hold secrets, and builds or Compose files could read them.
fn is_shared(name: &str) -> bool {
    let name = name.to_ascii_uppercase();
    matches!(
        name.as_str(),
        "PATH" | "HOME" | "USER" | "LANG" | "TZ" | "TMPDIR" | "SSL_CERT_FILE"
    ) || name.starts_with("LC_")
        || name.ends_with("_PROXY")
        || name.starts_with("DOCKER_")
}

async fn local(command: &str, stdin: Input<'_>, job: Option<&Job>) -> AppResult<Output> {
    let mut child = tokio::process::Command::new("sh")
        .arg("-c")
        .arg(command)
        .env_clear()
        .envs(std::env::vars().filter(|(name, _)| is_shared(name)))
        .stdin(if matches!(stdin, Input::None) {
            Stdio::null()
        } else {
            Stdio::piped()
        })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .context("could not start sh")?;

    let input = child.stdin.take();
    let feed = async {
        let mut pipe = input?;
        let (data, open) = match stdin {
            Input::None => return None,
            Input::Data(data) => (data, false),
            Input::Open(data) => (data, true),
        };
        // The command may exit without reading its input.
        let _ = pipe.write_all(data).await;
        open.then_some(pipe)
    };
    let mut out = child.stdout.take().context("no stdout")?;
    let mut err = child.stderr.take().context("no stderr")?;
    let read = async {
        let mut collector = Collector {
            job,
            ..Default::default()
        };
        let (mut a, mut b) = ([0u8; 8192], [0u8; 8192]);
        let (mut out_open, mut err_open) = (true, true);
        while out_open || err_open {
            tokio::select! {
                n = out.read(&mut a), if out_open => match n {
                    Ok(n) if n > 0 => collector.push(&a[..n], false),
                    _ => out_open = false,
                },
                n = err.read(&mut b), if err_open => match n {
                    Ok(n) if n > 0 => collector.push(&b[..n], true),
                    _ => err_open = false,
                },
            }
        }
        collector
    };
    let (_open_pipe, collector) = tokio::join!(feed, read);
    let status = child.wait().await.context("could not wait for sh")?;
    Ok(collector.finish(status.code().unwrap_or(255) as u32))
}

impl Remote {
    async fn connect(&self) -> AppResult<client::Handle<HostKeyCheck>> {
        let key = decode_secret_key(&self.private_key, None).map_err(|e| {
            AppError::BadRequest(format!("The SSH private key could not be read: {e}"))
        })?;
        let seen = Arc::new(Mutex::new(None));
        let handler = HostKeyCheck {
            pinned: self.pinned_key.clone(),
            seen: seen.clone(),
        };
        let config = Arc::new(client::Config {
            keepalive_interval: Some(Duration::from_secs(15)),
            keepalive_max: 8,
            ..Default::default()
        });
        let connecting = client::connect(config, (self.host.as_str(), self.port), handler);
        let result = tokio::time::timeout(Duration::from_secs(15), connecting)
            .await
            .map_err(|_| {
                AppError::Remote(format!(
                    "{}:{} did not answer within 15 seconds.",
                    self.host, self.port
                ))
            })?;
        let fingerprint = seen.lock().unwrap().clone();
        let mut session = match result {
            Ok(session) => session,
            Err(_)
                if self.pinned_key.is_some()
                    && fingerprint.is_some()
                    && fingerprint != self.pinned_key =>
            {
                return Err(AppError::Remote(
                    "The server's SSH host key has changed since the first connection. \
                     If you reinstalled the server, open its Settings tab and reset the host key. \
                     Otherwise someone may be intercepting the connection."
                        .into(),
                ));
            }
            Err(e) => {
                return Err(AppError::Remote(format!(
                    "Could not connect to {}:{}: {e}",
                    self.host, self.port
                )));
            }
        };

        let hash = session
            .best_supported_rsa_hash()
            .await
            .map_err(ssh_error)?
            .flatten();
        let auth = session
            .authenticate_publickey(&self.user, PrivateKeyWithHashAlg::new(Arc::new(key), hash))
            .await
            .map_err(ssh_error)?;
        if !auth.success() {
            return Err(AppError::Remote(format!(
                "The server rejected the SSH key for user {}. Add the public key to \
                 ~/.ssh/authorized_keys on the server.",
                self.user
            )));
        }
        if let (None, Some(fingerprint)) = (&self.pinned_key, fingerprint) {
            sqlx::query(
                "insert into dokploy_rs.host_key (server_id, fingerprint) values ($1, $2)
                 on conflict (server_id) do nothing",
            )
            .bind(&self.server_id)
            .bind(fingerprint)
            .execute(&self.pool)
            .await?;
        }
        Ok(session)
    }

    async fn run(&self, command: &str, stdin: Input<'_>, job: Option<&Job>) -> AppResult<Output> {
        let session = self.connect().await?;
        let mut channel = session.channel_open_session().await.map_err(ssh_error)?;
        channel.exec(true, command).await.map_err(ssh_error)?;
        match stdin {
            Input::None => channel.eof().await.map_err(ssh_error)?,
            Input::Data(data) => {
                channel.data(data).await.map_err(ssh_error)?;
                channel.eof().await.map_err(ssh_error)?;
            }
            Input::Open(data) => channel.data(data).await.map_err(ssh_error)?,
        }

        let mut collector = Collector {
            job,
            ..Default::default()
        };
        let mut code = None;
        while let Some(message) = channel.wait().await {
            match message {
                ChannelMsg::Data { data } => collector.push(&data, false),
                ChannelMsg::ExtendedData { data, .. } => collector.push(&data, true),
                ChannelMsg::ExitStatus { exit_status } => code = Some(exit_status),
                _ => {}
            }
        }
        let _ = session
            .disconnect(russh::Disconnect::ByApplication, "", "en")
            .await;
        match code {
            Some(code) => Ok(collector.finish(code)),
            None => Err(AppError::Remote(
                "The SSH connection closed before the command finished.".into(),
            )),
        }
    }
}

fn ssh_error(e: russh::Error) -> AppError {
    AppError::Remote(format!("SSH error: {e}"))
}
