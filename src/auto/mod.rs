//! Builds a repository that brings no Dockerfile: finds out what it is and writes one for it.

mod files;
mod languages;
mod node;
mod run;
mod site;
mod wants;

use std::fmt::Write;

pub use files::{Files, script as facts_script};
pub use run::{Later, address, follow_port, known, set_services};
pub use wants::{Database, Link, Wants, fill};

use regex::Regex;

use crate::util::quote;

/// Every recipe that can choose its port uses this one, which is also the default of a new domain.
pub const PORT: u16 = 3000;
/// Relative to the repository.
pub const DIR: &str = ".opendeploy";
pub const SECRET: &str = "opendeploy-env";
const USER: &str = "1000:1000";

/// What the person has chosen for the application.
#[derive(Default)]
pub struct Choices {
    /// Where the application lies in the repository, without slashes around it.
    pub folder: String,
    pub publish: String,
    pub spa: bool,
    /// Paths of volumes, which must belong to the user that runs the application.
    pub volumes: Vec<String>,
    /// Folders of the server keep their owner, so only root can write to all of them.
    pub as_root: bool,
}

#[derive(Debug, Default)]
pub struct Recipe {
    pub name: String,
    pub dockerfile: String,
    /// The Dockerfile that the repository brings along. `dockerfile` is empty then.
    pub own: Option<String>,
    /// More files for the build, by their names in `DIR`.
    pub files: Vec<(&'static str, String)>,
    pub port: u16,
    pub folder: String,
    pub notes: Vec<String>,
    /// Variables that this kind of application always reads.
    pub reads: Vec<&'static str>,
}

pub enum Found {
    Recipe(Box<Recipe>),
    /// Something that only Nixpacks may know.
    Unknown,
    Problem(String),
}

/// A folder of the repository that may hold an application.
struct Repo<'a> {
    all: &'a Files,
    files: Files,
    folder: &'a str,
    choices: &'a Choices,
}

pub fn is_plain_path(path: &str) -> bool {
    path.chars()
        .all(|c| c.is_alphanumeric() || " ./_-+@()[]~,".contains(c))
}

fn words(text: &str, names: &[&str]) -> bool {
    let is_word = |c: char| c.is_alphanumeric() || c == '_';
    names.iter().any(|name| {
        text.match_indices(name).any(|(at, _)| {
            !text[..at].ends_with(is_word) && !text[at + name.len()..].starts_with(is_word)
        })
    })
}

fn first(pattern: &str, text: &str) -> Option<String> {
    let found = Regex::new(pattern).expect("valid regex").captures(text)?;
    Some(found[1].to_string())
}

fn json(text: &str) -> String {
    serde_json::Value::from(text).to_string()
}

/// A line that runs with the variables of the application, without leaving them in the image.
fn run_with_env(mounts: &str, command: &str) -> String {
    format!(
        "RUN --mount=type=secret,id={SECRET} {mounts}set -a; [ ! -f /run/secrets/{SECRET} ] || . /run/secrets/{SECRET}; set +a; {command}\n"
    )
}

