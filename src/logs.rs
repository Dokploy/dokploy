//! The log of a container: which part of it to show, and the form to choose it.

use std::sync::LazyLock;

use axum::http::header;
use axum::response::{IntoResponse, Response};
use maud::{Html, html};
use regex::Regex;
use serde::Deserialize;

use crate::util::quote;

const LINES: [u32; 5] = [100, 500, 1000, 5000, 10_000];
const SPANS: [(&str, &str); 6] = [
    ("", "Any time"),
    ("1h", "Last hour"),
    ("6h", "Last 6 hours"),
    ("24h", "Last day"),
    ("168h", "Last week"),
    ("720h", "Last 30 days"),
];

#[derive(Deserialize, Default)]
pub struct Choice {
    lines: Option<u32>,
    #[serde(default)]
    since: String,
    #[serde(default)]
    q: String,
    problems: Option<String>,
    times: Option<String>,
    live: Option<String>,
    /// `file` downloads the log, anything else sends only its text.
    raw: Option<String>,
}

fn regex(text: &str) -> Regex {
    Regex::new(text).expect("a valid pattern")
}

/// Colours and other instructions for a terminal.
static CONTROL: LazyLock<Regex> =
    LazyLock::new(|| regex(r"\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[@-Z\\-_])"));
static LEVEL: LazyLock<Regex> = LazyLock::new(|| {
    regex(
        r#"(?i)"(?:level|severity|log\.level|loglevel)"\s*:\s*"?([a-z]+|\d{1,2})|(?:^|\s)(?:level|severity)=([a-z]+)"#,
    )
});
/// "error: none" and the like. After a colon a space may begin a sentence, as in "Error: no shop".
static HARMLESS: LazyLock<Regex> = LazyLock::new(|| {
    regex(
        r#"(?i)\b(?:errors?|err|failed|failures?)"?(?:\s*:\s*(?:none|null|nil|false|0|no|-|""|'')(?:[,;.)\]}]|$)|\s*=\s*(?:none|null|nil|false|0|no|-|""|'')(?:[\s,;.)\]}]|$))"#,
    )
});
static PROBLEM: LazyLock<Regex> = LazyLock::new(|| {
    regex(
        r"(?i)\b(?:errors?|err|[a-z]*exception|failed|failures?|fatal|panic(?:ked)?|critical|crit|emerg|warn(?:ing)?|deprecated|traceback|unhandled|refused|denied|timed out)\b",
    )
});

fn is_problem(line: &str) -> bool {
    if let Some(found) = LEVEL.captures(line) {
        let level = found.get(1).or(found.get(2)).map_or("", |m| m.as_str());
        return match level.parse::<u8>() {
            // Pino counts up from 10, syslog down to 0.
            Ok(n) if n >= 10 => n >= 40,
            Ok(n) => n <= 4,
            Err(_) => PROBLEM.is_match(level) || level.eq_ignore_ascii_case("alert"),
        };
    }
    PROBLEM.is_match(&HARMLESS.replace_all(line, " "))
}

impl Choice {
    fn lines(&self) -> u32 {
        self.lines.unwrap_or(500).clamp(1, 10_000)
    }

