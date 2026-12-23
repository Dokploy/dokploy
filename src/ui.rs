use axum::http::StatusCode;
use maud::{DOCTYPE, Html, html};

use crate::access::Actor;
use crate::servers::ServerView;

fn shell(title: &str, body: Html) -> Html {
    html! {
        (DOCTYPE)
        html lang="en" {
            head {
                meta charset="utf-8";
                meta name="viewport" content="width=device-width, initial-scale=1";
                title { (title) " · OpenDeploy" }
                link rel="icon" href="/opendeploy.svg";
                link rel="stylesheet" href="/style.css";
                script src="/theme.js" {}
                script src="/app.js" type="module" {}
            }
            body { (body) }
        }
    }
}

pub fn icon(name: &str) -> Html {
    html! { svg.i aria-hidden="true" { use href=(format!("/sprite.svg#{name}")) {} } }
}

pub fn bare_page(title: &str, body: Html) -> Html {
    shell(
        title,
        html! {
            div.entry {
                aside {
                    a.brand href="/" { span.logo {} "OpenDeploy" }
                    p { "The Open Source alternative to Netlify, Vercel, Heroku." }
                }
                main { h1 { (title) } (body) }
            }
        },
    )
}

pub fn error_page(status: StatusCode, message: &str) -> Html {
    let title = status.canonical_reason().unwrap_or("Error");
    bare_page(
        title,
        html! {
            p.error.pre role="alert" { (message) }
            div.actions {
                button type="button" data-back hidden { "Go back" }
                a.button.quiet href="/" { "Go to the start page" }
            }
        },
    )
}

struct Entry {
    url: &'static str,
    icon: &'static str,
    label: &'static str,
    about: &'static str,
    shown: bool,
}

