use std::collections::{HashMap, HashSet};
use std::sync::LazyLock;

use regex::{Captures, Regex};

type Vars = Vec<(String, String)>;

// The same grammar as the dotenv package, so existing variables keep their meaning.
static LINE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r#"(?m)^\s*(?:export\s+)?([0-9A-Za-z_.-]+)(?:\s*=\s*?|:\s+?)(\s*'(?:\\'|[^'])*'|\s*"(?:\\"|[^"])*"|\s*`(?:\\`|[^`])*`|[^#\r\n]+)?\s*(?:#.*)?$"#,
    )
    .expect("valid regex")
});
static PROJECT: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\$\{\{project\.(.*?)\}\}").unwrap());
static ENVIRONMENT: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\$\{\{environment\.(.*?)\}\}").unwrap());
static VAULT: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\$\{\{vault\.(.*?)\}\}").unwrap());
static SERVICE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\$\{\{(.*?)\}\}").unwrap());

pub fn parse(text: &str) -> Vars {
    let text = text.replace("\r\n", "\n").replace('\r', "\n");
    let mut vars: Vars = Vec::new();
    for c in LINE.captures_iter(&text) {
        let raw = c.get(2).map_or("", |m| m.as_str()).trim();
        let quote = raw.chars().next().filter(|q| "'\"`".contains(*q));
        let mut value = match quote {
            Some(q) if raw.len() > 1 && raw.ends_with(q) => raw[1..raw.len() - 1].to_string(),
            _ => raw.to_string(),
        };
        if quote == Some('"') {
            value = value.replace("\\n", "\n").replace("\\r", "\r");
        }
        match vars.iter_mut().find(|(k, _)| *k == c[1]) {
            Some(existing) => existing.1 = value,
            None => vars.push((c[1].to_string(), value)),
        }
    }
    vars
}

fn fill(text: &str, pattern: &Regex, vars: &Vars, scope: &str) -> Result<String, String> {
    let mut missing = None;
    let filled = pattern.replace_all(text, |c: &Captures| {
        match vars.iter().find(|(k, _)| *k == c[1]) {
            Some((_, value)) => value.clone(),
            None if c[1].starts_with("vault.") => c[0].to_string(),
            None => {
                missing.get_or_insert(format!("{scope}{}", &c[1]));
                String::new()
            }
        }
    });
    match missing {
        Some(name) => Err(format!("The variable {name} is used but not defined.")),
        None => Ok(filled.into_owned()),
    }
}

/// Parses a service's variables and fills in its references to shared ones. Those to vaults stay.
pub fn resolve(service: &str, project: &str, environment: &str) -> Result<Vars, String> {
    let (project, environment, own) = (parse(project), parse(environment), parse(service));
    own.iter()
        .map(|(key, value)| {
            let value = fill(value, &PROJECT, &project, "project.")?;
            let value = fill(&value, &ENVIRONMENT, &environment, "environment.")?;
            Ok((key.clone(), fill(&value, &SERVICE, &own, "")?))
        })
        .collect()
}

/// The secrets that these variables take from vaults, as `NAME.SECRET`.
pub fn vault_refs(vars: &Vars) -> Result<HashSet<String>, String> {
    let all = vars.iter().flat_map(|(_, v)| VAULT.captures_iter(v));
    all.map(|c| match c[1].split_once('.') {
        Some((vault, secret)) if !vault.is_empty() && !secret.is_empty() => Ok(c[1].to_string()),
        _ => Err(format!(
            "Write {} with the name of a vault and of a secret, such as ${{{{vault.main.PASSWORD}}}}.",
            &c[0]
        )),
    })
    .collect()
}

/// Comes last, so nothing inside a secret is taken for a reference.
pub fn fill_secrets(vars: Vars, secrets: &HashMap<String, String>) -> Result<Vars, String> {
    let secrets = secrets
        .iter()
        .map(|(k, v)| (k.clone(), v.clone()))
        .collect();
    vars.into_iter()
        .map(|(key, value)| Ok((key, fill(&value, &VAULT, &secrets, "vault.")?)))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pairs(v: &[(&str, &str)]) -> Vars {
        v.iter()
            .map(|(a, b)| (a.to_string(), b.to_string()))
            .collect()
    }

    #[test]
    fn parses_like_dotenv() {
        let text = "# note\nA=1\nexport B = two words # tail\nC='x # y'\nD=\"l1\\nl2\"\nE=\nF=\"multi\nline\"\nG: yaml\nA=2\r\nH=a=b";
        assert_eq!(
            parse(text),
            pairs(&[
                ("A", "2"),
                ("B", "two words"),
                ("C", "x # y"),
                ("D", "l1\nl2"),
                ("E", ""),
                ("F", "multi\nline"),
                ("G", "yaml"),
                ("H", "a=b"),
            ])
        );
    }

    #[test]
    fn fills_references() {
        let vars = resolve(
            "HOST=db\nURL=${{project.PROTO}}://${{HOST}}:${{environment.PORT}}",
            "PROTO=https",
            "PORT=5432",
        );
        assert_eq!(vars.unwrap()[1].1, "https://db:5432");
        assert!(
            resolve("A=${{project.NOPE}}", "", "")
                .unwrap_err()
                .contains("project.NOPE")
        );
    }

    #[test]
    fn secrets_are_filled_in_last() {
        let vars = resolve(
            "P=${{vault.main.a/b:c}}\nU=x:${{P}}\nS=${{project.K}}",
            "K=${{vault.other.k}}\nUNUSED=${{vault.other.z}}",
            "",
        )
        .unwrap();
        let refs = vault_refs(&vars).unwrap();
        assert_eq!(refs.len(), 2);
        assert!(refs.contains("main.a/b:c") && refs.contains("other.k"));
        let mut secrets = HashMap::from([("main.a/b:c".to_string(), "${{P}}$1".to_string())]);
        assert!(fill_secrets(vars.clone(), &secrets).is_err());
        secrets.insert("other.k".into(), "k".into());
        assert_eq!(
            fill_secrets(vars, &secrets).unwrap(),
            pairs(&[("P", "${{P}}$1"), ("U", "x:${{P}}$1"), ("S", "k")])
        );
        assert!(vault_refs(&resolve("A=${{vault.x}}", "", "").unwrap()).is_err());
    }
}