    fn since(&self) -> Option<&'static str> {
        let known = SPANS.iter().find(|(value, _)| *value == self.since)?;
        Some(known.0).filter(|s| !s.is_empty())
    }

    /// Options for `docker logs`, `docker service logs` and `docker compose logs`.
    pub fn options(&self) -> String {
        let mut options = format!("--tail {}", self.lines());
        if let Some(since) = self.since() {
            options += &format!(" --since {since}");
        }
        if self.times.is_some() {
            options += " --timestamps";
        }
        options
    }

    /// The command for the log of a Swarm service. Docker lists the lines container by container, so
    /// it must send the times that `in_order` sorts by.
    pub fn of_service(&self, name: &str) -> String {
        let times = self.times.is_none().then_some(" --timestamps");
        format!(
            "docker service logs --raw {}{} {} 2>&1 || true",
            self.options(),
            times.unwrap_or(""),
            quote(name)
        )
    }

    pub fn in_order(&self, text: &str) -> String {
        let time = |line: &'_ str| {
            line.split_once(' ')
                .filter(|(time, _)| time.len() >= 20 && time.as_bytes()[10] == b'T')
                .map(|(time, _)| time.to_string())
        };
        let mut lines: Vec<_> = text.lines().map(|l| (time(l), l)).collect();
        lines.sort_by(|a, b| a.0.cmp(&b.0));
        let mut sorted = String::new();
        for (time, line) in lines {
            let from = match time {
                Some(time) if self.times.is_none() => time.len() + 1,
                _ => 0,
            };
            sorted += &line[from..];
            sorted.push('\n');
        }
        self.filter(&sorted)
    }

    pub fn filter(&self, text: &str) -> String {
        let text = CONTROL.replace_all(text, "");
        let wanted = self.q.trim().to_lowercase();
        if wanted.is_empty() && self.problems.is_none() {
            return text.into_owned();
        }
        let mut found = String::new();
        for line in text.lines() {
            if line.to_lowercase().contains(&wanted)
                && (self.problems.is_none() || is_problem(line))
            {
                found += line;
                found.push('\n');
            }
        }
        found
    }

    /// The answer when only the text is wanted.
    pub fn plain(&self, name: &str, text: &str) -> Option<Response> {
        let kind = [(header::CONTENT_TYPE, "text/plain; charset=utf-8")];
        let text = text.to_string();
        let raw = self.raw.as_deref()?;
        if raw != "file" {
            return Some((kind, text).into_response());
        }
        let name: String = name
            .chars()
            .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
            .collect();
        let disposition = format!("attachment; filename=\"{name}.log\"");
        let download = [(header::CONTENT_DISPOSITION, disposition)];
        Some((kind, download, text).into_response())
    }

    /// `kept` are the parts of the address that belong to the page.
    pub fn show(&self, text: &str, kept: &[(&str, &str)]) -> Html {
        let lines = self.lines();
        html! {
            form.filter method="get" {
                @for (name, value) in kept { input type="hidden" name=(name) value=(value); }
                label { "Lines per container" select name="lines" {
                    @if !LINES.contains(&lines) { option value=(lines) selected { (lines) } }
                    @for n in LINES { option value=(n) selected[n == lines] { (n) } }
                } }
                label { "Time" select name="since" {
                    @for (value, name) in SPANS { option value=(value) selected[value == self.since().unwrap_or("")] { (name) } }
                } }
                label { "Search" input name="q" type="search" value=(self.q) autocapitalize="off"; }
                label.check { input type="checkbox" name="problems" value="yes" checked[self.problems.is_some()]; "Only errors and warnings" }
                label.check { input type="checkbox" name="times" value="yes" checked[self.times.is_some()]; "Show times" }
                label.check { input type="checkbox" name="live" value="yes" checked[self.live.is_some()]; "Keep up to date" }
                button { "Show" }
                button name="raw" value="file" { "Download" }
            }
            @if text.trim().is_empty() && self.live.is_none() { p.muted { "Nothing to show." } }
            @else { pre.log #live-log data-live[self.live.is_some()] { (text) } }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn options_hold_only_known_values() {
        let choice = |since: &str, lines| Choice {
            since: since.into(),
            lines,
            ..Default::default()
        };
        assert_eq!(choice("", None).options(), "--tail 500");
        assert_eq!(choice("1h; reboot", Some(99_999)).options(), "--tail 10000");
        assert_eq!(choice("6h", Some(0)).options(), "--tail 1 --since 6h");
    }

    #[test]
    fn sorts_the_lines_of_several_containers() {
        let log = "2026-01-01T10:00:02.000000001Z b\n2026-01-01T10:00:01.000000000Z a\nno time\n";
        assert_eq!(Choice::default().in_order(log), "no time\na\nb\n");
        let times = Choice {
            times: Some("yes".into()),
            ..Default::default()
        };
        assert!(times.in_order(log).ends_with(".000000001Z b\n"));
    }

    #[test]
    fn filters_lines() {
        let log = "\x1b[32mReady\x1b[0m\nGET /shop 200\nError: no shop\n";
        let choice = |q: &str, problems: bool| Choice {
            q: q.into(),
            problems: problems.then(|| "yes".into()),
            ..Default::default()
        };
        assert_eq!(
            choice("", false).filter(log),
            "Ready\nGET /shop 200\nError: no shop\n"
        );
        assert_eq!(
            choice("SHOP", false).filter(log),
            "GET /shop 200\nError: no shop\n"
        );
        assert_eq!(choice("", true).filter(log), "Error: no shop\n");
    }

    #[test]
    fn recognizes_problems() {
        for line in [
            r#"{"level":50,"msg":"x"}"#,
            r#"{"level":"warn"}"#,
            "level=error msg=x",
            "2026-01-01 WARNING: disk",
            "java.lang.NullPointerException: x",
            "connect ECONN: connection refused",
        ] {
            assert!(is_problem(line), "{line}");
        }
        for line in [
            r#"{"level":30,"msg":"error page served"}"#,
            "level=info msg=\"no error\"",
            "done, errors: 0",
            "failed=false ok",
            "Listening on 80",
        ] {
            assert!(!is_problem(line), "{line}");
        }
    }
}
