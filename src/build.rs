use sha2::{Digest, Sha256};

use crate::auto::{self, Recipe};
use crate::error::{AppResult, bad};
use crate::registries::signed_in;
use crate::swarm::{RegistryAuth, Service};
use crate::util::{is_docker_name, is_image_ref, quote, random};

const SPA_CONFIG: &str = "worker_processes 1;
events { worker_connections 1024; }
http {
  include mime.types;
  default_type application/octet-stream;
  access_log /dev/stdout;
  error_log /dev/stderr;
  server {
    listen 80;
    location / {
      root /usr/share/nginx/html;
      index index.html index.htm;
      try_files $uri $uri/ /index.html;
    }
  }
}
";

pub const NIXPACKS_VERSION: &str = "1.41.0";
const PACK_VERSION: &str = "0.39.1";
pub const RAILPACK_VERSION: &str = "0.15.4";
pub const HEROKU_VERSION: &str = "24";

/// Each build type with the text shown for it.
pub const TYPES: [(&str, &str); 7] = [
    ("auto", "Automatic (detects the framework)"),
    ("dockerfile", "Dockerfile"),
    ("nixpacks", "Nixpacks (detects the language)"),
    ("railpack", "Railpack (detects the language)"),
    ("heroku_buildpacks", "Heroku buildpacks"),
    ("paketo_buildpacks", "Paketo buildpacks"),
    ("static", "Static files"),
];

pub fn is_version(s: &str) -> bool {
    !s.is_empty()
        && s.split('.')
            .all(|p| !p.is_empty() && p.bytes().all(|b| b.is_ascii_digit()))
}

pub fn is_repo_path(s: &str) -> bool {
    !s.starts_with('-') && !s.split('/').any(|p| p == "..") && !s.chars().any(char::is_control)
}

pub fn is_git_ref(s: &str) -> bool {
    !s.is_empty()
        && !s.starts_with('-')
        && s.chars()
            .all(|c| c.is_ascii_alphanumeric() || "._-/+#@".contains(c))
}

pub fn is_http_url(url: &str) -> bool {
    url.starts_with("https://") || url.starts_with("http://")
}

/// Accepts https, http, ssh:// and user@host:path, and nothing git would treat as a command.
pub fn is_git_url(url: &str) -> bool {
    if url.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return false;
    }
    let rest = url.strip_prefix("ssh://");
    if is_http_url(url) || rest.is_some() {
        return !url.contains("://-");
    }
    if url.contains("://") {
        return false;
    }
    match url.split_once(':') {
        Some((host, path)) => {
            let (user, host) = host.split_once('@').unwrap_or(("git", host));
            is_docker_name(user)
                && is_docker_name(host)
                && !path.is_empty()
                && !path.starts_with([':', '-'])
        }
        None => false,
    }
}

pub fn check_source(url: &str, branch: &str) -> AppResult<()> {
    if !is_git_url(url) {
        return bad("Enter an https:// or SSH repository address.");
    }
    if is_http_url(url) && url.contains('@') {
        return bad(
            "Do not put a password or token in the address, because it would show up in logs. Use an SSH key instead.",
        );
    }
    if !is_git_ref(branch) {
        return bad("Enter a valid branch.");
    }
    Ok(())
}

fn is_shell_name(s: &str) -> bool {
    !s.starts_with(|c: char| c.is_ascii_digit())
        && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
}

fn join(parts: &[&str]) -> String {
    parts
        .iter()
        .map(|p| p.trim_matches('/'))
        .filter(|p| !p.is_empty() && *p != ".")
        .collect::<Vec<_>>()
        .join("/")
}

pub enum Access {
    Open,
    Key(String),
    /// An HTTP header, sent only to the server of the repository.
    Header(String),
}

pub struct Source {
    pub url: String,
    pub branch: String,
    /// Where an application lies in the repository.
    pub folder: String,
    pub submodules: bool,
    pub access: Access,
}