/// The two groups of the menu.
fn entries(actor: &Actor) -> [(&'static str, Vec<Entry>); 2] {
    let admin = actor.is_admin();
    let here = actor.local && admin;
    let docker = actor.local && actor.may("docker");
    let traefik = actor.local && actor.may("traefik_files");
    let servers = actor.may("docker") || actor.may("traefik_files");
    let entry = |(url, icon, label, about, shown)| Entry {
        url,
        icon,
        label,
        about,
        shown,
    };
    let home = [
        ("/home", "house", "Home", "", true),
        (
            "/projects",
            "folder",
            "Projects",
            "Create and manage your projects",
            true,
        ),
        (
            "/overview",
            "layout-grid",
            "Overview",
            "Every service, backup and domain in one list",
            true,
        ),
        (
            "/deploy",
            "plus",
            "Deploy",
            "Paste a Git address, and everything else is set up",
            actor.may("create_services"),
        ),
        (
            "/applications",
            "box",
            "Applications",
            "Deploy from Git, a Docker image or a zip file",
            true,
        ),
        (
            "/compose",
            "layers",
            "Compose",
            "Run several containers as one service",
            true,
        ),
        (
            "/databases",
            "database",
            "Databases",
            "PostgreSQL, MySQL, MariaDB, MongoDB, Redis and libSQL",
            true,
        ),
        (
            "/servers/local/monitoring",
            "chart-bar-big",
            "Monitoring",
            "",
            here,
        ),
        (
            "/schedules",
            "clock",
            "Schedules",
            "Run commands at set times",
            true,
        ),
        (
            "/backups",
            "archive",
            "Backups",
            "Save databases and volumes at set times",
            true,
        ),
        (
            "/servers/local/web/files",
            "gallery-vertical-end",
            "Traefik File System",
            "",
            traefik,
        ),
        ("/servers/local/docker", "blocks", "Docker", "", docker),
        (
            "/servers/local/web/requests",
            "forward",
            "Requests",
            "",
            here,
        ),
        (
            "/jobs",
            "rocket",
            "Activity",
            "Everything OpenDeploy has run, with its log",
            true,
        ),
    ];
    let settings = [
        ("/servers/local/web", "activity", "Web Server", "", here),
        (
            "/account",
            "user",
            "Profile",
            "Your sign-in, passkeys and API keys",
            true,
        ),
        (
            "/account/sessions",
            "smartphone",
            "Sessions",
            "Where your account is signed in",
            true,
        ),
        (
            "/servers",
            "server",
            "Remote Servers",
            "Manage every VPS of this organization over SSH",
            servers,
        ),
        (
            "/members",
            "users",
            "Users",
            "Invite people and choose what they may do",
            admin,
        ),
        (
            "/organizations",
            "building-2",
            "Organizations",
            "Keep servers and projects apart",
            true,
        ),
        (
            "/ssh-keys",
            "key-round",
            "SSH Keys",
            "Used for servers and private repositories",
            actor.may("ssh_keys"),
        ),
        (
            "/ai",
            "bot",
            "AI",
            "Assistants that explain logs and suggest services",
            admin,
        ),
        ("/tags", "tags", "Tags", "Group your projects", admin),
        (
            "/git-accounts",
            "git-branch",
            "Git",
            "Connect GitHub, GitLab, Gitea or Bitbucket",
            actor.may("git"),
        ),
        (
            "/registries",
            "package",
            "Registry",
            "Where images are pushed to and pulled from",
            admin,
        ),
        (
            "/telemetry",
            "scroll-text",
            "Logs & Metrics",
            "Send logs and metrics to other services",
            admin,
        ),
        (
            "/vaults",
            "vault",
            "Secrets",
            "Read variables from a secret manager",
            admin,
        ),
        (
            "/dns",
            "globe",
            "DNS Providers",
            "Change DNS records from here",
            admin,
        ),
        (
            "/storage",
            "hard-drive",
            "S3 Destinations",
            "Where backups are stored",
            admin,
        ),
        (
            "/certificates",
            "shield-check",
            "Certificates",
            "Use your own certificates for domains",
            admin,
        ),
        (
            "/notifications",
            "bell",
            "Notifications",
            "Get told about deployments, backups and problems",
            admin,
        ),
        ("/opendeploy-update", "download", "Updates", "", here),
    ];
    [
        ("Home", home.map(entry).into()),
        ("Settings", settings.map(entry).into()),
    ]
}

/// The address of the entry that is the longest beginning of `path`.
fn current<'a>(urls: impl Iterator<Item = &'a str>, path: &str) -> &'a str {
    let path = match path.split('/').nth(1).unwrap_or("") {
        "templates" => "/compose",
        "volume-backups" | "opendeploy-backup" => "/backups",
        _ => path,
    };
    let inside = |url: &&str| {
        path.strip_prefix(url)
            .is_some_and(|rest| rest.is_empty() || rest.starts_with('/'))
    };
    urls.filter(inside)
        .max_by_key(|url| url.len())
        .unwrap_or("")
}

