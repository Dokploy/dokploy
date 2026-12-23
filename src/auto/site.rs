//! The nginx settings of a finished static site, with the rules it brings for Netlify or Vercel.

use regex::Regex;
use serde_json::Value;

use super::files::Files;

#[derive(Debug, PartialEq)]
struct Rule {
    from: String,
    to: String,
    status: u16,
}

#[derive(Default)]
pub struct Site {
    /// Unknown addresses show the start page, which is what the router of a single-page app expects.
    pub spa: bool,
    rules: Vec<Rule>,
    headers: Vec<(String, String)>,
    pub skipped: usize,
}

fn is_plain(text: &str) -> bool {
    !text.is_empty()
        && text
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "/._~%:*?=&#-+@".contains(c))
}

impl Site {
    pub fn read(f: &Files, spa: bool) -> Self {
        let mut site = Self {
            spa,
            ..Self::default()
        };
        for name in ["_redirects", "public/_redirects", "static/_redirects"] {
            for line in f.text(name).lines() {
                let line = line.split('#').next().unwrap_or("");
                let mut parts = line.split_whitespace();
                if let (Some(from), Some(to)) = (parts.next(), parts.next()) {
                    let status = parts
                        .next()
                        .map(|s| s.trim_end_matches('!'))
                        .map_or(Some(301), |s| s.parse().ok());
                    // What follows are conditions, such as a country.
                    site.add(from, to, status.filter(|_| parts.next().is_none()));
                }
            }
        }
        let netlify: toml::Table = toml::from_str(f.text("netlify.toml")).unwrap_or_default();
        for r in netlify
            .get("redirects")
            .and_then(|r| r.as_array())
            .into_iter()
            .flatten()
        {
            let text = |key: &str| r.get(key).and_then(|v| v.as_str()).unwrap_or("");
            let status = r.get("status").and_then(|s| s.as_integer()).unwrap_or(301);
            let status = u16::try_from(status)
                .ok()
                .filter(|_| r.get("conditions").is_none());
            site.add(text("from"), text("to"), status);
        }
        let vercel = f.json("vercel.json");
        let list = |key: &str| vercel[key].as_array().cloned().unwrap_or_default();
        for r in list("redirects") {
            let status = r["statusCode"]
                .as_u64()
                .and_then(|s| u16::try_from(s).ok())
                .unwrap_or(if r["permanent"] == false { 302 } else { 301 });
            site.vercel(&r, status);
        }
        for r in list("rewrites") {
            site.vercel(&r, 200);
        }
        site.read_headers(f);
        site
    }

    fn vercel(&mut self, r: &Value, status: u16) {
        let any = Regex::new(r"\((?:\.\*|\?!\S*\)\.\*|/\.\*)\)|:[A-Za-z]+\*|/?\$1").unwrap();
        let text = |key: &str| r[key].as_str().unwrap_or("").to_string();
        let from = any.replace(&text("source"), "*").into_owned();
        let to = text("destination");
        let to = any.replace(&to, "/:splat").replace("//:splat", "/:splat");
        let conditions = r["has"].is_array() || r["missing"].is_array();
        self.add(&from, &to, (!conditions).then_some(status));
    }

    fn add(&mut self, from: &str, to: &str, status: Option<u16>) {
        let from = match from.strip_prefix("/*") {
            Some("") => "/*",
            _ => from,
        };
        let Some(status) =
            status.filter(|_| from.starts_with('/') && is_plain(from) && is_plain(to))
        else {
            self.skipped += 1;
            return;
        };
        if status == 200 && from == "/*" && matches!(to, "/index.html" | "/" | "/index") {
            self.spa = true;
            return;
        }
        self.rules.push(Rule {
            from: from.into(),
            to: to.into(),
            status,
        });
    }

    fn read_headers(&mut self, f: &Files) {
        for name in ["_headers", "public/_headers", "static/_headers"] {
            let mut everywhere = false;
            for line in f.text(name).lines().filter(|l| !l.trim().is_empty()) {
                if !line.starts_with([' ', '\t']) {
                    everywhere = line.trim() == "/*";
                } else if let Some((key, value)) = line.trim().split_once(':')
                    && everywhere
                {
                    self.header(key, value);
                }
            }
        }
        for h in f.json("vercel.json")["headers"]
            .as_array()
            .into_iter()
            .flatten()
        {
            if matches!(h["source"].as_str(), Some("/(.*)" | "/:path*")) {
                for h in h["headers"].as_array().into_iter().flatten() {
                    let text = |key: &str| h[key].as_str().unwrap_or("");
                    self.header(text("key"), text("value"));
                }
            }
        }
    }

    fn header(&mut self, key: &str, value: &str) {
        let (key, value) = (key.trim(), value.trim());
        let name = !key.is_empty() && key.chars().all(|c| c.is_ascii_alphanumeric() || c == '-');
        if name
            && !value.is_empty()
            && !value.contains(['"', '\\', '$'])
            && !value.chars().any(char::is_control)
        {
            self.headers.push((key.into(), value.into()));
        }
    }