/// Shell lines that fetch a service's Git source into its `code` folder.
/// Lines that let `git` read a repository, and the options that it then needs.
fn access_script(source: &Source) -> AppResult<(String, &'static str)> {
    let url = source.url.as_str();
    let mut script = String::from(
            "command -v git >/dev/null || { echo 'Git is not installed. Install the package git on this server first.' >&2; exit 1; }
export GIT_TERMINAL_PROMPT=0 GIT_ALLOW_PROTOCOL=http:https:ssh
work=$(mktemp -d); trap 'rm -rf \"$work\"' EXIT
",
        );
    let mut config = "";
    match &source.access {
        Access::Key(key) => {
            script += &format!(
                    "mkdir -p /etc/dokploy/ssh
(umask 077; printf '%s\\n' {} > \"$work/key\")
export GIT_SSH_COMMAND=\"ssh -i $work/key -o IdentitiesOnly=yes -o BatchMode=yes -o UserKnownHostsFile=/etc/dokploy/ssh/known_hosts -o StrictHostKeyChecking=accept-new\"
",
                    quote(key.trim_end())
                );
        }
        Access::Header(header) => {
            let origin = reqwest::Url::parse(url)
                .map(|u| u.origin().ascii_serialization())
                .unwrap_or_default();
            // A file keeps the token out of the list of processes and out of the cloned repository.
            script += &format!(
                "(umask 077; printf %s {} > \"$work/config\")\n",
                quote(&format!("[http \"{origin}/\"]\n\textraHeader = {header}\n"))
            );
            config = "-c include.path=\"$work/config\" ";
        }
        Access::Open if !is_http_url(url) => {
            return bad("This repository address uses SSH. Choose an SSH key for it.");
        }
        Access::Open => {}
    }
    Ok((script, config))
}

/// Prints `ref: refs/heads/NAME HEAD` for the branch that the repository opens with.
pub fn default_branch_script(source: &Source) -> AppResult<String> {
    let (access, config) = access_script(source)?;
    Ok(format!(
        "{access}timeout 30 git {config}ls-remote --symref -- {} HEAD",
        quote(&source.url)
    ))
}

pub fn clone_script(app: &Service, source: &Source) -> AppResult<String> {
    let (url, branch) = (source.url.as_str(), source.branch.as_str());
    if !is_git_url(url) || !is_git_ref(branch) {
        return bad("Set a valid repository address and branch first.");
    }
    let (mut script, config) = access_script(source)?;
    let submodules = if source.submodules {
        "--recurse-submodules --shallow-submodules "
    } else {
        ""
    };
    let dir = quote(&format!("{}/code", app.dir()?));
    let (reference, address) = (quote(branch), quote(url));
    // `git clone` takes only names of branches and tags.
    let fetch = if branch.starts_with("refs/") {
        let submodules = if source.submodules {
            format!("git {config}-C {dir} submodule update --init --recursive --depth 1\n")
        } else {
            String::new()
        };
        format!(
            "git init -q {dir}
git -C {dir} remote add origin {address}
git {config}-C {dir} fetch -q --depth 1 origin {reference}
git -C {dir} checkout -q FETCH_HEAD
{submodules}"
        )
    } else {
        format!("git {config}clone --depth 1 --branch {reference} {submodules}-- {address} {dir}\n")
    };
    script += &format!(
        "rm -rf {dir}; mkdir -p \"$(dirname {dir})\"
echo 'Cloning the repository.'
{fetch}git -C {dir} log -1 --format='Commit %h: %s'
"
    );
    Ok(script)
}

/// Everything needed to turn an application's source into an image tagged `image`.
pub struct Build<'a> {
    pub app: &'a Service,
    pub image: &'a str,
    /// Uploaded code has none, because it is on the server already.
    pub source: Option<&'a Source>,
    pub folder: &'a str,
    pub build_args: String,
    pub build_secrets: String,
    /// Shell lines that change the code before it is built.
    pub patches: String,
}