pub fn page(actor: &Actor, title: &str, body: Html) -> Html {
    let body = body.into_string();
    let (lead, sections) = split(&body);
    let service = service(&actor.path);
    let own = service.is_some_and(|(_, base)| base == actor.path);
    let (new, sections): (Vec<_>, Vec<_>) = sections
        .into_iter()
        .partition(|(title, _)| !own && (title.starts_with("New ") || title.starts_with("Add ")));
    // An empty list leaves nothing to do but to create the first entry.
    let empty = !lead.contains("<table") && !lead.contains("class=\"grid") && sections.is_empty();
    // The first paragraph of a service says where it is and how it is doing.
    let (place, lead) = match lead.split_once("</p>") {
        Some((place, lead)) if own => (place, lead),
        _ => ("", lead),
    };
    let groups = entries(actor);
    let all = || groups.iter().flat_map(|g| &g.1).filter(|e| e.shown);
    let here = current(all().map(|e| e.url), &actor.path);
    let entry = all().find(|e| e.url == here);
    shell(
        title,
        html! {
            a.skip href="#main" { "Skip to the content" }
            nav #menu popover aria-label="Main" {
                a.brand href="/" { span.logo {} "OpenDeploy" }
                form.organization method="post" action="/organizations/switch" {
                    select name="id" aria-label="Active organization" data-autosubmit {
                        @for (id, name) in &actor.orgs {
                            option value=(id) selected[*id == actor.org_id] { (name) }
                        }
                    }
                    noscript { button { "Switch" } }
                }
                div.entries {
                    @for (name, entries) in &groups {
                        p { (name) }
                        @for e in entries.iter().filter(|e| e.shown) {
                            a href=(e.url) aria-current=[(e.url == here).then_some("page")] { (icon(e.icon)) (e.label) }
                        }
                    }
                }
                div.person {
                    a href="/account" title=(actor.email) { (icon("user")) span { (actor.email) } }
                    form.inline method="post" action="/logout" { button.quiet.round title="Sign out" aria-label="Sign out" { (icon("log-out")) } }
                }
            }
            div.inset {
                header.top {
                    button.quiet.round.menu type="button" popovertarget="menu" aria-label="Menu" { (icon("menu")) }
                    @if let Some(e) = entry { a.place href=(e.url) { (e.label) } }
                    form.search method="get" action="/search" role="search" {
                        (icon("search"))
                        input type="search" name="q" placeholder="Search" aria-label="Search";
                    }
                    button.quiet.round type="button" data-theme-switch aria-label="Switch between light and dark" hidden { (icon("sun")) (icon("moon")) }
                }
                main #main {
                    div.sheet {
                        div.head {
                            div {
                                h1 { @if let Some(e) = entry { (icon(e.icon)) } (title) }
                                @if own { (raw(place)) (raw("</p>")) }
                                @else if let Some(e) = entry && e.url == actor.path && !e.about.is_empty() { p.muted { (e.about) } }
                            }
                            @for (title, body) in &new {
                                details.create open[empty] {
                                    summary.button { (icon("plus")) (raw(title)) }
                                    div.card { (raw(body)) }
                                }
                            }
                        }
                        div.content {
                            @if let Some((kind, base)) = service {
                                @if own { div.lead { (raw(lead)) } }
                                (service_tabs(kind, base, &actor.path))
                                @if own { (panels(kind, &sections)) } @else { div.lead { (raw(lead)) } (cards(&sections)) }
                            } @else {
                                div.lead { (raw(lead)) }
                                (cards(&sections))
                            }
                        }
                    }
                }
            }
        },
    )
}

fn raw(text: &str) -> Html {
    Html::from_already_escaped(text.into())
}

type Section<'a> = (&'a str, &'a str);

/// Cuts a page before each heading that is not inside another block: what comes before the first
/// one, then the title and the content of each section.
fn split(body: &str) -> (&str, Vec<Section<'_>>) {
    const BLOCKS: [&str; 9] = [
        "div", "form", "details", "section", "fieldset", "figure", "table", "ul", "nav",
    ];
    let (mut depth, mut at, mut starts) = (0, 0, Vec::new());
    while let Some(i) = body[at..].find('<').map(|i| i + at) {
        let tag = &body[i + 1..];
        let (closing, tag) = match tag.strip_prefix('/') {
            Some(tag) => (true, tag),
            None => (false, tag),
        };
        let name = &tag[..tag
            .find(|c: char| !c.is_ascii_alphanumeric())
            .unwrap_or(tag.len())];
        if BLOCKS.contains(&name) {
            depth += if closing { -1 } else { 1 };
        } else if depth == 0 && !closing && name == "h2" {
            starts.push(i);
        }
        at = i + 1;
    }
    let ends = starts.iter().skip(1).copied().chain([body.len()]);
    let sections = starts.iter().zip(ends).filter_map(|(&start, end)| {
        let (title, content) = body[start..end].split_once("</h2>")?;
        Some((title.split_once('>')?.1, content))
    });
    let lead = &body[..starts.first().copied().unwrap_or(body.len())];
    (lead, sections.collect())
}