impl Repo<'_> {
    fn copy_folder(&self, more: &str) -> String {
        let from = if self.folder.is_empty() {
            ".".into()
        } else {
            format!("{}/", self.folder)
        };
        format!("COPY {more}[{}, \"./\"]\n", json(&from))
    }

    /// Makes the folders of volumes and gives up the rights of root.
    fn drop_rights(&self, user: &str) -> String {
        if self.choices.as_root {
            return String::new();
        }
        let volumes: Vec<_> = self.choices.volumes.iter().map(|v| quote(v)).collect();
        let mut text = String::new();
        if !volumes.is_empty() {
            let volumes = volumes.join(" ");
            _ = writeln!(text, "RUN mkdir -p {volumes} && chown {user} {volumes}");
        }
        text + &format!("USER {user}\n")
    }

    fn procfile(&self) -> Option<String> {
        let command = first(
            r"(?m)^web:[ \t]*(\S.*?)[ \t]*$",
            self.files.text("Procfile"),
        )?;
        Some(command)
    }

    fn named(&self, name: impl Into<String>, dockerfile: String) -> Recipe {
        Recipe {
            name: name.into(),
            dockerfile,
            port: PORT,
            folder: self.folder.into(),
            ..Recipe::default()
        }
    }

    /// Finished files, which only need a web server.
    fn site(&self, name: &str, build: &str, spa: bool) -> Recipe {
        let site = site::Site::read(&self.files, spa || self.choices.spa);
        let volumes = "";
        let mut recipe = self.named(
            name,
            format!(
                "{build}FROM nginxinc/nginx-unprivileged:alpine-slim\nCOPY {DIR}/nginx.conf /etc/nginx/conf.d/default.conf\nCOPY --from=build /site /site\n{volumes}EXPOSE {PORT}\n"
            ),
        );
        if site.skipped > 0 {
            recipe.notes.push(format!(
                "{} redirect rules of Netlify or Vercel use features that this web server does not have. They are left out.",
                site.skipped
            ));
        }
        recipe.files.push(("nginx.conf", site.nginx(PORT)));
        recipe
    }

    fn own_dockerfile(&self) -> Option<Recipe> {
        let name = ["Dockerfile", "dockerfile", "docker/Dockerfile"]
            .into_iter()
            .find(|n| self.files.has(n))?;
        let text = self.files.text(name);
        let port = first(r"(?mi)^\s*EXPOSE\s+(\d+)", text).and_then(|p| p.parse().ok());
        let mut recipe = self.named("Dockerfile of the repository", String::new());
        recipe.port = port.unwrap_or(PORT);
        recipe.own = Some(name.into());
        Some(recipe)
    }

    fn detect(&self) -> Option<Result<Recipe, String>> {
        self.own_dockerfile()
            .map(Ok)
            .or_else(|| languages::dotnet(self))
            .or_else(|| languages::php(self).map(Ok))
            .or_else(|| languages::ruby(self).map(Ok))
            .or_else(|| languages::java(self).map(Ok))
            .or_else(|| languages::go(self).map(Ok))
            .or_else(|| languages::rust(self).map(Ok))
            .or_else(|| languages::python(self).map(Ok))
            .or_else(|| node::recipe(self))
            .or_else(|| languages::python_file(self).map(Ok))
            .or_else(|| languages::deno(self).map(Ok))
            .or_else(|| languages::hugo(self).map(Ok))
            .or_else(|| languages::html(self).map(Ok))
    }
}

/// Subfolders that may hold an application, the most likely one first.
fn folders(files: &Files) -> Vec<String> {
    const SIGNS: [&str; 11] = [
        "Dockerfile",
        "package.json",
        "requirements.txt",
        "pyproject.toml",
        "go.mod",
        "Cargo.toml",
        "composer.json",
        "Gemfile",
        "pom.xml",
        "build.gradle",
        "index.html",
    ];
    const LIKELY: [&str; 14] = [
        "web", "frontend", "client", "app", "site", "www", "ui", "server", "backend", "api", "src",
        "docs", "website", "public",
    ];
    let mut found: Vec<String> = files
        .names
        .iter()
        .filter_map(|n| n.rsplit_once('/'))
        .filter(|(folder, name)| {
            folder.split('/').count() <= 2
                && (SIGNS.contains(name) || name.ends_with(".csproj"))
                && !folder.split('/').any(|p| {
                    matches!(
                        p,
                        "packages" | "libs" | "lib" | "test" | "tests" | "examples" | "e2e"
                    ) || p.starts_with('.')
                })
        })
        .map(|(folder, _)| folder.to_string())
        .collect();
    let place = |folder: &str| {
        let last = folder.rsplit('/').next().unwrap_or("");
        let likely = LIKELY.iter().position(|l| *l == last);
        likely.unwrap_or(LIKELY.len())
    };
    found.sort_by_key(|f| (place(f), f.split('/').count(), f.clone()));
    found.dedup();
    found
}

pub fn detect(all: &Files, choices: &Choices) -> Found {
    let repo = |folder| Repo {
        all,
        files: all.within(folder),
        folder,
        choices,
    };
    if !is_plain_path(&choices.folder) {
        return Found::Problem(
            "The name of the folder has characters that a build cannot use.".into(),
        );
    }
    let answer = |found| match found {
        Ok(recipe) => Found::Recipe(Box::new(recipe)),
        Err(problem) => Found::Problem(problem),
    };
    let chosen = repo(&choices.folder);
    if !choices.folder.is_empty() && chosen.files.names.is_empty() {
        return Found::Problem(format!("The repository has no folder {}.", choices.folder));
    }
    if let Some(found) = chosen.detect() {
        return answer(found);
    }
    if !choices.folder.is_empty() {
        return Found::Unknown;
    }
    let folders = folders(all);
    let mut found = folders
        .iter()
        .filter(|f| is_plain_path(f))
        .filter_map(|f| Some((f, repo(f).detect()?.ok()?)));
    let Some((folder, mut recipe)) = found.next() else {
        return Found::Unknown;
    };
    let mut note = format!("The application is in the folder {folder}.");
    let others: Vec<_> = found.map(|(f, r)| format!("{f} ({})", r.name)).collect();
    if !others.is_empty() {
        _ = write!(
            note,
            " The repository also holds {}. Add an application for each one that you need and set its folder.",
            others.join(", ")
        );
    }
    recipe.notes.insert(0, note);
    Found::Recipe(Box::new(recipe))
}