impl Build<'_> {
    pub fn code_dir(&self) -> AppResult<String> {
        Ok(format!("{}/code", self.app.dir()?))
    }

    /// Whether what follows depends on what `script` fetches.
    pub fn is_automatic(&self) -> bool {
        self.app.text("buildType") == "auto"
    }

    /// Builds the fetched code as `recipe` says, or with Nixpacks if there is none.
    pub fn automatic_script(&self, recipe: Option<&Recipe>) -> AppResult<String> {
        let app = self.app;
        let code = self.code_dir()?;
        let build = match recipe {
            None => self.nixpacks(self.folder, app.text("publishDirectory"))?,
            Some(recipe) => match &recipe.own {
                Some(file) => self.docker(
                    &join(&[&recipe.folder, file]),
                    app.text("dockerContextPath"),
                    app.text("dockerBuildStage"),
                )?,
                None => self.written(recipe, &code)?,
            },
        };
        Ok(format!(
            "set -e
work=$(mktemp -d); trap 'rm -rf \"$work\"' EXIT
{build}docker tag {} {}
echo 'The image is ready.'",
            quote(self.image),
            quote(&format!("{}:latest", app.app_name()?))
        ))
    }

    fn written(&self, recipe: &Recipe, code: &str) -> AppResult<String> {
        let dir = format!("{code}/{}", auto::DIR);
        let mut script = format!("rm -rf {d}; mkdir -p {d}\n", d = quote(&dir));
        let own = [
            ("Dockerfile", recipe.dockerfile.as_str()),
            (
                "Dockerfile.dockerignore",
                ".git\n**/node_modules\n**/.next\n**/__pycache__\n**/.venv\n**/target\n",
            ),
        ];
        let more = recipe.files.iter().map(|(n, t)| (*n, t.as_str()));
        for (name, text) in own.into_iter().chain(more) {
            script += &write_file(&dir, name, text);
        }
        let mut variables = String::new();
        for (key, value) in self.app.resolve(&self.app.env)? {
            if is_shell_name(&key) && !["PATH", "HOME", "IFS"].contains(&key.as_str()) {
                variables += &format!("{key}={}\n", quote(&value));
            }
        }
        // The builder does not see that a secret has changed, but it sees this.
        let mark = hex::encode(Sha256::digest(&variables));
        script += &format!(
            "(umask 077; printf %s {} > \"$work/env\")\n",
            quote(&variables)
        );
        let fresh = if self.app.flag("cleanCache") {
            " --no-cache"
        } else {
            ""
        };
        script += &format!(
            "echo 'Building the image.'\nDOCKER_BUILDKIT=1 docker build -t {} -f {} --secret id={},src=\"$work/env\" --build-arg OPENDEPLOY_ENV={mark}{fresh} {}\n",
            quote(self.image),
            quote(&format!("{dir}/Dockerfile")),
            auto::SECRET,
            quote(code)
        );
        Ok(script)
    }

    pub fn script(&self) -> AppResult<String> {
        let app = self.app;
        let folder = self.folder;
        let publish = app.text("publishDirectory");
        for path in [
            folder,
            publish,
            app.text("dockerfile"),
            app.text("dockerContextPath"),
        ] {
            if !is_repo_path(path) {
                return bad("A path in the build settings is not valid.");
            }
        }
        let code = match self.source {
            Some(source) => clone_script(app, source)?,
            None => format!(
                "work=$(mktemp -d); trap 'rm -rf \"$work\"' EXIT
[ -d {} ] || {{ echo 'This server has no uploaded code. Upload the zip file again.' >&2; exit 1; }}
",
                quote(&self.code_dir()?)
            ),
        };
        if self.is_automatic() {
            return Ok(format!("set -e\n{code}{}", self.patches));
        }
        let build = match app.text("buildType") {
            "dockerfile" => {
                let name = Some(app.text("dockerfile"))
                    .filter(|d| !d.is_empty())
                    .unwrap_or("Dockerfile");
                self.docker(
                    &join(&[folder, name]),
                    app.text("dockerContextPath"),
                    app.text("dockerBuildStage"),
                )?
            }
            "static" => self.static_site(folder, publish)?,
            "nixpacks" => self.nixpacks(folder, publish)?,
            "railpack" => self.railpack(folder)?,
            "heroku_buildpacks" => {
                let version = Some(app.text("herokuVersion"))
                    .filter(|v| !v.is_empty())
                    .unwrap_or(HEROKU_VERSION);
                if !is_version(version) {
                    return bad("The version of the Heroku builder is not valid.");
                }
                self.buildpacks(folder, &format!("heroku/builder:{version}"))?
            }
            "paketo_buildpacks" => {
                self.buildpacks(folder, "paketobuildpacks/builder-jammy-full")?
            }
            _ => return bad("Choose a build type first."),
        };
        Ok(format!(
            "set -e
{code}{}{build}docker tag {} {}
echo 'The image is ready.'",
            self.patches,
            quote(self.image),
            quote(&format!("{}:latest", app.app_name()?))
        ))
    }

    /// `file` is relative to the repository; so is `context`, which defaults to the file's folder.
    fn docker(&self, file: &str, context: &str, stage: &str) -> AppResult<String> {
        let app = self.app;
        let code = self.code_dir()?;
        let folder = file.rsplit_once('/').map_or("", |(f, _)| f);
        let context = if context.is_empty() { folder } else { context };
        let path = |p: &str| quote(&format!("{code}/{}", join(&[p])));
        let mut flags = String::new();
        if !stage.is_empty() {
            if !is_docker_name(stage) {
                return bad("The build stage name is not valid.");
            }
            flags += &format!(" --target {}", quote(stage));
        }
        if app.flag("cleanCache") {
            flags += " --no-cache";
        }
        for (key, value) in app.resolve(&self.build_args)? {
            flags += &format!(" --build-arg {}", quote(&format!("{key}={value}")));
        }
        let mut script = String::new();
        for (i, (key, value)) in app.resolve(&self.build_secrets)?.iter().enumerate() {
            script += &format!(
                "(umask 077; printf %s {} > \"$work/secret{i}\")\n",
                quote(value)
            );
            flags += &format!(" --secret id={},src=\"$work/secret{i}\"", quote(key));
        }
        // A published folder would expose the file, so none is written then.
        if app.text("publishDirectory").is_empty() && app.flag("createEnvFile") {
            let lines: Vec<String> = app
                .resolve(&app.env)?
                .iter()
                .map(|(k, v)| format!("{k}={v}"))
                .collect();
            script += &write_file(&code, &join(&[folder, ".env"]), &lines.join("\n"));
        }
        script += &format!(
            "echo 'Building the image.'\nDOCKER_BUILDKIT=1 docker build -t {} -f {}{flags} {}\n",
            quote(self.image),
            path(file),
            path(context)
        );
        Ok(script)
    }

    fn static_site(&self, folder: &str, publish: &str) -> AppResult<String> {
        let code = self.code_dir()?;
        let spa = self.app.flag("isStaticSpa");
        let file = |name: &str, content: &str| write_file(&code, &join(&[folder, name]), content);
        let mut script = String::new();
        if spa {
            script += &file("nginx.conf", SPA_CONFIG);
        }
        script += &file(".dockerignore", ".git\n.env\nDockerfile\n.dockerignore\n");
        let source = if publish.is_empty() { "." } else { publish };
        let copy = serde_json::json!([source, "."]);
        script += &file(
            "Dockerfile",
            &format!(
                "FROM nginx:alpine\nWORKDIR /usr/share/nginx/html/\n{}COPY {copy}\nCMD [\"nginx\", \"-g\", \"daemon off;\"]\n",
                if spa {
                    "COPY nginx.conf /etc/nginx/nginx.conf\n"
                } else {
                    ""
                },
            ),
        );
        Ok(script + &self.docker(&join(&[folder, "Dockerfile"]), "", "")?)
    }

    /// Lines that set the variables, and `--env` flags that name them. That way the values are not
    /// in the list of processes, except of those that would change how the build tool itself runs.
    fn variables(&self) -> AppResult<(String, String)> {
        let (mut exports, mut flags) = (String::new(), String::new());
        for (key, value) in self.app.resolve(&self.app.env)? {
            let own = ["PATH", "HOME", "TMPDIR", "IFS", "ENV"].contains(&key.as_str())
                || key.starts_with("DOCKER_")
                || key.starts_with("LD_")
                || !is_shell_name(&key);
            if own {
                flags += &format!(" --env {}", quote(&format!("{key}={value}")));
            } else {
                exports += &format!("export {key}={}\n", quote(&value));
                flags += &format!(" --env {key}");
            }
        }
        Ok((exports, flags))
    }

    fn buildpacks(&self, folder: &str, builder: &str) -> AppResult<String> {
        let dir = quote(&format!("{}/{}", self.code_dir()?, join(&[folder])));
        let (exports, mut flags) = self.variables()?;
        if self.app.flag("cleanCache") {
            flags += " --clear-cache";
        }
        Ok(format!(
            "if ! command -v pack >/dev/null; then
  echo 'Installing pack {v}.'
  case $(uname -m) in aarch64|arm64) arch=-arm64 ;; *) arch= ;; esac
  curl -fsSL \"https://github.com/buildpacks/pack/releases/download/v{v}/pack-v{v}-linux$arch.tgz\" | tar -xzo -C /usr/local/bin pack
fi
(
{exports}pack build {} --path {dir} --builder {}{flags}
)
",
            quote(self.image),
            quote(builder),
            v = PACK_VERSION
        ))
    }

    fn railpack(&self, folder: &str) -> AppResult<String> {
        let dir = quote(&format!("{}/{}", self.code_dir()?, join(&[folder])));
        let version = Some(self.app.text("railpackVersion"))
            .filter(|v| !v.is_empty())
            .unwrap_or(RAILPACK_VERSION);
        if !is_version(version) {
            return bad("The version of Railpack is not valid.");
        }
        let (exports, prepare) = self.variables()?;
        let (mut secrets, mut flags) = (String::new(), String::new());
        let mut hash = Sha256::new();
        for (i, (key, value)) in self.app.resolve(&self.app.env)?.iter().enumerate() {
            hash.update(format!("{key}={value}\n"));
            secrets += &format!(
                "(umask 077; printf %s {} > \"$work/secret{i}\")\n",
                quote(value)
            );
            flags += &format!(" --secret id={},src=\"$work/secret{i}\"", quote(key));
        }
        if self.app.flag("cleanCache") {
            flags += &format!(" --build-arg cache-key={}", random(10));
        }
        // Railpack needs a builder that Docker does not have by itself, so each build makes its own.
        Ok(format!(
            "docker buildx version >/dev/null 2>&1 || {{ echo 'Railpack needs the Docker plugin buildx. Install the package docker-buildx-plugin on this server first.' >&2; exit 1; }}
if ! railpack --version 2>/dev/null | grep -qwF {version}; then
  echo 'Installing Railpack {version}.'
  curl -fsSL \"https://github.com/railwayapp/railpack/releases/download/v{version}/railpack-v{version}-$(uname -m)-unknown-linux-musl.tar.gz\" | tar -xzo -C /usr/local/bin railpack
fi
{secrets}(
{exports}railpack prepare {dir} --plan-out \"$work/plan.json\" --info-out \"$work/info.json\"{prepare}
)
builder=\"railpack-$(basename \"$work\")\"
trap 'docker buildx rm \"$builder\" >/dev/null 2>&1 || true; rm -rf \"$work\"' EXIT
docker buildx create --name \"$builder\" --driver docker-container >/dev/null
docker buildx build --builder \"$builder\" --build-arg BUILDKIT_SYNTAX=ghcr.io/railwayapp/railpack-frontend:v{version} --build-arg secrets-hash={:x}{flags} -f \"$work/plan.json\" --output {} {dir}
",
            hash.finalize(),
            quote(&format!("type=docker,name={}", self.image))
        ))
    }

    fn nixpacks(&self, folder: &str, publish: &str) -> AppResult<String> {
        let code = self.code_dir()?;
        let dir = quote(&format!("{code}/{}", join(&[folder])));
        let mut flags = String::new();
        for (key, value) in self.app.resolve(&self.app.env)? {
            flags += &format!(" --env {}", quote(&format!("{key}={value}")));
        }
        if self.app.flag("cleanCache") {
            flags += " --no-cache";
        }
        if !publish.is_empty() {
            flags += " --no-error-without-start";
        }
        let image = quote(self.image);
        let mut script = format!(
            "if ! command -v nixpacks >/dev/null; then
  echo 'Installing Nixpacks {v}.'
  curl -fsSL \"https://github.com/railwayapp/nixpacks/releases/download/v{v}/nixpacks-v{v}-$(uname -m)-unknown-linux-musl.tar.gz\" | tar -xz -C /usr/local/bin nixpacks
fi
nixpacks build {dir} --name {image}{flags}
",
            v = NIXPACKS_VERSION
        );
        if !publish.is_empty() {
            let out = quote(&format!("{code}/{}", join(&[folder, publish])));
            script += &format!(
                "built=$(docker create {image})
rm -rf {out}; mkdir -p {out}
docker cp \"$built\":{} {out} || {{ docker rm \"$built\" >/dev/null; echo 'The publish folder was not found in the build.' >&2; exit 1; }}
docker rm \"$built\" >/dev/null
",
                quote(&format!("/app/{}/.", join(&[publish])))
            );
            script += &self.static_site(folder, publish)?;
        }
        Ok(script)
    }
}

