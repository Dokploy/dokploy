use axum::http::StatusCode;
use maud::{DOCTYPE, Html, html};

use crate::auth::Admin;
use crate::servers::ServerView;

fn shell(title: &str, body: Html) -> Html {
    html! {
        (DOCTYPE)
        html lang="en" {
            head {
                meta charset="utf-8";
                meta name="viewport" content="width=device-width, initial-scale=1";
                title { (title) " · Dokploy" }
                link rel="stylesheet" href="/style.css";
                script src="/app.js" defer {}
            }
            body { (body) }
        }
    }
}

pub fn bare_page(title: &str, body: Html) -> Html {
    shell(title, html! { main.narrow { h1 { (title) } (body) } })
}

pub fn error_page(status: StatusCode, message: &str) -> Html {
    let title = status.canonical_reason().unwrap_or("Error");
    bare_page(
        title,
        html! {
            p.error.pre role="alert" { (message) }
            p { a href="/servers" { "Go to servers" } }
        },
    )
}

pub fn page(admin: &Admin, title: &str, body: Html) -> Html {
    shell(
        title,
        html! {
            header.top {
                strong { "Dokploy" }
                nav {
                    a href="/servers" { "Servers" }
                    a href="/projects" { "Projects" }
                    a href="/applications" { "Applications" }
                    a href="/compose" { "Compose" }
                    a href="/databases" { "Databases" }
                    a href="/backups" { "Backups" }
                    a href="/schedules" { "Schedules" }
                    a href="/certificates" { "Certificates" }
                    a href="/ssh-keys" { "SSH keys" }
                    a href="/organizations" { "Organizations" }
                    a href="/jobs" { "Activity" }
                }
                form.inline method="post" action="/organizations/switch" {
                    select name="id" aria-label="Active organization" data-autosubmit {
                        @for (id, name) in &admin.orgs {
                            option value=(id) selected[*id == admin.org_id] { (name) }
                        }
                    }
                    noscript { button { "Switch" } }
                }
                form.inline method="post" action="/logout" { button.quiet { "Sign out" } }
            }
            main { h1 { (title) } (body) }
        },
    )
}

pub fn server_page(admin: &Admin, server: &ServerView, tab: &str, body: Html) -> Html {
    let base = format!("/servers/{}", server.id);
    page(
        admin,
        &server.name,
        html! {
            p.muted { (server.address) }
            nav.tabs {
                @for (path, label) in [
                    ("", "Overview"), ("/packages", "Updates and packages"), ("/firewall", "Firewall"),
                    ("/services", "Services"), ("/docker", "Docker"), ("/web", "Web server"), ("/files", "Files"), ("/terminal", "Terminal"), ("/command", "Command"),
                ] {
                    a href=(format!("{base}{path}")) aria-current=[(tab == label).then_some("page")] { (label) }
                }
                @if server.id != "local" {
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

pub fn badge(status: &str) -> Html {
    let class = match status {
        "done" | "active" | "running" => "good",
        "error" | "failed" | "interrupted" => "bad",
        _ => "plain",
    };
    html! { span class=(format!("badge {class}")) { (status) } }
}

/// A one-button form. `confirm` asks before sending; `fields` become hidden inputs.
pub fn action(url: &str, label: &str, confirm: Option<&str>, fields: &[(&str, &str)]) -> Html {
    html! {
        form.inline method="post" action=(url) data-confirm=[confirm] {
            @for (name, value) in fields { input type="hidden" name=(name) value=(value); }
            button.quiet.danger[confirm.is_some()] { (label) }
        }
    }
}