    pub fn nginx(&self, port: u16) -> String {
        let mut own = self.headers.clone();
        for (key, value) in [
            ("X-Content-Type-Options", "nosniff"),
            ("Referrer-Policy", "strict-origin-when-cross-origin"),
        ] {
            if !own.iter().any(|(k, _)| k.eq_ignore_ascii_case(key)) {
                own.push((key.into(), value.into()));
            }
        }
        let headers: String = own
            .iter()
            .map(|(k, v)| format!("  add_header {k} \"{v}\" always;\n"))
            .collect();
        let rules: String = self.rules.iter().map(location).collect();
        let last = if self.spa { "/index.html" } else { "=404" };
        format!(
            "server {{
  listen {port};
  root /site;
  server_tokens off;
  absolute_redirect off;
  gzip on;
  gzip_vary on;
  gzip_min_length 1024;
  gzip_types text/css text/plain text/xml application/javascript application/json application/manifest+json application/xml application/wasm image/svg+xml;
{headers}  error_page 404 /404.html;
{rules}  location ~ /\\.(?!well-known) {{ return 404; }}
  location ~ ^/(_astro|_next/static|_nuxt|_app/immutable|assets|static/(js|css|media))/ {{ expires 1y; try_files $uri =404; }}
  location / {{ expires -1; try_files $uri $uri.html $uri/index.html {last}; }}
}}
"
        )
    }
}

fn location(rule: &Rule) -> String {
    let named = Regex::new(r":([A-Za-z][A-Za-z0-9]*)").unwrap();
    let mut names = Vec::new();
    let mut pattern = String::new();
    for (i, part) in rule.from.split('/').enumerate() {
        if i > 0 && part != "*" {
            pattern.push('/');
        }
        if part == "*" {
            names.push("splat".to_string());
            pattern += "(?:/(.*))?";
        } else if let Some(name) = part.strip_prefix(':') {
            names.push(name.into());
            pattern += "([^/]+)";
        } else {
            pattern += &regex::escape(part);
        }
    }
    let to = named.replace_all(&rule.to, |c: &regex::Captures| {
        match names.iter().position(|n| *n == c[1]) {
            Some(i) => format!("${}", i + 1),
            None => c[0].to_string(),
        }
    });
    let away = to.starts_with("https://") || to.starts_with("http://");
    let action = match (rule.status, away) {
        (200, true) => {
            let host = to
                .split('/')
                .nth(2)
                .unwrap_or("")
                .split(':')
                .next()
                .unwrap_or("");
            format!(
                "resolver 127.0.0.11; proxy_ssl_server_name on; proxy_set_header Host {host}; proxy_pass {to}$is_args$args;"
            )
        }
        (200, false) => format!(
            "rewrite ^{pattern}$ {to} break; try_files $uri $uri.html $uri/index.html =404;"
        ),
        (404 | 410, _) => format!("return {};", rule.status),
        (status @ (301 | 302 | 303 | 307 | 308), _) => format!("return {status} {to};"),
        _ => return String::new(),
    };
    format!("  location ~ ^{pattern}$ {{ {action} }}\n")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rules_of_netlify_and_vercel() {
        let f = Files::of(&[
            (
                "public/_redirects",
                "# x\n/old /new\n/blog/* /news/:splat 302\n/u/:id /user/:id 301\n/api/* https://api.example.com/v1/:splat 200\n/de/* /x 302 Country=de\n/* /index.html 200\n",
            ),
            (
                "public/_headers",
                "/*\n  X-Frame-Options: DENY\n/a\n  X-No: 1\n",
            ),
            (
                "vercel.json",
                r#"{"rewrites":[{"source":"/files/(.*)","destination":"/data/$1"}],"redirects":[{"source":"/home","destination":"/","permanent":false}]}"#,
            ),
        ]);
        let site = Site::read(&f, false);
        assert!(site.spa);
        assert_eq!(site.skipped, 1);
        let text = site.nginx(3000);
        for line in [
            "location ~ ^/old$ { return 301 /new; }",
            "location ~ ^/blog(?:/(.*))?$ { return 302 /news/$1; }",
            "location ~ ^/u/([^/]+)$ { return 301 /user/$1; }",
            "proxy_pass https://api.example.com/v1/$1$is_args$args;",
            "location ~ ^/home$ { return 302 /; }",
            "rewrite ^/files(?:/(.*))?$ /data/$1 break;",
            "add_header X-Frame-Options \"DENY\" always;",
            "try_files $uri $uri.html $uri/index.html /index.html;",
        ] {
            assert!(text.contains(line), "{line}\n{text}");
        }
        assert!(!text.contains("X-No"));
    }

    #[test]
    fn nothing_escapes_into_the_settings() {
        let f = Files::of(&[
            ("_redirects", "/a;} /b\n/a /b;return\n/a{ /b\n"),
            ("_headers", "/*\n  X-A: a\"; return 200 \"\n"),
        ]);
        let site = Site::read(&f, false);
        assert_eq!(
            (site.rules.len(), site.headers.len(), site.skipped),
            (0, 0, 3)
        );
    }
}
