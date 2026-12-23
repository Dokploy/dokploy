use std::process::Stdio;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use anyhow::Context;
use axum::body::Bytes;
use russh::ChannelMsg;
use russh::client;
use russh::keys::{HashAlg, PrivateKeyWithHashAlg, PublicKeyOrCertificate, decode_secret_key};
use sqlx::PgPool;
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};
use tokio::sync::mpsc;

use crate::error::{AppError, AppResult};
use crate::jobs::{Job, stopped};
use crate::util::quote;

const JOB_MARK: &str = "OPENDEPLOY_JOB";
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

pub(crate) struct HostKeyCheck {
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

/// Whether there is a machine around this program that it can manage. In a container there is not.
pub fn has_machine() -> bool {
    std::env::var_os("OPENDEPLOY_IN_CONTAINER").is_none()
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
        // All processes of the job inherit this mark, by which `stop` finds them.
        let script = format!("exec env {JOB_MARK}={} sh -c {}", job.id, quote(script));
        let out = self.run(&as_root(&script), stdin, Some(job), LONG).await?;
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

    /// Runs a command until it ends, or until someone stops its job.
    pub async fn run(
        &self,
        command: &str,
        stdin: Input<'_>,
        job: Option<&Job>,
        limit: Duration,
    ) -> AppResult<Output> {
        // On the heap, because work with many steps would otherwise outgrow the stack.
        let mut work = Box::pin(self.finish(command, stdin, job, limit));
        let Some(job) = job else {
            return work.await;
        };
        tokio::select! {
            out = &mut work => return out,
            () = job.stopped() => {}
        }
        // Closing the connection would leave the processes running on another server.
        let script = format!(
            "find_all() {{ grep -lzx {JOB_MARK}={} /proc/[0-9]*/environ 2>/dev/null | cut -d/ -f3; }}
kill -TERM $(find_all) 2>/dev/null
i=0; while [ -n \"$(find_all)\" ] && [ $i -lt 10 ]; do i=$((i+1)); sleep 1; done
kill -KILL $(find_all) 2>/dev/null; true",
            job.id
        );
        let script = as_root(&script);
        let kill = Box::pin(self.finish(&script, Input::None, None, QUICK));
        // Goes on reading, so that the log shows what the processes said at the end.
        tokio::select! {
            _ = async { tokio::join!(kill, &mut work) } => {}
            () = tokio::time::sleep(QUICK) => {}
        }
        Err(stopped())
    }

    async fn finish(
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

/// OpenDeploy's own settings hold secrets, and builds or Compose files could read them.
fn is_shared(name: &str) -> bool {
    let name = name.to_ascii_uppercase();
    matches!(
        name.as_str(),
        "PATH" | "HOME" | "USER" | "LANG" | "TZ" | "TMPDIR" | "SSL_CERT_FILE"
    ) || name.starts_with("LC_")
        || name.ends_with("_PROXY")
        || name.starts_with("DOCKER_")
}

fn shared_env() -> impl Iterator<Item = (String, String)> {
    std::env::vars().filter(|(name, _)| is_shared(name))
}

async fn local(command: &str, stdin: Input<'_>, job: Option<&Job>) -> AppResult<Output> {
    let mut child = tokio::process::Command::new("sh")
        .arg("-c")
        .arg(command)
        .env_clear()
        .envs(shared_env())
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

pub enum Feed {
    Data(Bytes),
    Resize(u16, u16),
    End,
}

pub enum Event {
    Data(Bytes),
    /// What the command wrote to its error output. A terminal has only one output.
    Error(Bytes),
    Exit(u32),
}

/// A running command that is fed and read piece by piece. Dropping it ends the command.
pub struct Session {
    pub input: mpsc::Sender<Feed>,
    pub output: mpsc::Receiver<Event>,
}

type Feeds = mpsc::Receiver<Feed>;
type Events = mpsc::Sender<Event>;

const TERM: &str = "xterm-256color";

impl Target {
    /// Starts a command, in a terminal of the given columns and rows if there is one.
    pub async fn start(&self, command: &str, size: Option<(u16, u16)>) -> AppResult<Session> {
        let (input, feeds) = mpsc::channel(16);
        let (events, output) = mpsc::channel(16);
        match (self, size) {
            (Self::Local, Some(size)) => local_terminal(command, size, feeds, events)?,
            (Self::Local, None) => local_pipes(command, feeds, events)?,
            (Self::Remote(r), size) => r.start(command, size, feeds, events).await?,
        }
        Ok(Session { input, output })
    }
}

/// Passes output on until it ends. Returns false if nobody reads the session any more.
async fn pump(mut from: impl AsyncRead + Unpin, to: &Events, wrap: fn(Bytes) -> Event) -> bool {
    let mut buffer = vec![0; 32 * 1024];
    while let Ok(n @ 1..) = from.read(&mut buffer).await {
        let piece = Bytes::copy_from_slice(&buffer[..n]);
        if to.send(wrap(piece)).await.is_err() {
            return false;
        }
    }
    true
}

/// Writes input until the session is dropped. A command that stopped reading is not an error,
/// because it still has to report how it ended.
async fn feed<W: AsyncWrite + Unpin>(pipe: W, mut feeds: Feeds, resize: impl Fn(&W, u16, u16)) {
    let mut pipe = Some(pipe);
    while let Some(feed) = feeds.recv().await {
        let Some(open) = &mut pipe else { continue };
        let keep = match feed {
            Feed::Data(data) => open.write_all(&data).await.is_ok(),
            Feed::Resize(cols, rows) => {
                resize(open, cols, rows);
                true
            }
            Feed::End => false,
        };
        if !keep {
            pipe = None;
        }
    }
}

fn local_terminal(
    command: &str,
    (cols, rows): (u16, u16),
    feeds: Feeds,
    events: Events,
) -> AppResult<()> {
    let (pty, pts) = pty_process::open().context("could not open a terminal")?;
    pty.resize(pty_process::Size::new(rows, cols))
        .context("could not size the terminal")?;
    let shell = pty_process::Command::new("sh")
        .arg("-c")
        .arg(command)
        .env_clear()
        .envs(shared_env())
        .env("TERM", TERM)
        .kill_on_drop(true);
    // Programs started with nohup or in the background ignore these signals and pass that on,
    // which would make Ctrl+C do nothing in the terminal.
    // SAFETY: between fork and exec, the closure only calls signal(2), which is allowed there.
    let shell = unsafe {
        shell.pre_exec(|| {
            for signal in [
                libc::SIGINT,
                libc::SIGQUIT,
                libc::SIGHUP,
                libc::SIGTERM,
                libc::SIGTSTP,
            ] {
                libc::signal(signal, libc::SIG_DFL);
            }
            Ok(())
        })
    };
    let mut child = shell.spawn(pts).context("could not start sh")?;
    tokio::spawn(async move {
        let (out, input) = pty.into_split();
        let read = async {
            // Background programs can hold the terminal open after the shell has ended.
            let code = tokio::select! {
                open = pump(out, &events, Event::Data) => {
                    if !open { return }
                    child.wait().await
                }
                code = async { let code = child.wait().await; tokio::time::sleep(Duration::from_millis(200)).await; code } => code,
            };
            let code = code.ok().and_then(|s| s.code()).unwrap_or(255);
            let _ = events.send(Event::Exit(code as u32)).await;
        };
        tokio::select! {
            () = read => {}
            () = feed(input, feeds, |pty: &pty_process::OwnedWritePty, cols, rows| {
                let _ = pty.resize(pty_process::Size::new(rows, cols));
            }) => {}
        }
    });
    Ok(())
}

fn local_pipes(command: &str, feeds: Feeds, events: Events) -> AppResult<()> {
    let mut child = tokio::process::Command::new("sh")
        .arg("-c")
        .arg(command)
        .env_clear()
        .envs(shared_env())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .context("could not start sh")?;
    let input = child.stdin.take().context("no stdin")?;
    let out = child.stdout.take().context("no stdout")?;
    let err = child.stderr.take().context("no stderr")?;
    tokio::spawn(async move {
        let read = async {
            let (a, b) = tokio::join!(
                pump(out, &events, Event::Data),
                pump(err, &events, Event::Error)
            );
            if a && b {
                let code = child.wait().await.ok().and_then(|s| s.code());
                let _ = events.send(Event::Exit(code.unwrap_or(255) as u32)).await;
            }
        };
        tokio::select! {
            () = read => {}
            () = feed(input, feeds, |_, _, _| {}) => {}
        }
    });
    Ok(())
}

impl Remote {
    async fn start(
        &self,
        command: &str,
        size: Option<(u16, u16)>,
        mut feeds: Feeds,
        events: Events,
    ) -> AppResult<()> {
        let session = self.connect().await?;
        let channel = session.channel_open_session().await.map_err(ssh_error)?;
        if let Some((cols, rows)) = size {
            channel
                .request_pty(false, TERM, cols.into(), rows.into(), 0, 0, &[])
                .await
                .map_err(ssh_error)?;
        }
        channel.exec(false, command).await.map_err(ssh_error)?;
        tokio::spawn(async move {
            let (mut out, input) = channel.split();
            let read = async {
                let mut code = 255;
                while let Some(message) = out.wait().await {
                    let event = match message {
                        ChannelMsg::Data { data } => Event::Data(data),
                        ChannelMsg::ExtendedData { data, .. } => Event::Error(data),
                        ChannelMsg::ExitStatus { exit_status } => {
                            code = exit_status;
                            continue;
                        }
                        _ => continue,
                    };
                    if events.send(event).await.is_err() {
                        return;
                    }
                }
                let _ = events.send(Event::Exit(code)).await;
            };
            let write = async {
                while let Some(feed) = feeds.recv().await {
                    let _ = match feed {
                        Feed::Data(data) => input.data_bytes(data).await,
                        Feed::Resize(cols, rows) => {
                            input.window_change(cols.into(), rows.into(), 0, 0).await
                        }
                        Feed::End => input.eof().await,
                    };
                }
            };
            tokio::select! {
                () = read => {}
                () = write => {}
            }
            let _ = input.close().await;
            let _ = session
                .disconnect(russh::Disconnect::ByApplication, "", "en")
                .await;
        });
        Ok(())
    }

    async fn handshake(&self) -> AppResult<(client::Handle<HostKeyCheck>, Option<String>)> {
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
        let session = match result {
            Ok(session) => session,
            Err(_)
                if self.pinned_key.is_some()
                    && fingerprint.is_some()
                    && fingerprint != self.pinned_key =>
            {
                return Err(AppError::Remote(
                    "The SSH host fingerprint does not match. No credentials were sent. \
                     Verify the address and host key with the provider before reconnecting."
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

        Ok((session, fingerprint))
    }

    /// The fingerprint of whatever answers at this address. Nothing is sent to it but the greeting.
    pub(crate) async fn identity(&self) -> AppResult<String> {
        let (_, seen) = self.handshake().await?;
        seen.ok_or_else(|| AppError::Remote("The server did not show its identity.".into()))
    }

    pub(crate) async fn bootstrap(
        &self,
        password: String,
    ) -> AppResult<client::Handle<HostKeyCheck>> {
        let (mut session, seen) = self.handshake().await?;
        if self.pinned_key.is_none() || seen != self.pinned_key {
            return Err(AppError::Remote("Server identity was not verified.".into()));
        }
        let auth = session
            .authenticate_password(self.user.clone(), password)
            .await
            .map_err(|_| AppError::Remote("SSH password authentication failed.".into()))?;
        if !auth.success() {
            return Err(AppError::Remote(
                "SSH rejected the login. Check the user or use the SSH key option.".into(),
            ));
        }
        Ok(session)
    }

    pub(crate) async fn connect(&self) -> AppResult<client::Handle<HostKeyCheck>> {
        let key = decode_secret_key(&self.private_key, None).map_err(|e| {
            AppError::BadRequest(format!("The SSH private key could not be read: {e}"))
        })?;
        let (mut session, fingerprint) = self.handshake().await?;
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
                "insert into opendeploy.host_key (server_id, fingerprint) values ($1, $2)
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
        let result = Self::execute(&session, command, stdin, job).await;
        let _ = session
            .disconnect(russh::Disconnect::ByApplication, "", "en")
            .await;
        result
    }

    pub(crate) async fn execute(
        session: &client::Handle<HostKeyCheck>,
        command: &str,
        stdin: Input<'_>,
        job: Option<&Job>,
    ) -> AppResult<Output> {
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
