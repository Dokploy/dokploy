//! Messages to chat, mail and push services when something happens.

use std::collections::BTreeMap;
use std::sync::LazyLock;
use std::time::Duration;

use anyhow::Context;
use axum::Form;
use axum::extract::{Path, State};
use axum::response::Redirect;
use chrono::{SecondsFormat, Utc};
use lettre::message::{Mailbox, MultiPart};
use lettre::transport::smtp::authentication::Credentials;
use lettre::transport::smtp::client::{Tls, TlsParameters};
use lettre::{AsyncSmtpTransport, AsyncTransport, Message as Mail, Tokio1Executor};
use maud::{Html, html};
use reqwest::header::{HeaderName, HeaderValue};
use serde_json::{Map, Value, json};
use sqlx::{AssertSqlSafe, Row};

use crate::access::Actor;
use crate::error::{AppError, AppResult, bad};
use crate::orgs::clean_name;
use crate::runs::SERVICES;
use crate::util::{now_iso, random};
use crate::{App, jobs, ui};

static HTTP: LazyLock<reqwest::Client> = LazyLock::new(|| {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(20))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .expect("the HTTP client can be built")
});

#[derive(Clone, Copy, PartialEq)]
pub enum Event {
    Deploy,
    BuildError,
    DatabaseBackup,
    SelfBackup,
    VolumeBackup,
    Threshold,
    Cleanup,
    Restart,
}

/// Each event with its database column and the text shown for it.
const EVENTS: [(Event, &str, &str); 8] = [
    (Event::Deploy, "appDeploy", "A deployment succeeded"),
    (Event::BuildError, "appBuildError", "A deployment failed"),
    (
        Event::DatabaseBackup,
        "databaseBackup",
        "A database backup finished or failed",
    ),
    (
        Event::SelfBackup,
        "dokployBackup",
        "A backup of OpenDeploy itself finished or failed",
    ),
    (
        Event::VolumeBackup,
        "volumeBackup",
        "A volume backup finished or failed",
    ),
    (
        Event::Threshold,
        "serverThreshold",
        "A server is overloaded or cannot be reached",
    ),
    (
        Event::Cleanup,
        "dockerCleanup",
        "The nightly Docker clean-up ran",
    ),
    (Event::Restart, "dokployRestart", "OpenDeploy started"),
];

#[derive(Clone)]
pub struct Message {
    pub title: String,
    pub good: bool,
    /// What the message is about, as the label, the name in custom webhooks, and the value.
    pub facts: Vec<(&'static str, &'static str, String)>,
    pub detail: String,
    pub kind: &'static str,
    /// A path in this OpenDeploy, which becomes a link once OpenDeploy has a domain.
    pub path: String,
    pub link: Option<String>,
}

#[derive(Clone, Copy, PartialEq)]
enum Kind {
    Text,
    Optional,
    Secret,
    OptionalSecret,
    Url,
    Mails,
    Headers,
    Number(i64, i64, i64),
}

struct Channel {
    /// The value of `notificationType` and the name of the table with the settings.
    name: &'static str,
    label: &'static str,
    fields: &'static [(&'static str, &'static str, Kind)],
}

use Kind::*;

const CHANNELS: [Channel; 12] = [
    Channel {
        name: "email",
        label: "Email (SMTP)",
        fields: &[
            ("smtpServer", "SMTP server", Text),
            (
                "smtpPort",
                "Port (587 with STARTTLS, 465 with TLS)",
                Number(1, 65535, 587),
            ),
            ("username", "User", Optional),
            ("password", "Password", OptionalSecret),
            ("fromAddress", "From", Text),
            ("toAddress", "To, one address per line", Mails),
        ],
    },
    Channel {
        name: "telegram",
        label: "Telegram",
        fields: &[
            ("botToken", "Bot token", Secret),
            ("chatId", "Chat ID", Text),
            (
                "messageThreadId",
                "Topic ID, for groups with topics",
                Optional,
            ),
        ],
    },
    Channel {
        name: "discord",
        label: "Discord",
        fields: &[("webhookUrl", "Webhook address", Url)],
    },
    Channel {
        name: "slack",
        label: "Slack",
        fields: &[
            ("webhookUrl", "Webhook address", Url),
            ("channel", "Channel", Optional),
        ],
    },
    Channel {
        name: "teams",
        label: "Microsoft Teams",
        fields: &[("webhookUrl", "Webhook address", Url)],
    },
    Channel {
        name: "mattermost",
        label: "Mattermost",
        fields: &[
            ("webhookUrl", "Webhook address", Url),
            ("channel", "Channel", Optional),
            ("username", "Shown sender", Optional),
        ],
    },
    Channel {
        name: "lark",
        label: "Lark",
        fields: &[("webhookUrl", "Webhook address", Url)],
    },
    Channel {
        name: "gotify",
        label: "Gotify",
        fields: &[
            ("serverUrl", "Server address", Url),
            ("appToken", "App token", Secret),
            ("priority", "Priority", Number(0, 10, 5)),
        ],
    },
    Channel {
        name: "ntfy",
        label: "ntfy",
        fields: &[
            ("serverUrl", "Server address", Url),
            ("topic", "Topic", Text),
            ("accessToken", "Access token", OptionalSecret),
            ("priority", "Priority", Number(1, 5, 3)),
        ],
    },
    Channel {
        name: "pushover",
        label: "Pushover",
        fields: &[
            ("userKey", "User key", Secret),
            ("apiToken", "API token", Secret),
            (
                "priority",
                "Priority (2 repeats until confirmed)",
                Number(-2, 2, 0),
            ),
            (
                "retry",
                "Repeat every (seconds), for priority 2",
                Number(30, 10800, 60),
            ),
            (
                "expire",
                "Stop after (seconds), for priority 2",
                Number(30, 10800, 3600),
            ),
        ],
    },
    Channel {
        name: "resend",
        label: "Resend",
        fields: &[
            ("apiKey", "API key", Secret),
            ("fromAddress", "From", Text),
            ("toAddress", "To, one address per line", Mails),
        ],
    },
    Channel {
        name: "custom",
        label: "Custom webhook",
        fields: &[
            ("endpoint", "Address", Url),
            (
                "headers",
                "Headers, one per line, such as X-Token: abc",
                Headers,
            ),
        ],
    },
];

