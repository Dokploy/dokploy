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

/// Parses a service's variables and fills in its references to shared ones.
pub fn resolve(service: &str, project: &str, environment: &str) -> Result<Vars, String> {
    if [service, project, environment]
        .iter()
        .any(|t| t.contains("${{vault."))
    {
        return Err("Variables from a vault are not supported by this version yet.".into());
    }
    let (project, environment, own) = (parse(project), parse(environment), parse(service));
    own.iter()
        .map(|(key, value)| {
            let value = fill(value, &PROJECT, &project, "project.")?;
            let value = fill(&value, &ENVIRONMENT, &environment, "environment.")?;
            Ok((key.clone(), fill(&value, &SERVICE, &own, "")?))
        })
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
        assert!(resolve("A=${{vault.x}}", "", "").is_err());
    }
}