fn cards(sections: &[Section]) -> Html {
    html! {
        @for (title, body) in sections {
            section.card.dangerous[title.starts_with("Delete") || *title == "Start again empty"] {
                h2 { (raw(title)) }
                (raw(body))
            }
        }
    }
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum Service {
    Application,
    Compose,
    Database,
}

/// The kind and the main address of the service that a page belongs to.
fn service(path: &str) -> Option<(Service, &str)> {
    let mut parts = path.split('/').skip(1);
    let (kind, depth) = match parts.next()? {
        "applications" => (Service::Application, 3),
        "compose" => (Service::Compose, 3),
        "databases" => (Service::Database, 4),
        _ => return None,
    };
    let end = path.match_indices('/').nth(depth - 1).map(|(i, _)| i);
    if path.split('/').count() < depth {
        return None;
    }
    Some((kind, &path[..end.unwrap_or(path.len())]))
}

/// Tabs with an address that begins with a slash are pages of their own.
fn tabs_of(kind: Service) -> &'static [(&'static str, &'static str)] {
    match kind {
        Service::Application => &[
            ("general", "General"),
            ("environment", "Environment"),
            ("/domains", "Domains"),
            ("deployments", "Deployments"),
            ("/logs", "Logs"),
            ("/monitoring", "Monitoring"),
            ("advanced", "Advanced"),
        ],
        Service::Compose => &[
            ("general", "General"),
            ("environment", "Environment"),
            ("domains", "Domains"),
            ("deployments", "Deployments"),
            ("/logs", "Logs"),
            ("/monitoring", "Monitoring"),
            ("advanced", "Advanced"),
        ],
        Service::Database => &[
            ("general", "General"),
            ("environment", "Environment"),
            ("/logs", "Logs"),
            ("/monitoring", "Monitoring"),
            ("advanced", "Advanced"),
        ],
    }
}

fn tab_of(title: &str) -> &'static str {
    match title {
        "Source" | "Build" | "Automatic deployment" | "Connection" | "Outside access" => "general",
        "Deployments" => "deployments",
        "Environment variables" => "environment",
        "Domains" => "domains",
        _ => "advanced",
    }
}

fn service_tabs(kind: Service, base: &str, path: &str) -> Html {
    let first = path == base;
    html! {
        nav.tabs aria-label="Service" {
            @for (i, (tab, label)) in tabs_of(kind).iter().enumerate() {
                @if tab.starts_with('/') {
                    a href=(format!("{base}{tab}")) aria-current=[(path[base.len()..] == **tab).then_some("page")] { (label) }
                } @else {
                    a href=(format!("{base}#{tab}")) data-tab=[first.then_some(tab)] aria-current=[(first && i == 0).then_some("page")] { (label) }
                }
            }
        }
    }
}

fn panels(kind: Service, sections: &[Section]) -> Html {
    let tabs = tabs_of(kind).iter().filter(|t| !t.0.starts_with('/'));
    html! {
        @for (i, (tab, _)) in tabs.enumerate() {
            div.panel.on[i == 0] id=(format!("tab-{tab}")) {
                @let own: Vec<_> = sections.iter().copied().filter(|s| tab_of(s.0) == *tab).collect();
                (cards(&own))
            }
        }
    }
}

pub fn server_page(actor: &Actor, server: &ServerView, tab: &str, body: Html) -> Html {
    let base = format!("/servers/{}", server.id);
    page(
        actor,
        &server.name,
        html! {
            p.muted { (server.address) }
            @if server.watched {
                p { span class="badge busy" { "Monitor only" } " OpenDeploy shows this server and changes nothing on it. " a href=(format!("{base}/settings")) { "Allow changes" } }
            }
            nav.tabs {
                @for (path, label) in [
                    ("", "Overview"), ("/monitoring", "Monitoring"), ("/packages", "Updates and packages"), ("/firewall", "Firewall"), ("/security", "Security"), ("/health", "Health"),
                    ("/services", "Services"), ("/docker", "Docker"), ("/networks", "Networks"), ("/nodes", "Swarm"), ("/web", "Web server"), ("/files", "Files"), ("/terminal", "Terminal"), ("/command", "Command"),
                ].into_iter().filter(|(path, _)| !server.watched || !matches!(*path, "/terminal" | "/command")).filter(|(_, label)| actor.is_admin() || (*label == "Docker" && actor.may("docker"))) {
                    a href=(format!("{base}{path}")) aria-current=[(tab == label).then_some("page")] { (label) }
                }
                @if !actor.is_admin() && actor.may("traefik_files") {
                    a href=(format!("{base}/web/files")) aria-current=[(tab == "Web server").then_some("page")] { "Web server" }
                }
                @if server.id != "local" && actor.is_admin() {
                    a href=(format!("{base}/settings")) aria-current=[(tab == "Settings").then_some("page")] { "Settings" }
                }
            }
            (body)
        },
    )
}