fn channel(name: &str) -> AppResult<&'static Channel> {
    CHANNELS
        .iter()
        .find(|c| c.name == name)
        .ok_or(AppError::NotFound)
}

fn cut(text: &str, max: usize) -> String {
    if text.chars().count() <= max {
        return text.into();
    }
    text.chars().take(max - 1).chain(['…']).collect()
}

fn escape(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}

impl Message {
    fn plain(&self, max: usize) -> String {
        let mut text = String::new();
        for (label, _, value) in &self.facts {
            text += &format!("{label}: {value}\n");
        }
        if let Some(link) = &self.link {
            text += &format!("{link}\n");
        }
        if !self.detail.is_empty() {
            text += &format!("\n{}", self.detail);
        }
        cut(text.trim_end(), max)
    }

    fn html(&self) -> String {
        html! {
            h2 { (self.title) }
            table { @for (label, _, value) in &self.facts { tr { td { strong { (label) } } td { (value) } } } }
            @if !self.detail.is_empty() { pre { (self.detail) } }
            @if let Some(link) = &self.link { p { a href=(link) { "Open in OpenDeploy" } } }
        }
        .into_string()
    }
}

struct Call {
    url: String,
    headers: Vec<(String, String)>,
    body: Value,
    form: bool,
}

/// The HTTP request that delivers a message. `s` holds the saved settings of the channel.
fn call(name: &str, s: &Value, m: &Message) -> Option<Call> {
    let text = |key: &str| s[key].as_str().unwrap_or("").trim();
    let color = if m.good { "#0b8a5f" } else { "#c62828" };
    let mut headers = Vec::new();
    let mut form = false;
    let mut url = text("webhookUrl").to_string();
    let facts = |f: fn(&str, &str) -> Value| -> Vec<Value> {
        m.facts
            .iter()
            .map(|(l, _, v)| f(l, &cut(v, 1000)))
            .collect()
    };
    let body = match name {
        "discord" => {
            let mut embed = json!({
                "title": cut(&m.title, 250),
                "color": u32::from_str_radix(&color[1..], 16).unwrap_or(0),
                "fields": facts(|l, v| json!({"name": l, "value": v, "inline": true})),
                "timestamp": Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true),
                "footer": {"text": "OpenDeploy"},
            });
            if !m.detail.is_empty() {
                embed["description"] =
                    format!("```\n{}\n```", cut(&m.detail.replace("```", "'''"), 3500)).into();
            }
            if let Some(link) = &m.link {
                embed["url"] = link.as_str().into();
            }
            // Without this, names such as @everyone in a message would alert the whole server.
            json!({"embeds": [embed], "allowed_mentions": {"parse": []}})
        }
        "slack" => {
            let mut attachment = json!({
                "color": color,
                "title": escape(&m.title),
                "fallback": escape(&m.title),
                "fields": facts(|l, v| json!({"title": l, "value": escape(v), "short": true})),
            });
            if !m.detail.is_empty() {
                attachment["text"] = format!("```{}```", escape(&cut(&m.detail, 3000))).into();
                attachment["mrkdwn_in"] = json!(["text"]);
            }
            if let Some(link) = &m.link {
                attachment["title_link"] = link.as_str().into();
            }
            let mut body = json!({"attachments": [attachment]});
            if !text("channel").is_empty() {
                body["channel"] = text("channel").into();
            }
            body
        }
        "mattermost" => {
            let mut body = json!({"text": format!("**{}**\n```\n{}\n```", m.title, m.plain(3000).replace("```", "'''"))});
            if let Some(link) = &m.link {
                body["text"] = format!(
                    "{}\n[Open in OpenDeploy]({link})",
                    body["text"].as_str().unwrap_or("")
                )
                .into();
            }
            if !text("channel").is_empty() {
                body["channel"] = text("channel").trim_start_matches('#').into();
            }
            body["username"] = match text("username") {
                "" => "OpenDeploy",
                name => name,
            }
            .into();
            body
        }
        "teams" => {
            let mut card = json!({
                "type": "AdaptiveCard",
                "$schema": "http://adaptivecards.io/schemas/adaptive-card.json",
                "version": "1.4",
                "body": [
                    {"type": "TextBlock", "text": m.title, "size": "Medium", "weight": "Bolder", "wrap": true},
                    {"type": "FactSet", "facts": facts(|l, v| json!({"title": l, "value": v}))},
                ],
            });
            if !m.detail.is_empty() {
                let block = json!({"type": "TextBlock", "text": cut(&m.detail, 3000), "wrap": true, "fontType": "Monospace"});
                card["body"].as_array_mut()?.push(block);
            }
            if let Some(link) = &m.link {
                card["actions"] =
                    json!([{"type": "Action.OpenUrl", "title": "Open in OpenDeploy", "url": link}]);
            }
            json!({"type": "message", "attachments": [{"contentType": "application/vnd.microsoft.card.adaptive", "content": card}]})
        }
        "lark" => {
            let mut elements = vec![
                json!({"tag": "div", "text": {"tag": "plain_text", "content": m.plain(3000)}}),
            ];
            if let Some(link) = &m.link {
                elements.push(json!({"tag": "action", "actions": [
                    {"tag": "button", "text": {"tag": "plain_text", "content": "Open in OpenDeploy"}, "url": link, "type": "primary"}]}));
            }
            json!({"msg_type": "interactive", "card": {
                "header": {"title": {"tag": "plain_text", "content": m.title}, "template": if m.good { "green" } else { "red" }},
                "elements": elements,
            }})
        }
        "telegram" => {
            url = format!(
                "https://api.telegram.org/bot{}/sendMessage",
                text("botToken")
            );
            let mut lines = format!("<b>{}</b>\n\n", escape(&m.title));
            for (label, _, value) in &m.facts {
                lines += &format!("<b>{label}:</b> {}\n", escape(&cut(value, 200)));
            }
            if !m.detail.is_empty() {
                lines += &format!("\n<pre>{}</pre>", escape(&cut(&m.detail, 2500)));
            }
            let mut body = json!({
                "chat_id": text("chatId"),
                "text": lines,
                "parse_mode": "HTML",
                "disable_web_page_preview": true,
            });
            if !text("messageThreadId").is_empty() {
                body["message_thread_id"] = text("messageThreadId").into();
            }
            if let Some(link) = &m.link {
                body["reply_markup"] =
                    json!({"inline_keyboard": [[{"text": "Open in OpenDeploy", "url": link}]]});
            }
            body
        }
        "gotify" => {
            url = format!("{}/message", text("serverUrl").trim_end_matches('/'));
            headers.push(("X-Gotify-Key".into(), text("appToken").into()));
            json!({"title": m.title, "message": m.plain(4000), "priority": s["priority"],
                "extras": {"client::display": {"contentType": "text/plain"}}})
        }
        "ntfy" => {
            url = text("serverUrl").to_string();
            if !text("accessToken").is_empty() {
                headers.push((
                    "Authorization".into(),
                    format!("Bearer {}", text("accessToken")),
                ));
            }
            let mut body = json!({"topic": text("topic"), "title": m.title, "message": m.plain(3500),
                "priority": s["priority"], "tags": [if m.good { "white_check_mark" } else { "warning" }]});
            if let Some(link) = &m.link {
                body["click"] = link.as_str().into();
            }
            body
        }
        "pushover" => {
            url = "https://api.pushover.net/1/messages.json".into();
            form = true;
            let mut body = json!({"token": text("apiToken"), "user": text("userKey"), "title": cut(&m.title, 250),
                "message": m.plain(1000), "priority": s["priority"]});
            if s["priority"] == 2 {
                body["retry"] = s["retry"].as_i64().unwrap_or(60).into();
                body["expire"] = s["expire"].as_i64().unwrap_or(3600).into();
            }
            body
        }
        "resend" => {
            url = "https://api.resend.com/emails".into();
            headers.push(("Authorization".into(), format!("Bearer {}", text("apiKey"))));
            json!({"from": text("fromAddress"), "to": s["toAddress"], "subject": m.title, "html": m.html(), "text": m.plain(50_000)})
        }
        "custom" => {
            url = text("endpoint").to_string();
            for (name, value) in s["headers"].as_object().into_iter().flatten() {
                headers.push((name.clone(), value.as_str().unwrap_or("").into()));
            }
            let mut body = json!({
                "title": m.title,
                "message": m.plain(50_000),
                "timestamp": Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true),
                "status": if m.good { "success" } else { "error" },
                "type": m.kind,
            });
            for (_, key, value) in &m.facts {
                body[*key] = value.as_str().into();
            }
            if !m.good && !m.detail.is_empty() {
                body["errorMessage"] = m.detail.as_str().into();
            }
            if let Some(link) = &m.link {
                body["buildLink"] = link.as_str().into();
            }
            body
        }
        _ => return None,
    };
    Some(Call {
        url,
        headers,
        body,
        form,
    })
}

