//! What the automatic build knows about a repository: the names of its files, the text of those that
//! describe the project, and the environment variables that the code reads.

use std::collections::{BTreeSet, HashMap};

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use serde_json::Value;

use crate::util::quote;

const SKIP: &str = "-name node_modules -o -name .git -o -name vendor -o -name .venv -o -name venv \
    -o -name __pycache__ -o -name target -o -name obj -o -name .next -o -name .gradle";

/// Prints one fact per line: N for a name, T for a text, V for a variable and P for a Python application.
pub fn script(code: &str) -> String {
    format!(
        r#"cd {code} || exit 1
names=$(mktemp); trap 'rm -f "$names"' EXIT
{{ find . -maxdepth 2 \( {SKIP} \) -prune -o -type f ! -name '*[[:cntrl:]]*' -print | head -n 3000
   find . -maxdepth 6 \( {SKIP} \) -prune -o -type f -path './*/*/*' ! -name '*[[:cntrl:]]*' -print | head -n 6000; }} | sed 's#^\./##' > "$names"
sed 's/^/N /' "$names"
grep -E '(^|/)(package\.json|\.nvmrc|\.node-version|netlify\.toml|vercel\.json|(next|nuxt|astro|svelte|vite|react-router)\.config\.[a-z]+|angular\.json|pnpm-lock\.yaml|\.python-version|runtime\.txt|requirements[^/]*\.txt|pyproject\.toml|Pipfile|[^/]+\.(cs|fs|vb)proj|Directory\.Build\.props|global\.json|appsettings\.json|go\.mod|Cargo\.toml|composer\.json|Gemfile|Gemfile\.lock|\.ruby-version|pom\.xml|build\.gradle(\.kts)?|deno\.jsonc?|Procfile|\.env\.(example|sample|template|dist)|env\.example|schema\.prisma|drizzle\.config\.[a-z]+|_redirects|_headers|hugo\.(toml|yaml)|config\.toml|Dockerfile|main\.go)$' "$names" | head -n 200 |
while IFS= read -r f; do printf 'T %s %s\n' "$(printf %s "$f" | base64 | tr -d '\n')" "$(head -c 60000 "$f" | base64 | tr -d '\n')"; done
code() {{ grep -rhoIE --exclude-dir=node_modules --exclude-dir=.git --exclude-dir=vendor --exclude-dir=dist --exclude-dir=.next --exclude='*.min.js' --exclude='*.map' --exclude='*.md' "$@" . 2>/dev/null; }}
{{ code '(process\.env\.|import\.meta\.env\.|Bun\.env\.)[A-Z][A-Z0-9_]+' | sed 's/.*\.//'
   code '(env|Env|ENV|environ|EnvironmentVariable|config)[A-Za-z_.:!]*[[(]["'"'"'][A-Z][A-Z0-9_]+["'"'"']' | grep -oE '[A-Z][A-Z0-9_]+["'"'"']$' | tr -d "\"'"
   code '\{{[^{{}}]*\}} *= *process\.env' | grep -oE '[A-Z][A-Z0-9_]{{2,}}'; }} | sort -u | head -n 400 | sed 's/^/V /'
grep -rnIE --include='*.py' --exclude-dir=.venv --exclude-dir=venv --exclude-dir=node_modules '^([A-Za-z_]+ *(:[^=]*)?= *([a-z_]+\.)?(FastAPI|Flask|Starlette|Litestar|Quart|Sanic|Dash|create_app|make_app)\(|def (create_app|make_app)\()' . 2>/dev/null | head -n 50 | cut -c1-300 | sed 's#^\./##; s/^/P /'
true"#,
        code = quote(code)
    )
}

#[derive(Clone, Debug, Default)]
pub struct PythonApp {
    pub file: String,
    pub variable: String,
    pub class: String,
}

#[derive(Clone, Debug, Default)]
pub struct Files {
    pub names: Vec<String>,
    texts: HashMap<String, String>,
    pub variables: BTreeSet<String>,
    pub python: Vec<PythonApp>,
}

fn unpack(text: &str) -> Option<String> {
    let bytes = STANDARD.decode(text).ok()?;
    Some(String::from_utf8_lossy(&bytes).replace("\r\n", "\n"))
}

impl PythonApp {
    fn read(line: &str) -> Option<Self> {
        let mut parts = line.splitn(3, ':');
        let (file, _, code) = (parts.next()?, parts.next()?, parts.next()?);
        let (variable, class) = match code.strip_prefix("def ") {
            Some(name) => (format!("{}()", name.split('(').next()?), "factory"),
            None => {
                let (left, right) = code.split_once('=')?;
                let class = right.split('(').next()?.rsplit('.').next()?.trim();
                (left.split(':').next()?.trim().into(), class)
            }
        };
        Some(Self {
            file: file.into(),
            variable,
            class: class.into(),
        })
    }
}

