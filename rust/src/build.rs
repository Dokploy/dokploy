use crate::error::{AppResult, bad};
use crate::swarm::Service;
use crate::util::{is_docker_name, is_image_ref, quote};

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
pub fn clone_script(app: &Service, source: &Source) -> AppResult<String> {
    let (url, branch) = (source.url.as_str(), source.branch.as_str());
    if !is_git_url(url) || !is_git_ref(branch) {
        return bad("Set a valid repository address and branch first.");
    }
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
    let submodules = if source.submodules {
        "--recurse-submodules --shallow-submodules "
    } else {
        ""
    };
    let dir = quote(&format!("{}/code", app.dir()?));
    script += &format!(
        "rm -rf {dir}; mkdir -p \"$(dirname {dir})\"
echo 'Cloning the repository.'
git {config}clone --depth 1 --branch {} {submodules}-- {} {dir}
git -C {dir} log -1 --format='Commit %h: %s'
",
        quote(branch),
        quote(url)
    );
    Ok(script)
}

/// Everything needed to turn an application's source into an image tagged `image`.
pub struct Build<'a> {
    pub app: &'a Service,
    pub image: &'a str,
    pub source: &'a Source,
    pub build_args: String,
    pub build_secrets: String,
}

impl Build<'_> {
    fn code_dir(&self) -> AppResult<String> {
        Ok(format!("{}/code", self.app.dir()?))
    }

    pub fn script(&self) -> AppResult<String> {
        let app = self.app;
        let folder = self.source.folder.as_str();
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
        let clone = clone_script(app, self.source)?;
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
            _ => {
                return bad(
                    "This build type is not supported by this version yet. Use Dockerfile, Static or Nixpacks.",
                );
            }
        };
        Ok(format!(
            "set -e
{clone}{build}docker tag {} {}
echo 'The image is ready.'",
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
    let mut script = String::from("set -e\n");
    let (user, password) = (app.text("username"), app.text("password"));
    if !user.is_empty() && !password.is_empty() {
        script += &format!(
            "work=$(mktemp -d); trap 'rm -rf \"$work\"' EXIT; export DOCKER_CONFIG=\"$work\"
printf %s {} | docker login --username {} --password-stdin -- {} >\"$work/login\" 2>&1 || {{ cat \"$work/login\" >&2; echo 'Signing in to the registry failed.' >&2; exit 1; }}
",
            quote(password),
            quote(user),
            Some(app.text("registryUrl")).filter(|r| !r.is_empty()).map(quote).unwrap_or_default()
        );
    }
    Ok(script + &format!("docker pull {}", quote(image)))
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
            source: &source,
            build_args: "V=1".into(),
            build_secrets: "T=hidden".into(),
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
            json!({"buildType": "railpack"}),
        ] {
            assert!(script(&app(case.clone()), None).is_err(), "{case}");
        }
    }
}