/// Replaces the file instead of writing through it: a repository may contain a symlink
/// with this name, and the script runs as root.
pub fn write_file(code: &str, file: &str, content: &str) -> String {
    let (code, path) = (quote(code), quote(&format!("{code}/{file}")));
    format!(
        "case \"$(realpath -m \"$(dirname {path})\")/\" in \"$(realpath {code})\"/*) ;; *) echo 'The build folder is outside the repository.' >&2; exit 1 ;; esac
rm -rf {path}; printf %s {} > {path}
",
        quote(content)
    )
}

/// Pulls an image, signing in only for this one command.
pub fn pull_script(app: &Service) -> AppResult<String> {
    let image = app.text("dockerImage");
    if !is_image_ref(image) {
        return bad("Set a valid Docker image first.");
    }
    let pull = format!("docker pull {}", quote(image));
    let (user, password) = (app.text("username"), app.text("password"));
    if user.is_empty() || password.is_empty() {
        return Ok(format!("set -e\n{pull}\n"));
    }
    let auth = RegistryAuth {
        server: app.text("registryUrl").into(),
        username: user.into(),
        password: password.into(),
    };
    Ok(format!("set -e\n{}", signed_in(&auth, &pull)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::swarm::tests::service;
    use serde_json::{Value, json};

    fn app(extra: Value) -> Service {
        let mut row = json!({
            "name": "web", "appName": "web-abc", "sourceType": "git", "buildType": "dockerfile",
            "customGitUrl": "https://github.com/a/b", "customGitBranch": "main", "createEnvFile": true,
        });
        row.as_object_mut()
            .unwrap()
            .extend(extra.as_object().unwrap().clone());
        service(row)
    }

    /// Not a test by itself: prints the script that builds the folder `SAMPLE`, for trying a recipe
    /// on real code.
    #[test]
    #[ignore = "needs a folder to look at"]
    fn sample() {
        let folder = std::env::var("SAMPLE").unwrap();
        let name = folder.rsplit('/').nth(1).unwrap().to_string();
        let mut app = app(
            json!({"appName": name, "buildType": "auto", "env": std::env::var("SAMPLE_ENV").unwrap_or_default()}),
        );
        app.folder = std::env::var("SAMPLES").unwrap().leak();
        let out = std::process::Command::new("sh")
            .args(["-c", &auto::facts_script(&folder)])
            .output()
            .unwrap();
        let files = auto::Files::read(&String::from_utf8(out.stdout).unwrap());
        let recipe = match auto::detect(&files, &auto::Choices::default()) {
            auto::Found::Recipe(recipe) => recipe,
            auto::Found::Unknown => panic!("unknown"),
            auto::Found::Problem(problem) => panic!("{problem}"),
        };
        let wants = auto::Wants::read(&files, &recipe, &[]);
        println!(
            "NAME {} port {}\nNOTES {:?}\nWANTS {wants:#?}",
            recipe.name, recipe.port, recipe.notes
        );
        let image = format!("sample-{name}:1");
        let build = Build {
            app: &app,
            image: &image,
            source: None,
            folder: "",
            build_args: String::new(),
            build_secrets: String::new(),
            patches: String::new(),
        };
        let dir = std::env::var("SAMPLES").unwrap();
        std::fs::write(
            format!("{dir}/{name}/build.sh"),
            build.automatic_script(Some(&recipe)).unwrap(),
        )
        .unwrap();
    }

    fn script(app: &Service, key: Option<&str>) -> AppResult<String> {
        let source = Source {
            url: app.text("customGitUrl").into(),
            branch: app.text("customGitBranch").into(),
            folder: app.text("customGitBuildPath").into(),
            submodules: true,
            access: key.map_or(Access::Open, |k| Access::Key(k.into())),
        };
        Build {
            app,
            image: "web-abc:d1",
            source: Some(&source),
            folder: app.text("customGitBuildPath"),
            build_args: "V=1".into(),
            build_secrets: "T=hidden".into(),
            patches: String::new(),
        }
        .script()
    }

    #[test]
    fn git_urls() {
        for good in [
            "https://github.com/a/b.git",
            "git@github.com:a/b.git",
            "ssh://git@host:2222/a/b",
        ] {
            assert!(is_git_url(good), "{good}");
        }
        for bad in [
            "",
            "ext::sh -c id",
            "ext::sh",
            "file:///etc",
            "/etc",
            "--upload-pack=x",
            "-x:y",
            "ssh://-oProxyCommand=x/a",
            "https://a b",
        ] {
            assert!(!is_git_url(bad), "{bad}");
        }
    }

    #[test]
    fn scripts_are_valid_shell() {
        let cases = [
            json!({}),
            json!({"buildType": "static", "isStaticSpa": true, "publishDirectory": "dist it's"}),
            json!({"buildType": "nixpacks", "publishDirectory": "dist"}),
            json!({"buildType": "railpack", "env": "A=it's\nPATH=/x", "cleanCache": true}),
            json!({"buildType": "heroku_buildpacks", "env": "A=1"}),
            json!({"buildType": "paketo_buildpacks", "customGitBuildPath": "a b"}),
            json!({"customGitBuildPath": "/api/", "dockerContextPath": "/", "dockerBuildStage": "prod"}),
        ];
        for case in cases {
            let text = script(&app(case), Some("KEY")).unwrap();
            let ok = std::process::Command::new("sh")
                .args(["-n", "-c", &text])
                .status()
                .unwrap();
            assert!(ok.success(), "{text}");
        }
    }

    #[test]
    fn tokens_stay_out_of_the_command() {
        let source = Source {
            url: "https://git.acme.com:8443/a/b.git".into(),
            branch: "main".into(),
            folder: String::new(),
            submodules: false,
            access: Access::Header("Authorization: Basic c2VjcmV0".into()),
        };
        let text = clone_script(&app(json!({})), &source).unwrap();
        assert!(text.contains("[http \"https://git.acme.com:8443/\"]"));
        for line in text.lines().filter(|l| l.contains("clone")) {
            assert!(!line.contains("c2VjcmV0"), "{line}");
        }
    }

    #[test]
    fn variables_stay_out_of_the_command() {
        let app = app(json!({"buildType": "heroku_buildpacks", "env": "A=hidden\nPATH=/x"}));
        let text = script(&app, None).unwrap();
        let line = text.lines().find(|l| l.contains("pack build")).unwrap();
        assert!(
            line.contains(" --env A ") && line.contains("'PATH=/x'"),
            "{line}"
        );
        assert!(!line.contains("hidden"));
    }

    #[test]
    fn paths_follow_the_typescript_layout() {
        let text = script(&app(json!({"customGitBuildPath": "/api/"})), None).unwrap();
        assert!(text.contains("-f '/etc/dokploy/applications/web-abc/code/api/Dockerfile'"));
        assert!(text.contains(" '/etc/dokploy/applications/web-abc/code/api'\n"));
    }

    #[test]
    fn bad_settings_are_rejected() {
        for case in [
            json!({"customGitBuildPath": "../../x"}),
            json!({"customGitBranch": "--x"}),
            json!({"customGitUrl": "git@github.com:a/b"}),
            json!({"buildType": "railpack", "railpackVersion": "1;id"}),
            json!({"buildType": "heroku_buildpacks", "herokuVersion": "24 x"}),
            json!({"buildType": ""}),
        ] {
            assert!(script(&app(case.clone()), None).is_err(), "{case}");
        }
    }
}