impl Files {
    pub fn read(facts: &str) -> Self {
        let mut files = Self::default();
        for line in facts.lines() {
            match line.split_once(' ') {
                Some(("N", name)) => files.names.push(name.into()),
                Some(("T", rest)) => {
                    let (name, text) = rest.split_once(' ').unwrap_or((rest, ""));
                    if let (Some(name), Some(text)) = (unpack(name), unpack(text)) {
                        files.texts.insert(name, text);
                    }
                }
                Some(("V", name)) => {
                    files.variables.insert(name.into());
                }
                Some(("P", line)) => files.python.extend(PythonApp::read(line)),
                _ => {}
            }
        }
        files
    }

    pub fn has(&self, name: &str) -> bool {
        self.names.iter().any(|n| n == name)
    }

    pub fn text(&self, name: &str) -> &str {
        self.texts.get(name).map_or("", String::as_str)
    }

    pub fn json(&self, name: &str) -> Value {
        serde_json::from_str(self.text(name)).unwrap_or_default()
    }

    /// The name and text of a file with one of these beginnings, such as `next.config.`.
    pub fn config(&self, start: &str) -> &str {
        let name = self
            .names
            .iter()
            .find(|n| n.starts_with(start) && !n.contains('/'));
        name.map_or("", |n| self.text(n))
    }

    pub fn ending<'a>(&'a self, end: &'a str) -> impl Iterator<Item = &'a String> + 'a {
        self.names.iter().filter(move |n| n.ends_with(end))
    }

    /// The same facts as seen from a folder of the repository.
    pub fn within(&self, folder: &str) -> Self {
        if folder.is_empty() {
            return self.clone();
        }
        let start = format!("{folder}/");
        let inside = |name: &String| name.strip_prefix(&start).map(str::to_string);
        Self {
            names: self.names.iter().filter_map(inside).collect(),
            texts: self
                .texts
                .iter()
                .filter_map(|(name, text)| Some((inside(name)?, text.clone())))
                .collect(),
            variables: self.variables.clone(),
            python: self
                .python
                .iter()
                .filter_map(|p| {
                    Some(PythonApp {
                        file: inside(&p.file)?,
                        ..p.clone()
                    })
                })
                .collect(),
        }
    }

    #[cfg(test)]
    pub fn of(files: &[(&str, &str)]) -> Self {
        Self {
            names: files.iter().map(|(n, _)| (*n).into()).collect(),
            texts: files
                .iter()
                .map(|(n, t)| ((*n).into(), (*t).into()))
                .collect(),
            ..Self::default()
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn facts_come_from_a_real_folder() {
        let dir = std::env::temp_dir().join(format!("opendeploy-files-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("api/deep")).unwrap();
        std::fs::create_dir_all(dir.join("node_modules/x")).unwrap();
        let put = |name: &str, text: &str| std::fs::write(dir.join(name), text).unwrap();
        put("package.json", "{\"name\": \"it's\"}");
        put("node_modules/x/package.json", "{}");
        put(
            "a.js",
            "process.env.ONE; const { TWO, THREE = 1 } = process.env; x['process.env.no']",
        );
        put(
            "api/main.py",
            "import os\napp = FastAPI(title='x')\nos.environ.get('FOUR')\nos.environ[\"FIVE\"]\n",
        );
        put("api/deep/a b.txt", "");
        let out = std::process::Command::new("sh")
            .args(["-c", &script(dir.to_str().unwrap())])
            .output()
            .unwrap();
        std::fs::remove_dir_all(&dir).unwrap();
        assert!(out.status.success(), "{out:?}");
        let f = Files::read(&String::from_utf8(out.stdout).unwrap());
        assert_eq!(f.json("package.json")["name"], "it's");
        assert!(f.has("api/deep/a b.txt") && !f.names.iter().any(|n| n.contains("node_modules")));
        let names: Vec<_> = f.variables.iter().map(String::as_str).collect();
        assert_eq!(names, ["FIVE", "FOUR", "ONE", "THREE", "TWO"]);
        let api = f.within("api");
        assert!(api.has("main.py"));
        assert_eq!(
            (
                api.python[0].file.as_str(),
                api.python[0].variable.as_str(),
                api.python[0].class.as_str()
            ),
            ("main.py", "app", "FastAPI")
        );
    }
}