async fn mail(s: &Value, m: &Message) -> AppResult<()> {
    let text = |key: &str| s[key].as_str().unwrap_or("").trim();
    let address = |a: &str| match a.trim().parse::<Mailbox>() {
        Ok(a) => Ok(a),
        Err(_) => bad(format!("{a} is not a valid email address.")),
    };
    let mut mail = Mail::builder()
        .from(address(text("fromAddress"))?)
        .subject(m.title.as_str());
    for to in s["toAddress"].as_array().into_iter().flatten() {
        mail = mail.to(address(to.as_str().unwrap_or(""))?);
    }
    let mail = mail
        .multipart(MultiPart::alternative_plain_html(m.plain(50_000), m.html()))
        .context("could not write the mail")?;
    let host = text("smtpServer");
    let port = s["smtpPort"].as_u64().unwrap_or(587) as u16;
    let failed = |e: lettre::transport::smtp::Error| {
        let mut message = format!("The mail could not be sent. {e}");
        if let Some(cause) = std::error::Error::source(&e) {
            message += &format!(": {cause}");
        }
        AppError::Remote(message)
    };
    let tls = TlsParameters::new(host.into()).map_err(failed)?;
    let mut transport = AsyncSmtpTransport::<Tokio1Executor>::builder_dangerous(host)
        .port(port)
        .timeout(Some(Duration::from_secs(20)))
        .tls(match port {
            465 => Tls::Wrapper(tls),
            587 => Tls::Required(tls),
            // Mail servers on a private network often have no certificate.
            _ => Tls::Opportunistic(tls),
        });
    if !text("username").is_empty() {
        let password = s["password"].as_str().unwrap_or("");
        transport =
            transport.credentials(Credentials::new(text("username").into(), password.into()));
    }
    transport.build().send(mail).await.map_err(failed)?;
    Ok(())
}