pub fn table(head: &[&str], rows: Html) -> Html {
    html! {
        div.scroll {
            table {
                thead { tr { @for h in head { th { (h) } } } }
                tbody { (rows) }
            }
        }
    }
}

/// The state of a container, where running is what it should do.
pub fn state(state: &str) -> Html {
    let class = match state {
        "running" => "good",
        "restarting" => "busy",
        "exited" | "dead" => "bad",
        _ => "plain",
    };
    html! { @if !state.is_empty() { span class=(format!("badge {class}")) { (state) } } }
}

pub fn badge(status: &str) -> Html {
    let class = match status {
        "done" | "active" => "good",
        "running" => "busy",
        "error" | "failed" | "interrupted" => "bad",
        _ => "plain",
    };
    html! { @if !status.is_empty() { span class=(format!("badge {class}")) { (status) } } }
}

/// A one-button form. `confirm` asks before sending; `fields` become hidden inputs.
pub fn action(url: &str, label: &str, confirm: Option<&str>, fields: &[(&str, &str)]) -> Html {
    let harmless = [
        "Restart", "Redeploy", "Start", "Go back", "Update", "Enable", "Turn on",
    ];
    let danger = confirm.is_some() && !harmless.iter().any(|w| label.starts_with(w));
    html! {
        form.inline method="post" action=(url) data-confirm=[confirm] {
            @for (name, value) in fields { input type="hidden" name=(name) value=(value); }
            button.quiet.danger[danger] { (label) }
        }
    }
}

/// The one button on a page that does its main work.
pub fn main_action(url: &str, label: &str, confirm: Option<&str>) -> Html {
    html! {
        form.inline method="post" action=(url) data-confirm=[confirm] { button { (label) } }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pages_are_cut_at_their_own_headings() {
        let body = html! {
            p { "lead" }
            h2 { "One & two" }
            form { h2 { "inside" } input name="x"; textarea { "<h2>typed</h2>" } }
            h2 { "Three" }
            br;
        };
        let body = body.into_string();
        let (lead, sections) = split(&body);
        assert_eq!(lead, "<p>lead</p>");
        assert_eq!(sections[0].0, "One &amp; two");
        assert!(sections[0].1.ends_with("</form>"));
        assert_eq!(sections[1], ("Three", "<br>"));
        assert_eq!(sections.len(), 2);
        assert_eq!(split("plain"), ("plain", vec![]));
    }

    #[test]
    fn a_service_owns_the_pages_below_it() {
        let app = Some((Service::Application, "/applications/a1"));
        assert_eq!(service("/applications/a1"), app);
        assert_eq!(service("/applications/a1/logs"), app);
        assert_eq!(service("/applications"), None);
        let db = Some((Service::Database, "/databases/redis/r1"));
        assert_eq!(service("/databases/redis/r1/mounts/m"), db);
        assert_eq!(service("/databases/redis"), None);
    }

    #[test]
    fn the_menu_marks_one_entry() {
        let entries = [
            "/servers",
            "/servers/local/web",
            "/servers/local/web/files",
            "/compose",
        ];
        let current = |path| current(entries.into_iter(), path);
        assert_eq!(current("/servers/x/web"), "/servers");
        assert_eq!(
            current("/servers/local/web/files"),
            "/servers/local/web/files"
        );
        assert_eq!(current("/servers/local/website"), "/servers");
        assert_eq!(current("/templates/1"), "/compose");
        assert_eq!(current("/other"), "");
    }
}