async fn deliver(name: &str, s: &Value, m: &Message) -> AppResult<()> {
    if name == "email" {
        // The timeout of the mail library only covers the connection, not a server that goes silent.
        let limit = Duration::from_secs(30);
        return tokio::time::timeout(limit, mail(s, m))
            .await
            .unwrap_or_else(|_| {
                Err(AppError::Remote(
                    "The mail could not be sent. The server did not answer in time.".into(),
                ))
            });
    }
    let Some(call) = call(name, s, m) else {
        return bad("This kind of notification is not known.");
    };
    let mut request = HTTP.post(&call.url);
    for (name, value) in &call.headers {
        request = request.header(name, value);
    }
    request = if call.form {
        let fields: Vec<(&String, String)> = call
            .body
            .as_object()
            .into_iter()
            .flatten()
            .map(|(k, v)| (k, v.as_str().map_or_else(|| v.to_string(), Into::into)))
            .collect();
        request.form(&fields)
    } else {
        request.json(&call.body)
    };
    // The address can hold a token, so it is kept out of the message.
    let response = request.send().await.map_err(|e| {
        AppError::Remote(format!(
            "The service could not be reached: {}",
            if e.is_timeout() {
                "it did not answer in time".into()
            } else {
                std::error::Error::source(&e).map_or("the request failed".into(), |s| s.to_string())
            }
        ))
    })?;
    if !response.status().is_success() {
        return Err(AppError::Remote(format!(
            "The service refused the message ({}).",
            response.status()
        )));
    }
    Ok(())
}

pub async fn panel_url(app: &App) -> AppResult<Option<String>> {
    let row =
        sqlx::query(r#"select host, https from "webServerSettings" where host <> '' limit 1"#)
            .fetch_optional(&app.pool)
            .await?;
    Ok(row.map(|r| {
        let scheme = if r.get(1) { "https" } else { "http" };
        format!("{scheme}://{}", r.get::<String, _>(0))
    }))
}

/// The channels of an organization as id, name, kind and settings. `event` must be a constant.
async fn channels(app: &App, org: &str, event: Option<&'static str>) -> AppResult<Vec<Value>> {
    let settings: String = CHANNELS
        .iter()
        .map(|c| {
            format!(
                r#" when '{0}' then (select to_jsonb(x) from "{0}" x where x."{0}Id" = n."{0}Id")"#,
                c.name
            )
        })
        .collect();
    let filter = event.map_or(String::new(), |e| format!(r#"and n."{e}""#));
    Ok(sqlx::query_scalar(AssertSqlSafe(format!(
        r#"select to_jsonb(n) || jsonb_build_object('settings', case n."notificationType"::text {settings} end)
           from notification n where n."organizationId" = $1 {filter} order by n.name"#
    )))
    .bind(org)
    .fetch_all(&app.pool)
    .await?)
}

/// The channels that can write to any address.
pub async fn mailers(app: &App, org: &str) -> AppResult<Vec<(String, String)>> {
    Ok(sqlx::query_as(
        r#"select "notificationId", name from notification
           where "organizationId" = $1 and "notificationType"::text in ('email', 'resend') order by name"#,
    )
    .bind(org)
    .fetch_all(&app.pool)
    .await?)
}

/// Mails an invitation through a channel, to the invited person instead of its usual readers.
pub async fn invite(
    app: &App,
    actor: &Actor,
    channel: &str,
    to: &str,
    organization: &str,
    link: String,
) -> AppResult<()> {
    let (c, mut row) = load(app, actor, channel).await?;
    if !matches!(c.name, "email" | "resend") {
        return bad("Choose a channel that sends email.");
    }
    row["settings"]["toAddress"] = json!([to]);
    let message = Message {
        title: format!("Join {organization} on OpenDeploy"),
        good: true,
        facts: vec![
            ("Organization", "organization", organization.into()),
            ("Invited by", "invitedBy", actor.email.clone()),
        ],
        detail: "The link works for 48 hours and only for this email address.".into(),
        kind: "invitation",
        path: String::new(),
        link: Some(link),
    };
    deliver(c.name, &row["settings"], &message).await
}

/// Sends a message in the background to every channel that asked for this event.
pub fn send(app: &App, org: &str, event: Event, mut message: Message) {
    let (app, org) = (app.clone(), org.to_string());
    let column = EVENTS
        .iter()
        .find(|(e, _, _)| *e == event)
        .map(|(_, column, _)| *column);
    tokio::spawn(async move {
        let found = match channels(&app, &org, column).await {
            Ok(found) => found,
            Err(e) => return tracing::error!("notifications could not be loaded: {e:?}"),
        };
        if found.is_empty() {
            return;
        }
        if let Ok(Some(base)) = panel_url(&app).await {
            message.link = Some(format!("{base}{}", message.path));
        }
        let all = found.iter().map(|n| async {
            let kind = n["notificationType"].as_str().unwrap_or("");
            if let Err(e) = deliver(kind, &n["settings"], &message).await {
                tracing::warn!("notification {} failed: {}", n["name"], jobs::describe(e));
            }
        });
        futures_util::future::join_all(all).await;
    });
}

/// Tells that work on a service ended. `log` is the end of its output.
pub async fn finished(
    app: &App,
    org: &str,
    event: Event,
    service: &str,
    title: String,
    path: String,
    failure: Option<String>,
) {
    let row = sqlx::query(AssertSqlSafe(format!(
        r#"with svc as ({SERVICES}) select svc.name, svc.kind, p.name, e.name from svc
           join environment e on e."environmentId" = svc."environmentId" join project p on p."projectId" = e."projectId"
           where svc.id = $1"#
    )))
    .bind(service)
    .fetch_optional(&app.pool)
    .await;
    let mut facts = Vec::new();
    if let Ok(Some(r)) = row {
        facts = vec![
            ("Project", "projectName", r.get(2)),
            ("Environment", "environmentName", r.get(3)),
            ("Service", "applicationName", r.get(0)),
            ("Type", "applicationType", r.get(1)),
        ];
    }
    let message = Message {
        title,
        good: failure.is_none(),
        facts,
        detail: failure.unwrap_or_default(),
        kind: match event {
            Event::DatabaseBackup => "backup",
            Event::SelfBackup => "opendeploy-backup",
            Event::VolumeBackup => "volume-backup",
            _ => "build",
        },
        path,
        link: None,
    };
    send(app, org, event, message);
}

pub async fn started(app: &App) -> AppResult<()> {
    let orgs: Vec<String> = sqlx::query_scalar(
        r#"select distinct "organizationId" from notification where "dokployRestart""#,
    )
    .fetch_all(&app.pool)
    .await?;
    for org in orgs {
        let message = Message {
            title: "OpenDeploy started".into(),
            good: true,
            facts: Vec::new(),
            detail: String::new(),
            kind: "opendeploy-restart",
            path: "/".into(),
            link: None,
        };
        send(app, &org, Event::Restart, message);
    }
    Ok(())
}

fn header_lines(value: &Value) -> String {
    value
        .as_object()
        .into_iter()
        .flatten()
        .map(|(k, v)| format!("{k}: {}\n", v.as_str().unwrap_or("")))
        .collect()
}

fn fields(c: &Channel, saved: Option<&Value>) -> Html {
    let settings = saved.map(|s| &s["settings"]).unwrap_or(&Value::Null);
    let text = |key: &str| settings[key].as_str().unwrap_or("");
    html! {
        label { "Name" input name="name" required maxlength="100" value=(saved.and_then(|s| s["name"].as_str()).unwrap_or(c.label)); }
        @for (key, label, kind) in c.fields {
            label { (label)
                @match kind {
                    Text => input name=(key) required value=(text(key)) autocapitalize="off" autocomplete="off";,
                    Optional => input name=(key) value=(text(key)) autocapitalize="off" autocomplete="off";,
                    Url => input name=(key) type="url" required value=(text(key)) autocomplete="off";,
                    Secret | OptionalSecret => {
                        @if saved.is_some() { " (empty keeps the saved one)" }
                        input name=(key) type="password" required[*kind == Secret && saved.is_none()] autocomplete="new-password";
                    },
                    Number(min, max, default) => input name=(key) type="number" required min=(min) max=(max) value=(settings[key].as_i64().unwrap_or(*default));,
                    Mails => textarea.short name=(key) required spellcheck="false" {
                        @for a in settings[key].as_array().into_iter().flatten() { (a.as_str().unwrap_or("")) "\n" }
                    },
                    Headers => textarea.short name=(key) spellcheck="false" { (header_lines(&settings[key])) },
                }
            }
        }
        fieldset {
            legend { "Tell me when" }
            @for (_, column, label) in EVENTS {
                @let on = saved.map_or(matches!(column, "appBuildError" | "databaseBackup" | "volumeBackup" | "serverThreshold"), |s| s[column] == true);
                label.check { input type="checkbox" name=(column) checked[on]; (label) }
            }
        }
    }
}

pub async fn list(State(app): State<App>, actor: Actor) -> AppResult<Html> {
    let all = channels(&app, &actor.org_id, None).await?;
    Ok(ui::page(
        &actor,
        "Notifications",
        html! {
            @if all.is_empty() { p.muted { "Nobody is told about anything yet." } } @else {
                (ui::table(&["Name", "Service", "Tells when", ""], html! {
                    @for n in &all {
                        @let base = format!("/notifications/{}", n["notificationId"].as_str().unwrap_or(""));
                        @let kind = n["notificationType"].as_str().unwrap_or("");
                        @let name = n["name"].as_str().unwrap_or("");
                        tr {
                            td { a href=(base) { (name) } }
                            td { (channel(kind).map_or(kind, |c| c.label)) }
                            td { @for (_, column, label) in EVENTS { @if n[column] == true { (label) br; } } }
                            td {
                                (ui::action(&format!("{base}/test"), "Send a test", None, &[]))
                                (ui::action(&format!("{base}/delete"), "Delete", Some(&format!("Delete {name}?")), &[]))
                            }
                        }
                    }
                }))
            }
            h2 { "Add a notification" }
            p { @for c in &CHANNELS { a.choice href=(format!("/notifications/new/{}", c.name)) { (c.label) } " " } }
        },
    ))
}

pub async fn new(actor: Actor, Path(name): Path<String>) -> AppResult<Html> {
    let c = channel(&name)?;
    Ok(ui::page(
        &actor,
        &format!("Add {}", c.label),
        html! {
            p { a href="/notifications" { "All notifications" } }
            form method="post" action=(format!("/notifications/new/{name}")) { (fields(c, None)) button { "Add" } }
        },
    ))
}

pub type Input = BTreeMap<String, String>;

fn read_headers(text: &str) -> AppResult<Value> {
    let mut headers = Map::new();
    for line in text.lines().filter(|l| !l.trim().is_empty()) {
        let Some((name, value)) = line.split_once(':') else {
            return bad("Write each header as Name: value.");
        };
        let (name, value) = (name.trim(), value.trim());
        if HeaderName::try_from(name).is_err() || HeaderValue::try_from(value).is_err() {
            return bad(format!("The header {name} is not valid."));
        }
        headers.insert(name.into(), value.into());
    }
    Ok(headers.into())
}

/// The settings row for the table of the channel, from the form and what was saved before.
fn read(c: &Channel, input: &Input, saved: Option<&Value>) -> AppResult<Value> {
    let mut row = saved.cloned().unwrap_or_else(|| json!({}));
    for (key, label, kind) in c.fields {
        let raw = input.get(*key).map_or("", String::as_str);
        let value = raw.trim();
        if value.is_empty() && matches!(kind, Text | Url | Mails)
            || raw.is_empty() && *kind == Secret && saved.is_none()
        {
            return bad(format!("Fill in: {label}."));
        }
        row[*key] = match kind {
            Secret | OptionalSecret if raw.is_empty() => match saved {
                Some(_) => continue,
                None => "".into(),
            },
            // These are sent as HTTP headers, except the SMTP password, which may hold anything.
            Secret | OptionalSecret
                if *key != "password" && HeaderValue::try_from(value).is_err() =>
            {
                return bad(format!("{label} holds characters that are not allowed."));
            }
            OptionalSecret if *key == "password" => raw.into(),
            Text | Optional | Secret | OptionalSecret => value.into(),
            Url => match reqwest::Url::parse(value) {
                Ok(u) if matches!(u.scheme(), "http" | "https") => value.into(),
                _ => return bad("Enter an address that starts with https:// or http://."),
            },
            Number(min, max, _) => match value.parse::<i64>() {
                Ok(n) if (*min..=*max).contains(&n) => n.into(),
                _ => return bad(format!("{label}: enter a number from {min} to {max}.")),
            },
            Mails => {
                let all: Vec<&str> = value
                    .split([',', '\n'])
                    .map(str::trim)
                    .filter(|a| !a.is_empty())
                    .collect();
                if let Some(a) = all.iter().find(|a| a.parse::<Mailbox>().is_err()) {
                    return bad(format!("{a} is not a valid email address."));
                }
                json!(all)
            }
            Headers => read_headers(value)?,
        };
    }
    if c.fields.iter().any(|(key, _, _)| *key == "fromAddress")
        && row["fromAddress"]
            .as_str()
            .is_none_or(|a| a.parse::<Mailbox>().is_err())
    {
        return bad("Enter a valid sender address.");
    }
    Ok(row)
}

fn flags(input: &Input) -> Value {
    EVENTS
        .iter()
        .map(|(_, column, _)| (column.to_string(), input.contains_key(*column).into()))
        .collect::<Map<_, _>>()
        .into()
}

pub async fn create(
    State(app): State<App>,
    actor: Actor,
    Path(name): Path<String>,
    Form(input): Form<Input>,
) -> AppResult<Redirect> {
    let c = channel(&name)?;
    let mut settings = read(c, &input, None)?;
    let (id, settings_id) = (random(21), random(21));
    let key = format!("{name}Id");
    settings[&key] = settings_id.as_str().into();
    let mut row = flags(&input);
    row["notificationId"] = id.as_str().into();
    row["name"] = clean_name(input.get("name").map_or("", String::as_str))?.into();
    row["notificationType"] = name.as_str().into();
    row["createdAt"] = now_iso().into();
    row["organizationId"] = actor.org_id.as_str().into();
    row[&key] = settings_id.into();
    let mut tx = app.pool.begin().await?;
    for (table, row) in [(c.name, settings), ("notification", row)] {
        sqlx::query(AssertSqlSafe(format!(
            r#"insert into "{table}" select * from jsonb_populate_record(null::"{table}", $1)"#
        )))
        .bind(row)
        .execute(&mut *tx)
        .await?;
    }
    tx.commit().await?;
    Ok(Redirect::to("/notifications"))
}

async fn load(app: &App, actor: &Actor, id: &str) -> AppResult<(&'static Channel, Value)> {
    let row = channels(app, &actor.org_id, None)
        .await?
        .into_iter()
        .find(|n| n["notificationId"] == id)
        .ok_or(AppError::NotFound)?;
    Ok((
        channel(row["notificationType"].as_str().unwrap_or(""))?,
        row,
    ))
}

pub fn channel_name(name: &str) -> Option<&'static str> {
    channel(name).ok().map(|c| c.name)
}

/// The form of a channel, filled from an API call. What the caller leaves out keeps its value.
pub async fn api_input(
    app: &App,
    actor: &Actor,
    name: &str,
    id: Option<&str>,
    i: &crate::api::Input,
) -> AppResult<Input> {
    let c = channel(name)?;
    let saved = match id {
        Some(id) => {
            let (known, row) = load(app, actor, id).await?;
            if known.name != c.name {
                return bad(format!("This is a {} channel.", known.name));
            }
            row
        }
        None => Value::Null,
    };
    let events = EVENTS.iter().map(|(_, column, _)| *column);
    let common = |n: &str| n == "name" || n == "notificationId" || events.clone().any(|e| e == n);
    let foreign = i.names().find(|n| {
        let field = if *n == "toAddresses" { "toAddress" } else { n };
        !common(n) && !i.lines(n).is_empty() && !c.fields.iter().any(|f| f.0 == field)
    });
    if let Some(n) = foreign {
        return bad(format!("A {} channel has no field {n}.", c.name));
    }
    let mut input = Input::new();
    for event in events.clone() {
        let on = match i.has(event) {
            true => i.flag(event),
            false => saved[event] == true,
        };
        if on {
            input.insert(event.into(), "yes".into());
        }
    }
    let name = match i.has("name") {
        true => i.text("name"),
        false => text(&saved["name"]),
    };
    input.insert("name".into(), name);
    for (field, _, kind) in c.fields {
        let from = if *kind == Mails { "toAddresses" } else { field };
        let value = match i.has(from) {
            true if *kind == Headers => text(&i.object(from)),
            true => i.lines(from),
            // An empty field keeps the stored secret.
            false if matches!(kind, Secret | OptionalSecret) => String::new(),
            false => text(&saved["settings"][*field]),
        };
        input.insert((*field).into(), value);
    }
    Ok(input)
}

/// A stored value as its form field shows it.
fn text(value: &Value) -> String {
    match value {
        Value::Null => String::new(),
        Value::String(s) => s.clone(),
        Value::Array(a) => a.iter().map(text).collect::<Vec<_>>().join("\n"),
        Value::Object(o) => o
            .iter()
            .map(|(name, value)| format!("{name}: {}", text(value)))
            .collect::<Vec<_>>()
            .join("\n"),
        other => other.to_string(),
    }
}

pub async fn show(State(app): State<App>, actor: Actor, Path(id): Path<String>) -> AppResult<Html> {
    let (c, row) = load(&app, &actor, &id).await?;
    let base = format!("/notifications/{id}");
    Ok(ui::page(
        &actor,
        row["name"].as_str().unwrap_or(""),
        html! {
            p { a href="/notifications" { "All notifications" } }
            form method="post" action=(base) { (fields(c, Some(&row))) button { "Save" } }
            h2 { "Test" }
            (ui::action(&format!("{base}/test"), "Send a test", None, &[]))
        },
    ))
}

pub async fn update(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(input): Form<Input>,
) -> AppResult<Redirect> {
    let (c, saved) = load(&app, &actor, &id).await?;
    let settings = read(c, &input, Some(&saved["settings"]))?;
    let columns = |names: Vec<&str>| {
        names
            .iter()
            .map(|n| format!(r#""{n}" = r."{n}""#))
            .collect::<Vec<_>>()
            .join(", ")
    };
    let mut row = flags(&input);
    row["notificationId"] = id.as_str().into();
    row["name"] = clean_name(input.get("name").map_or("", String::as_str))?.into();
    let events = EVENTS.iter().map(|(_, column, _)| *column).chain(["name"]);
    let mut tx = app.pool.begin().await?;
    for (table, set, row) in [
        (
            c.name,
            columns(c.fields.iter().map(|f| f.0).collect()),
            settings,
        ),
        ("notification", columns(events.collect()), row),
    ] {
        sqlx::query(AssertSqlSafe(format!(
            r#"update "{table}" t set {set} from jsonb_populate_record(null::"{table}", $1) r where t."{table}Id" = r."{table}Id""#
        )))
        .bind(row)
        .execute(&mut *tx)
        .await?;
    }
    tx.commit().await?;
    Ok(Redirect::to("/notifications"))
}

pub async fn delete(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
) -> AppResult<Redirect> {
    let (c, row) = load(&app, &actor, &id).await?;
    let mut tx = app.pool.begin().await?;
    sqlx::query(r#"delete from notification where "notificationId" = $1"#)
        .bind(&id)
        .execute(&mut *tx)
        .await?;
    sqlx::query(AssertSqlSafe(format!(
        r#"delete from "{0}" where "{0}Id" = $1"#,
        c.name
    )))
    .bind(row[format!("{}Id", c.name)].as_str())
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Redirect::to("/notifications"))
}

fn test_message(actor: &Actor, link: Option<String>) -> Message {
    Message {
        title: "Test from OpenDeploy".into(),
        good: true,
        facts: vec![("Sent by", "sentBy", actor.email.clone())],
        detail: "This channel works.".into(),
        kind: "test",
        path: "/notifications".into(),
        link: link.map(|base| format!("{base}/notifications")),
    }
}

/// Sends a test with settings that are not saved, or only in part.
pub async fn test_input(
    app: &App,
    actor: &Actor,
    name: &str,
    id: Option<&str>,
    i: &crate::api::Input,
) -> AppResult<()> {
    let c = channel(name)?;
    let saved = match id {
        Some(id) => Some(load(app, actor, id).await?.1["settings"].take()),
        None => None,
    };
    let input = api_input(app, actor, name, id, i).await?;
    let settings = read(c, &input, saved.as_ref())?;
    let message = test_message(actor, panel_url(app).await?);
    deliver(c.name, &settings, &message).await
}

pub async fn test(State(app): State<App>, actor: Actor, Path(id): Path<String>) -> AppResult<Html> {
    let (c, row) = load(&app, &actor, &id).await?;
    let message = test_message(&actor, panel_url(&app).await?);
    deliver(c.name, &row["settings"], &message).await?;
    Ok(ui::page(
        &actor,
        "Test sent",
        html! {
            p { (c.label) " accepted the message. Check that it arrived." }
            p { a href="/notifications" { "All notifications" } }
        },
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn message() -> Message {
        Message {
            title: "Deployment failed: <shop>".into(),
            good: false,
            facts: vec![("Service", "applicationName", "a & b".into())],
            detail: "``` @everyone </pre> ".repeat(500),
            kind: "build",
            path: "/jobs/1".into(),
            link: Some("https://panel.example/jobs/1".into()),
        }
    }

    #[test]
    fn every_channel_but_mail_has_a_request() {
        for c in &CHANNELS {
            let settings = json!({"webhookUrl": "https://x", "endpoint": "https://x", "serverUrl": "https://x/", "priority": 2});
            assert_eq!(
                call(c.name, &settings, &message()).is_none(),
                c.name == "email",
                "{}",
                c.name
            );
        }
    }

    #[test]
    fn messages_are_escaped_and_short_enough() {
        let m = message();
        let telegram = call("telegram", &json!({"botToken": "t", "chatId": "1"}), &m).unwrap();
        let text = telegram.body["text"].as_str().unwrap();
        assert!(text.contains("&lt;shop&gt;") && text.contains("a &amp; b"));
        assert_eq!(text.matches("</pre>").count(), 1);
        assert_eq!(telegram.url, "https://api.telegram.org/bott/sendMessage");
        let discord = call("discord", &json!({"webhookUrl": "https://x"}), &m).unwrap();
        let text = discord.body["embeds"][0]["description"].as_str().unwrap();
        assert!(text.chars().count() < 4096 && text.matches("```").count() == 2);
        let push = call("pushover", &json!({"priority": 2}), &m).unwrap();
        assert!(push.form && push.body["retry"] == 60);
        assert!(push.body["message"].as_str().unwrap().chars().count() <= 1024);
        let custom = call(
            "custom",
            &json!({"endpoint": "https://x", "headers": {"A": "b"}}),
            &m,
        )
        .unwrap();
        assert_eq!(custom.body["applicationName"], "a & b");
        assert_eq!(custom.headers, [("A".to_string(), "b".to_string())]);
    }

    #[test]
    fn forms_are_checked() {
        let input = |pairs: &[(&str, &str)]| -> Input {
            pairs
                .iter()
                .map(|(k, v)| (k.to_string(), v.to_string()))
                .collect()
        };
        let gotify = channel("gotify").unwrap();
        let good = [
            ("serverUrl", "https://g"),
            ("appToken", "t"),
            ("priority", "5"),
        ];
        let saved = read(gotify, &input(&good), None).unwrap();
        let kept = read(
            gotify,
            &input(&[
                ("serverUrl", "https://h"),
                ("appToken", ""),
                ("priority", "5"),
            ]),
            Some(&saved),
        )
        .unwrap();
        assert_eq!(
            (kept["appToken"].as_str(), kept["serverUrl"].as_str()),
            (Some("t"), Some("https://h"))
        );
        for (key, value) in [
            ("serverUrl", "ftp://g"),
            ("appToken", ""),
            ("appToken", "a\nb"),
            ("priority", "11"),
        ] {
            let mut bad = input(&good);
            bad.insert(key.into(), value.into());
            assert!(read(gotify, &bad, None).is_err(), "{key}");
        }
        assert!(read_headers("X-A: 1\n\nB:2").is_ok());
        assert!(read_headers("no").is_err() && read_headers("a b: 1").is_err());
        let mail = channel("email").unwrap();
        let mut form = input(&[
            ("smtpServer", "m"),
            ("smtpPort", "25"),
            ("fromAddress", "OpenDeploy <a@b.c>"),
            ("toAddress", "x@y.z\nq@y.z"),
        ]);
        assert_eq!(
            read(mail, &form, None).unwrap()["toAddress"],
            json!(["x@y.z", "q@y.z"])
        );
        form.insert("toAddress".into(), "nobody".into());
        assert!(read(mail, &form, None).is_err());
    }
}
