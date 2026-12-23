//! DNS records at a provider: Cloudflare, Route 53, Porkbun, Infomaniak and OVH.

pub mod api;

use std::net::{Ipv4Addr, Ipv6Addr};

use axum::Form;
use axum::extract::{Path, Query, State};
use axum::response::Redirect;
use futures_util::{StreamExt, TryStreamExt, stream};
use maud::{Html, html};
use reqwest::{Method, RequestBuilder};
use serde::Deserialize;
use serde_json::{Value, json};
use sha1::{Digest, Sha1};
use sqlx::Row;

use crate::access::Actor;
use crate::error::{AppError, AppResult, bad};
use crate::util::{now_iso, random};
use crate::vaults::{Field, HTTP, Signed, field, optional, secret};
use crate::{App, ui};

struct Kind {
    id: &'static str,
    name: &'static str,
    hint: &'static str,
    fields: &'static [Field],
}

const KINDS: [Kind; 5] = [
    Kind {
        id: "cloudflare",
        name: "Cloudflare",
        hint: "Create an API token that may read zones and edit DNS.",
        fields: &[secret("apiToken", "API token")],
    },
    Kind {
        id: "route53",
        name: "AWS Route 53",
        hint: "The key needs route53:ListHostedZones, route53:ListResourceRecordSets and route53:ChangeResourceRecordSets.",
        fields: &[
            field("accessKeyId", "Access key ID"),
            secret("secretAccessKey", "Secret access key"),
        ],
    },
    Kind {
        id: "porkbun",
        name: "Porkbun",
        hint: "API access must be switched on for each domain at Porkbun.",
        fields: &[
            field("apiKey", "API key"),
            secret("secretApiKey", "Secret API key"),
        ],
    },
    Kind {
        id: "infomaniak",
        name: "Infomaniak",
        hint: "Create an API token for domains and DNS.",
        fields: &[secret("apiToken", "API token")],
    },
    Kind {
        id: "ovh",
        name: "OVH",
        hint: "The keys need GET, POST, PUT and DELETE on /domain/zone/*. Without a fixed zone they also need GET on /domain/zone.",
        fields: &[
            field("endpoint", "Region"),
            field("applicationKey", "Application key"),
            secret("applicationSecret", "Application secret"),
            secret("consumerKey", "Consumer key"),
            optional("zone", "Only this zone"),
        ],
    },
];

const OVH: [(&str, &str); 7] = [
    ("ovh-eu", "https://eu.api.ovh.com/1.0"),
    ("ovh-ca", "https://ca.api.ovh.com/1.0"),
    ("ovh-us", "https://api.us.ovhcloud.com/1.0"),
    ("kimsufi-eu", "https://eu.api.kimsufi.com/1.0"),
    ("kimsufi-ca", "https://ca.api.kimsufi.com/1.0"),
    ("soyoustart-eu", "https://eu.api.soyoustart.com/1.0"),
    ("soyoustart-ca", "https://ca.api.soyoustart.com/1.0"),
];

const TYPES: [(&str, &str); 9] = [
    ("A", "203.0.113.10"),
    ("AAAA", "2001:db8::1"),
    ("CNAME", "app.example.com"),
    ("MX", "10 mail.example.com"),
    ("TXT", "v=spf1 include:_spf.example.com ~all"),
    ("NS", "ns1.example.com"),
    ("SRV", "1 10 5269 talk.example.com"),
    ("CAA", "0 issue \"letsencrypt.org\""),
    ("PTR", "host.example.com"),
];

const CLOUDFLARE: &str = "https://api.cloudflare.com/client/v4";
const ROUTE53: &str = "https://route53.amazonaws.com";
const PORKBUN: &str = "https://api.porkbun.com/api/json/v3";
const INFOMANIAK: &str = "https://api.infomaniak.com";

#[derive(Clone)]
struct Zone {
    id: String,
    name: String,
}

#[derive(Clone, Debug, Default, PartialEq)]
struct Record {
    /// Empty for a record that does not exist yet.
    id: String,
    kind: String,
    name: String,
    content: String,
    /// 0 stands for the default of the provider.
    ttl: i64,
    proxied: Option<bool>,
}

struct Provider {
    id: String,
    name: String,
    kind: &'static Kind,
    config: Value,
}

fn encode(text: &str) -> String {
    text.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                char::from(b).to_string()
            }
            _ => format!("%{b:02X}"),
        })
        .collect()
}

fn text(value: &Value) -> String {
    match value {
        Value::Null => String::new(),
        Value::String(s) => s.clone(),
        other => other.to_string(),
    }
}

fn list(value: &Value) -> &[Value] {
    value.as_array().map_or(&[], Vec::as_slice)
}

/// The name in front of the zone, empty for the zone itself.
fn below<'a>(name: &'a str, zone: &str) -> &'a str {
    if name == zone {
        return "";
    }
    name.strip_suffix(zone)
        .and_then(|n| n.strip_suffix('.'))
        .unwrap_or(name)
}

fn under(name: &str, zone: &str) -> String {
    match name {
        "" | "." | "@" => zone.into(),
        name => format!("{name}.{zone}"),
    }
}

/// `10 mail.example.com` as the priority and the rest.
fn priority(content: &str) -> Option<(i64, &str)> {
    let (number, rest) = content.split_once(char::is_whitespace)?;
    Some((number.parse().ok()?, rest.trim()))
}

fn cloudflare_body(r: &Record) -> Value {
    let mut body =
        json!({"type": r.kind, "name": r.name, "ttl": if r.ttl == 0 { 1 } else { r.ttl }});
    let parts: Vec<&str> = r.content.split_whitespace().collect();
    let number = |i: usize| parts[i].parse::<i64>().unwrap_or(0);
    match r.kind.as_str() {
        "MX" => {
            let (priority, host) = priority(&r.content).unwrap_or((10, &r.content));
            body["priority"] = priority.into();
            body["content"] = host.into();
        }
        "SRV" => {
            body["data"] = json!({"priority": number(0), "weight": number(1), "port": number(2), "target": parts[3]});
        }
        "CAA" => {
            let value = parts[2..].join(" ");
            body["data"] =
                json!({"flags": number(0), "tag": parts[1], "value": value.trim_matches('"')});
        }
        _ => body["content"] = r.content.as_str().into(),
    }
    if let Some(proxied) = r.proxied {
        body["proxied"] = proxied.into();
    }
    body
}

fn cloudflare_record(v: &Value) -> Record {
    let kind = text(&v["type"]);
    let data = &v["data"];
    let content = match kind.as_str() {
        "MX" => format!("{} {}", v["priority"], text(&v["content"])),
        "SRV" if data["target"].is_string() => {
            let priority = if data["priority"].is_null() {
                &v["priority"]
            } else {
                &data["priority"]
            };
            format!(
                "{priority} {} {} {}",
                data["weight"],
                data["port"],
                text(&data["target"])
            )
        }
        _ => text(&v["content"]),
    };
    Record {
        id: text(&v["id"]),
        proxied: v["proxied"]
            .as_bool()
            .filter(|_| may_proxy(&kind) && v["proxiable"] != false),
        kind,
        name: text(&v["name"]),
        content,
        // Cloudflare writes 1 for "automatic".
        ttl: v["ttl"].as_i64().filter(|t| *t != 1).unwrap_or(0),
    }
}

fn may_proxy(kind: &str) -> bool {
    matches!(kind, "A" | "AAAA" | "CNAME")
}

/// Route 53 wants texts in quotes, in pieces of at most 255 bytes.
fn quoted_text(value: &str) -> String {
    if value.starts_with('"') {
        return value.into();
    }
    let pieces: Vec<String> = value
        .as_bytes()
        .chunks(255)
        .map(|piece| {
            let inner: String = piece
                .iter()
                .map(|b| match b {
                    b'"' | b'\\' => format!("\\{}", char::from(*b)),
                    b' '..=b'~' => char::from(*b).to_string(),
                    _ => format!("\\{b:03o}"),
                })
                .collect();
            format!("\"{inner}\"")
        })
        .collect();
    pieces.join(" ")
}

/// Route 53 writes special characters as `\052`. Dots and backslashes stay escaped, because they
/// would change the meaning of the name.
fn readable_name(name: &str) -> String {
    let mut out = String::new();
    let mut rest = name;
    while let Some(at) = rest.find('\\') {
        out += &rest[..at];
        let code = rest.get(at + 1..at + 4).unwrap_or("");
        match u8::from_str_radix(code, 8) {
            Ok(b) if code.len() == 3 && b.is_ascii() && b != b'.' && b != b'\\' => {
                out.push(char::from(b));
                rest = &rest[at + 4..];
            }
            _ => {
                out.push('\\');
                rest = &rest[at + 1..];
            }
        }
    }
    out += rest;
    out.trim_end_matches('.').into()
}

fn escape_xml(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}

fn route53_change(action: &str, r: &Record) -> String {
    let values: String = r
        .content
        .lines()
        .map(|v| match r.kind.as_str() {
            "TXT" => quoted_text(v),
            _ => v.to_string(),
        })
        .map(|v| {
            format!(
                "<ResourceRecord><Value>{}</Value></ResourceRecord>",
                escape_xml(&v)
            )
        })
        .collect();
    format!(
        "<Change><Action>{action}</Action><ResourceRecordSet><Name>{}.</Name><Type>{}</Type><TTL>{}</TTL><ResourceRecords>{values}</ResourceRecords></ResourceRecordSet></Change>",
        escape_xml(&r.name),
        r.kind,
        if r.ttl == 0 { 300 } else { r.ttl }
    )
}

type Node<'a> = roxmltree::Node<'a, 'a>;

fn child<'a>(node: Node<'a>, name: &str) -> &'a str {
    node.children()
        .find(|c| c.has_tag_name_ns(name))
        .and_then(|c| c.text())
        .unwrap_or("")
}

trait AnyNamespace {
    fn has_tag_name_ns(&self, name: &str) -> bool;
}

impl AnyNamespace for Node<'_> {
    fn has_tag_name_ns(&self, name: &str) -> bool {
        self.is_element() && self.tag_name().name() == name
    }
}

/// The records of one answer, and how many are left out because OpenDeploy cannot edit them.
fn route53_records(doc: &roxmltree::Document) -> (Vec<Record>, usize) {
    let mut records = Vec::new();
    let mut left_out = 0;
    for set in doc
        .descendants()
        .filter(|n| n.has_tag_name_ns("ResourceRecordSet"))
    {
        let values: Vec<&str> = set
            .descendants()
            .filter(|n| n.has_tag_name_ns("Value"))
            .filter_map(|n| n.text())
            .collect();
        if values.is_empty() || !child(set, "SetIdentifier").is_empty() {
            left_out += 1;
            continue;
        }
        let (kind, name) = (child(set, "Type"), readable_name(child(set, "Name")));
        records.push(Record {
            id: format!("{kind}:{name}"),
            kind: kind.into(),
            name,
            content: values.join("\n"),
            ttl: child(set, "TTL").parse().unwrap_or(0),
            proxied: None,
        });
    }
    (records, left_out)
}

fn porkbun_body(r: &Record, zone: &str) -> Value {
    let mut body = json!({"name": below(&r.name, zone), "type": r.kind, "content": r.content,
        "ttl": if r.ttl == 0 { 600 } else { r.ttl }.to_string()});
    if matches!(r.kind.as_str(), "MX" | "SRV")
        && let Some((priority, rest)) = priority(&r.content)
    {
        body["prio"] = priority.to_string().into();
        body["content"] = rest.into();
    }
    body
}

fn infomaniak_body(r: &Record, zone: &str) -> Value {
    let source = match below(&r.name, zone) {
        "" => ".",
        name => name,
    };
    let quoted = r.content.len() > 1 && r.content.starts_with('"') && r.content.ends_with('"');
    let target = match r.kind.as_str() {
        "TXT" if !quoted => json!(r.content).to_string(),
        _ => r.content.clone(),
    };
    json!({"type": r.kind, "source": source, "target": target, "ttl": if r.ttl == 0 { 300 } else { r.ttl }})
}

fn ovh_body(r: &Record, zone: &str) -> Value {
    // OVH reads a host without a dot at its end as a name inside the zone.
    let is_host = matches!(r.kind.as_str(), "CNAME" | "MX" | "NS" | "SRV" | "PTR");
    let dot = if is_host && r.content.contains('.') && !r.content.ends_with('.') {
        "."
    } else {
        ""
    };
    json!({"subDomain": below(&r.name, zone), "target": format!("{}{dot}", r.content), "ttl": r.ttl})
}

fn ovh_record(v: &Value, zone: &str) -> Record {
    Record {
        id: text(&v["id"]),
        kind: text(&v["fieldType"]),
        name: under(&text(&v["subDomain"]), zone),
        content: text(&v["target"]),
        ttl: v["ttl"].as_i64().unwrap_or(0),
        proxied: None,
    }
}

impl Provider {
    fn get(&self, key: &str) -> &str {
        self.config[key].as_str().unwrap_or("").trim()
    }

    fn fail<T>(&self, what: impl std::fmt::Display) -> AppResult<T> {
        bad(format!("{} ({}): {what}", self.name, self.kind.name))
    }

    async fn send(&self, request: RequestBuilder) -> AppResult<(u16, String)> {
        match request.send().await {
            Ok(answer) => Ok((
                answer.status().as_u16(),
                answer.text().await.unwrap_or_default(),
            )),
            Err(e) if e.is_timeout() => self.fail("it did not answer in 15 seconds."),
            Err(_) => self.fail("it could not be reached."),
        }
    }

    async fn ask(&self, request: RequestBuilder) -> AppResult<Value> {
        let (status, body) = self.send(request).await?;
        let body: Value = serde_json::from_str(&body).unwrap_or(Value::Null);
        let refused =
            body["success"] == false || body["status"] == "ERROR" || body["result"] == "error";
        if (200..300).contains(&status) && !refused {
            return Ok(body);
        }
        let reasons = [
            &body["errors"][0]["message"],
            &body["message"],
            &body["error"]["description"],
            &body["error"]["code"],
        ];
        match reasons.iter().find_map(|r| r.as_str()) {
            Some(r) if self.kind.id == "ovh" && r.contains("not been granted") => self.fail(format!(
                "it answered {status}: {r} The keys may lack a right. GET on /domain/zone, which lists the zones, is not part of /domain/zone/*."
            )),
            Some(reason) => self.fail(format!("it answered {status}: {reason}")),
            None => self.fail(format!("it answered {status}.")),
        }
    }

    async fn cloudflare(
        &self,
        method: Method,
        path: &str,
        body: Option<Value>,
    ) -> AppResult<Value> {
        let mut request = HTTP
            .request(method, format!("{CLOUDFLARE}{path}"))
            .bearer_auth(self.get("apiToken"));
        if let Some(body) = body {
            request = request.json(&body);
        }
        Ok(self.ask(request).await?["result"].take())
    }

    async fn cloudflare_all(&self, path: &str) -> AppResult<Vec<Value>> {
        let mut all = Vec::new();
        for page in 1.. {
            let path = format!("{path}?per_page=50&page={page}");
            let part = self.cloudflare(Method::GET, &path, None).await?;
            all.extend_from_slice(list(&part));
            if list(&part).len() < 50 {
                break;
            }
        }
        Ok(all)
    }

    async fn route53(
        &self,
        method: Method,
        path: &str,
        query: &[(&str, &str)],
        body: String,
    ) -> AppResult<String> {
        let mut query: Vec<String> = query
            .iter()
            .filter(|(_, v)| !v.is_empty())
            .map(|(k, v)| format!("{k}={}", encode(v)))
            .collect();
        query.sort();
        let query = query.join("&");
        let time = chrono::Utc::now().format("%Y%m%dT%H%M%SZ").to_string();
        let signature = Signed {
            method: method.as_str(),
            path,
            query: &query,
            headers: &[("host", "route53.amazonaws.com"), ("x-amz-date", &time)],
            body: &body,
            region: "us-east-1",
            service: "route53",
            time: &time,
        }
        .authorization(self.get("accessKeyId"), self.get("secretAccessKey"));
        let url = match query.as_str() {
            "" => format!("{ROUTE53}{path}"),
            query => format!("{ROUTE53}{path}?{query}"),
        };
        let request = HTTP
            .request(method, url)
            .header("x-amz-date", &time)
            .header("authorization", signature)
            .body(body);
        let (status, body) = self.send(request).await?;
        if (200..300).contains(&status) {
            return Ok(body);
        }
        let reason = roxmltree::Document::parse(&body).ok().and_then(|doc| {
            doc.descendants()
                .filter(|n| n.has_tag_name_ns("Message"))
                .find_map(|n| n.text().map(str::to_string))
        });
        match reason {
            Some(reason) => self.fail(format!("it answered {status}: {reason}")),
            None => self.fail(format!("it answered {status}.")),
        }
    }

    fn xml<'a>(&self, body: &'a str) -> AppResult<roxmltree::Document<'a>> {
        roxmltree::Document::parse(body)
            .or_else(|_| self.fail("its answer could not be understood."))
    }

    async fn route53_change(&self, zone: &Zone, changes: &[String]) -> AppResult<()> {
        let body = format!(
            r#"<?xml version="1.0" encoding="UTF-8"?><ChangeResourceRecordSetsRequest xmlns="https://route53.amazonaws.com/doc/2013-04-01/"><ChangeBatch><Changes>{}</Changes></ChangeBatch></ChangeResourceRecordSetsRequest>"#,
            changes.concat()
        );
        let path = format!("/2013-04-01/hostedzone/{}/rrset/", encode(&zone.id));
        self.route53(Method::POST, &path, &[], body).await?;
        Ok(())
    }

    async fn porkbun(&self, path: &str, mut body: Value) -> AppResult<Value> {
        body["apikey"] = self.get("apiKey").into();
        body["secretapikey"] = self.get("secretApiKey").into();
        self.ask(HTTP.post(format!("{PORKBUN}{path}")).json(&body))
            .await
    }

    async fn infomaniak(
        &self,
        method: Method,
        path: &str,
        body: Option<Value>,
    ) -> AppResult<Value> {
        let mut request = HTTP
            .request(method, format!("{INFOMANIAK}{path}"))
            .bearer_auth(self.get("apiToken"));
        if let Some(body) = body {
            request = request.json(&body);
        }
        self.ask(request).await
    }

    async fn ovh(&self) -> AppResult<Ovh<'_>> {
        let region = self.get("endpoint");
        let Some((_, base)) = OVH.iter().find(|(id, _)| *id == region) else {
            return self.fail("choose a region from the list.");
        };
        let (_, time) = self.send(HTTP.get(format!("{base}/auth/time"))).await?;
        let Ok(time) = time.trim().parse::<i64>() else {
            return self.fail("it did not tell its time, which is needed to sign requests.");
        };
        Ok(Ovh {
            provider: self,
            base,
            skew: time - chrono::Utc::now().timestamp(),
        })
    }

    async fn zones(&self) -> AppResult<Vec<Zone>> {
        let same = |name: String| Zone {
            id: name.clone(),
            name,
        };
        let mut zones: Vec<Zone> = match self.kind.id {
            "cloudflare" => {
                let zones = self.cloudflare_all("/zones").await?;
                let zone = |z: &Value| Zone {
                    id: text(&z["id"]),
                    name: text(&z["name"]),
                };
                zones.iter().map(zone).collect()
            }
            "route53" => {
                let (mut zones, mut marker) = (Vec::new(), String::new());
                loop {
                    let query = [("marker", marker.as_str()), ("maxitems", "100")];
                    let path = "/2013-04-01/hostedzone";
                    let body = self
                        .route53(Method::GET, path, &query, String::new())
                        .await?;
                    let doc = self.xml(&body)?;
                    for z in doc
                        .descendants()
                        .filter(|n| n.has_tag_name_ns("HostedZone"))
                    {
                        zones.push(Zone {
                            id: child(z, "Id").trim_start_matches("/hostedzone/").into(),
                            name: readable_name(child(z, "Name")),
                        });
                    }
                    marker = child(doc.root_element(), "NextMarker").into();
                    if marker.is_empty() {
                        break zones;
                    }
                }
            }
            "porkbun" => {
                let mut zones = Vec::new();
                loop {
                    let start = json!({"start": zones.len().to_string()});
                    let body = self.porkbun("/domain/listAll", start).await?;
                    let page = list(&body["domains"]);
                    zones.extend(page.iter().map(|d| same(text(&d["domain"]))));
                    if page.len() < 1000 {
                        break zones;
                    }
                }
            }
            "infomaniak" => {
                let mut zones = Vec::new();
                for page in 1.. {
                    let path = format!("/1/products?service_name=domain&page={page}&per_page=100");
                    let body = self.infomaniak(Method::GET, &path, None).await?;
                    let names = list(&body["data"]).iter();
                    zones.extend(names.map(|d| same(text(&d["customer_name"]))));
                    if page >= body["pages"].as_i64().unwrap_or(1) {
                        break;
                    }
                }
                zones
            }
            _ => match self.get("zone") {
                "" => {
                    let names = self.ovh().await?;
                    let names = names.call(Method::GET, "/domain/zone", None).await?;
                    list(&names).iter().map(|z| same(text(z))).collect()
                }
                zone => vec![same(zone.into())],
            },
        };
        zones.sort_by(|a, b| a.name.cmp(&b.name));
        Ok(zones)
    }

    async fn zone(&self, id: &str) -> AppResult<Zone> {
        let zones = self.zones().await?;
        zones
            .into_iter()
            .find(|z| z.id == id)
            .ok_or(AppError::NotFound)
    }

    async fn records(&self, zone: &Zone) -> AppResult<(Vec<Record>, usize)> {
        let id = encode(&zone.id);
        let mut left_out = 0;
        let mut records: Vec<Record> = match self.kind.id {
            "cloudflare" => {
                let path = format!("/zones/{id}/dns_records");
                let all = self.cloudflare_all(&path).await?;
                all.iter().map(cloudflare_record).collect()
            }
            "route53" => {
                let path = format!("/2013-04-01/hostedzone/{id}/rrset");
                let (mut all, mut next) = (Vec::new(), [const { String::new() }; 3]);
                loop {
                    let query = [
                        ("name", next[0].as_str()),
                        ("type", next[1].as_str()),
                        ("identifier", next[2].as_str()),
                    ];
                    let body = self
                        .route53(Method::GET, &path, &query, String::new())
                        .await?;
                    let doc = self.xml(&body)?;
                    let (records, skipped) = route53_records(&doc);
                    all.extend(records);
                    left_out += skipped;
                    next = ["NextRecordName", "NextRecordType", "NextRecordIdentifier"]
                        .map(|name| child(doc.root_element(), name).to_string());
                    if next[0].is_empty() {
                        break all;
                    }
                }
            }
            "porkbun" => {
                let body = self
                    .porkbun(&format!("/dns/retrieve/{id}"), json!({}))
                    .await?;
                let record = |r: &Value| {
                    let (kind, content) = (text(&r["type"]), text(&r["content"]));
                    let priority = text(&r["prio"]);
                    Record {
                        id: text(&r["id"]),
                        name: text(&r["name"]),
                        content: match kind.as_str() {
                            "MX" | "SRV" if !priority.is_empty() => {
                                format!("{priority} {content}")
                            }
                            _ => content,
                        },
                        kind,
                        ttl: text(&r["ttl"]).parse().unwrap_or(0),
                        proxied: None,
                    }
                };
                list(&body["records"]).iter().map(record).collect()
            }
            "infomaniak" => {
                let path = format!("/2/zones/{id}/records?with=records_description");
                let body = self.infomaniak(Method::GET, &path, None).await?;
                let record = |r: &Value| {
                    let target = text(&r["target"]);
                    let plain = serde_json::from_str::<String>(&target);
                    Record {
                        id: text(&r["id"]),
                        kind: text(&r["type"]),
                        name: under(&text(&r["source"]), &zone.name),
                        content: plain.unwrap_or(target),
                        ttl: text(&r["ttl"]).parse().unwrap_or(0),
                        proxied: None,
                    }
                };
                list(&body["data"]).iter().map(record).collect()
            }
            _ => {
                let ovh = &self.ovh().await?;
                let path = &format!("/domain/zone/{id}/record");
                let ids = ovh.call(Method::GET, path, None).await?;
                let ids: Vec<String> = list(&ids).iter().map(text).collect();
                let records = ids.into_iter().map(|record| async move {
                    let path = format!("{path}/{record}");
                    ovh.call(Method::GET, &path, None).await
                });
                let all: Vec<Value> = stream::iter(records).buffered(8).try_collect().await?;
                all.iter().map(|r| ovh_record(r, &zone.name)).collect()
            }
        };
        records.sort_by(|a, b| (&a.name, &a.kind, &a.content).cmp(&(&b.name, &b.kind, &b.content)));
        Ok((records, left_out))
    }

    /// Creates the record, or changes the one it is given as `old`.
    async fn save(&self, zone: &Zone, r: &Record, old: Option<&Record>) -> AppResult<()> {
        let id = encode(&zone.id);
        let record = old.map(|o| encode(&o.id)).unwrap_or_default();
        match self.kind.id {
            "cloudflare" => {
                let path = format!("/zones/{id}/dns_records");
                let (method, path) = match old {
                    Some(_) => (Method::PATCH, format!("{path}/{record}")),
                    None => (Method::POST, path),
                };
                self.cloudflare(method, &path, Some(cloudflare_body(r)))
                    .await?;
            }
            "route53" => {
                let changes = match old {
                    None => vec![route53_change("CREATE", r)],
                    Some(o) if o.id == r.id => vec![route53_change("UPSERT", r)],
                    Some(o) => vec![route53_change("DELETE", o), route53_change("CREATE", r)],
                };
                self.route53_change(zone, &changes).await?;
            }
            "porkbun" => {
                let path = match old {
                    Some(_) => format!("/dns/edit/{id}/{record}"),
                    None => format!("/dns/create/{id}"),
                };
                self.porkbun(&path, porkbun_body(r, &zone.name)).await?;
            }
            "infomaniak" => {
                let path = format!("/2/zones/{id}/records");
                let (method, path) = match old {
                    Some(_) => (Method::PUT, format!("{path}/{record}")),
                    None => (Method::POST, path),
                };
                self.infomaniak(method, &path, Some(infomaniak_body(r, &zone.name)))
                    .await?;
            }
            _ => self.ovh().await?.save(zone, r, old).await?,
        }
        Ok(())
    }

    async fn delete(&self, zone: &Zone, old: &Record) -> AppResult<()> {
        let (id, record) = (encode(&zone.id), encode(&old.id));
        match self.kind.id {
            "cloudflare" => {
                let path = format!("/zones/{id}/dns_records/{record}");
                self.cloudflare(Method::DELETE, &path, None).await?;
            }
            "route53" => {
                self.route53_change(zone, &[route53_change("DELETE", old)])
                    .await?;
            }
            "porkbun" => {
                self.porkbun(&format!("/dns/delete/{id}/{record}"), json!({}))
                    .await?;
            }
            "infomaniak" => {
                let path = format!("/2/zones/{id}/records/{record}");
                self.infomaniak(Method::DELETE, &path, None).await?;
            }
            _ => {
                let ovh = self.ovh().await?;
                let path = format!("/domain/zone/{id}/record/{record}");
                ovh.call(Method::DELETE, &path, None).await?;
                ovh.publish(&id).await?;
            }
        }
        Ok(())
    }
}

struct Ovh<'a> {
    provider: &'a Provider,
    base: &'static str,
    /// OVH refuses signatures that are more than some seconds off its own clock.
    skew: i64,
}

impl Ovh<'_> {
    async fn call(&self, method: Method, path: &str, body: Option<Value>) -> AppResult<Value> {
        let p = self.provider;
        let url = format!("{}{path}", self.base);
        let body = body.map(|b| b.to_string()).unwrap_or_default();
        let time = chrono::Utc::now().timestamp() + self.skew;
        let (secret, consumer) = (p.get("applicationSecret"), p.get("consumerKey"));
        let signed = format!("{secret}+{consumer}+{method}+{url}+{body}+{time}");
        let request = HTTP
            .request(method, url)
            .header("content-type", "application/json")
            .header("X-Ovh-Application", p.get("applicationKey"))
            .header("X-Ovh-Consumer", consumer)
            .header("X-Ovh-Timestamp", time)
            .header(
                "X-Ovh-Signature",
                format!("$1${}", hex::encode(Sha1::digest(signed))),
            )
            .body(body);
        p.ask(request).await
    }

    /// OVH serves changes only after this call.
    async fn publish(&self, zone: &str) -> AppResult<()> {
        let path = format!("/domain/zone/{zone}/refresh");
        match self.call(Method::POST, &path, None).await {
            Err(AppError::BadRequest(reason)) => bad(format!(
                "The change is saved at OVH, but not yet served. The next change to this zone publishes it too. {reason}"
            )),
            other => other.map(|_| ()),
        }
    }

    async fn create(&self, zone: &Zone, r: &Record) -> AppResult<()> {
        let mut body = ovh_body(r, &zone.name);
        body["fieldType"] = r.kind.as_str().into();
        let path = format!("/domain/zone/{}/record", encode(&zone.id));
        self.call(Method::POST, &path, Some(body)).await?;
        Ok(())
    }

    async fn save(&self, zone: &Zone, r: &Record, old: Option<&Record>) -> AppResult<()> {
        let id = encode(&zone.id);
        match old {
            None => self.create(zone, r).await?,
            Some(o) if o.kind == r.kind => {
                let path = format!("/domain/zone/{id}/record/{}", encode(&o.id));
                self.call(Method::PUT, &path, Some(ovh_body(r, &zone.name)))
                    .await?;
            }
            // The type of a record is fixed. The old one goes first, because a CNAME cannot stand
            // next to other records of the same name.
            Some(o) => {
                let path = format!("/domain/zone/{id}/record/{}", encode(&o.id));
                self.call(Method::DELETE, &path, None).await?;
                if let Err(e) = self.create(zone, r).await {
                    if self.create(zone, o).await.is_err() {
                        return self.provider.fail(format!(
                            "the new record was refused, and the old one could not be put back. Create it again: {} {} {}",
                            o.kind, o.name, o.content
                        ));
                    }
                    self.publish(&id).await?;
                    return Err(e);
                }
            }
        }
        self.publish(&id).await
    }
}

fn kind(id: &str) -> AppResult<&'static Kind> {
    match KINDS.iter().find(|k| k.id == id) {
        Some(kind) => Ok(kind),
        None => bad("Choose a provider from the list."),
    }
}

async fn all(app: &App, org: &str) -> AppResult<Vec<Provider>> {
    let rows = sqlx::query(
        r#"select "dnsProviderId", name, "providerType"::text, config from dns_provider
           where "organizationId" = $1 order by name"#,
    )
    .bind(org)
    .fetch_all(&app.pool)
    .await?;
    rows.iter()
        .map(|r| {
            Ok(Provider {
                id: r.get(0),
                name: r.get(1),
                kind: kind(r.get(2))?,
                config: r.get(3),
            })
        })
        .collect()
}

async fn find(app: &App, org: &str, id: &str) -> AppResult<Provider> {
    let providers = all(app, org).await?;
    providers
        .into_iter()
        .find(|p| p.id == id)
        .ok_or(AppError::NotFound)
}

fn fields(kind: &Kind, saved: Option<&Provider>) -> Html {
    html! {
        input type="hidden" name="kind" value=(kind.id);
        p.muted { (kind.hint) }
        label { "Name" input name="name" required maxlength="64" pattern="[a-zA-Z0-9_-]+" autocapitalize="off" value=(saved.map_or("", |p| &p.name)); }
        @for f in kind.fields {
            @let value = saved.map_or("", |p| p.get(f.key));
            @if f.key == "endpoint" {
                label { (f.label) select name=(f.key) { @for (id, _) in OVH { option value=(id) selected[id == value] { (id) } } } }
            } @else if f.secret {
                label { (f.label) input name=(f.key) type="password" autocomplete="new-password" required[saved.is_none()]
                    placeholder=[saved.map(|_| "Saved. Leave empty to keep it.")]; }
            } @else {
                label { (f.label) input name=(f.key) required[f.required] value=(value) autocapitalize="off"; }
            }
        }
    }
}

#[derive(Deserialize)]
pub struct NewKind {
    #[serde(default)]
    new: String,
}

pub async fn list_providers(
    State(app): State<App>,
    actor: Actor,
    Query(query): Query<NewKind>,
) -> AppResult<Html> {
    let providers = all(&app, &actor.org_id).await?;
    Ok(ui::page(
        &actor,
        "DNS Providers",
        html! {
            p { "Edit the DNS records of your domains here, without the website of the provider." }
            @for p in &providers {
                h2 { a href=(format!("/dns/{}", p.id)) { (p.name) } }
                p { (p.kind.name) }
                details {
                    summary { "Edit" }
                    form method="post" action=(format!("/dns/{}", p.id)) { (fields(p.kind, Some(p))) button { "Save provider" } }
                }
                (ui::action(&format!("/dns/{}/delete", p.id), "Delete",
                    Some("Delete this provider from OpenDeploy? The records at the provider stay."), &[]))
            }
            h2 { "Add a provider" }
            @if let Some(kind) = KINDS.iter().find(|k| k.id == query.new) {
                form method="post" action="/dns" { h3 { (kind.name) } (fields(kind, None)) button { "Add provider" } }
                p { a href="/dns" { "Another provider" } }
            } @else {
                form method="get" action="/dns" {
                    label { "Provider" select name="new" { @for k in &KINDS { option value=(k.id) { (k.name) } } } }
                    button { "Continue" }
                }
            }
        },
    ))
}

/// The name and the settings. `old` provides the secrets that were left empty.
fn read_provider(
    form: &[(String, String)],
    old: Option<&Provider>,
) -> AppResult<(String, &'static Kind, Value)> {
    let get = |key: &str| {
        let pair = form.iter().find(|(k, _)| k == key);
        pair.map_or("", |(_, v)| v.trim())
    };
    let name = get("name");
    let fits = |c: char| c.is_ascii_alphanumeric() || "-_".contains(c);
    if name.is_empty() || name.len() > 64 || !name.chars().all(fits) {
        return bad("Use only letters, digits, dashes and underscores in the name.");
    }
    let kind = kind(get("kind"))?;
    if old.is_some_and(|o| o.kind.id != kind.id) {
        return bad("Add a new entry to use another provider.");
    }
    let mut config = json!({"providerType": kind.id});
    for f in kind.fields {
        let value = match (get(f.key), old) {
            ("", Some(old)) if f.secret => old.get(f.key),
            (value, _) => value,
        };
        if value.chars().any(|c| !c.is_ascii_graphic()) {
            return bad(format!("{} is not valid.", f.label));
        }
        if f.key == "endpoint" && !OVH.iter().any(|(id, _)| *id == value) {
            return bad("Choose a region from the list.");
        }
        if !value.is_empty() {
            config[f.key] = value.into();
        } else if f.required {
            return bad(format!("{} is missing.", f.label));
        }
    }
    Ok((name.into(), kind, config))
}

fn taken(e: sqlx::Error) -> AppError {
    match e.as_database_error() {
        Some(e) if e.is_unique_violation() => {
            AppError::BadRequest("Another provider already has this name.".into())
        }
        _ => e.into(),
    }
}

pub async fn create(
    State(app): State<App>,
    actor: Actor,
    Form(form): Form<Vec<(String, String)>>,
) -> AppResult<Redirect> {
    let (name, kind, config) = read_provider(&form, None)?;
    let id = random(21);
    let provider = Provider {
        id: id.clone(),
        name,
        kind,
        config,
    };
    provider.zones().await?;
    sqlx::query(
        r#"insert into dns_provider ("dnsProviderId", name, "providerType", config, "organizationId", "createdAt")
           values ($1, $2, $3::"DnsProviderType", $4, $5, $6)"#,
    )
    .bind(&id)
    .bind(provider.name)
    .bind(kind.id)
    .bind(provider.config)
    .bind(&actor.org_id)
    .bind(now_iso())
    .execute(&app.pool)
    .await
    .map_err(taken)?;
    Ok(Redirect::to(&format!("/dns/{id}")))
}

pub async fn update(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(form): Form<Vec<(String, String)>>,
) -> AppResult<Redirect> {
    let old = find(&app, &actor.org_id, &id).await?;
    let (name, _, config) = read_provider(&form, Some(&old))?;
    let new = Provider {
        name,
        config,
        ..old
    };
    new.zones().await?;
    sqlx::query(r#"update dns_provider set name = $2, config = $3 where "dnsProviderId" = $1"#)
        .bind(&id)
        .bind(new.name)
        .bind(new.config)
        .execute(&app.pool)
        .await
        .map_err(taken)?;
    Ok(Redirect::to("/dns"))
}

pub async fn delete(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
) -> AppResult<Redirect> {
    find(&app, &actor.org_id, &id).await?;
    sqlx::query(r#"delete from dns_provider where "dnsProviderId" = $1"#)
        .bind(&id)
        .execute(&app.pool)
        .await?;
    Ok(Redirect::to("/dns"))
}

fn zone_url(provider: &str, zone: &str) -> String {
    format!("/dns/{provider}/zone?zone={}", encode(zone))
}

pub async fn zones(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
) -> AppResult<Html> {
    let provider = find(&app, &actor.org_id, &id).await?;
    let zones = provider.zones().await?;
    Ok(ui::page(
        &actor,
        &provider.name,
        html! {
            p { a href="/dns" { "All providers" } }
            @if zones.is_empty() { p.muted { "The keys give access to no domains." } }
            ul { @for z in &zones { li { a href=(zone_url(&id, &z.id)) { (z.name) } } } }
        },
    ))
}

#[derive(Deserialize)]
pub struct ZoneQuery {
    zone: String,
    #[serde(default)]
    edit: String,
}

/// Known addresses, offered for A and AAAA records.
async fn addresses(app: &App, org: &str) -> AppResult<Vec<(String, String)>> {
    let rows = sqlx::query(
        r#"select "serverIp", 'This OpenDeploy server' from "webServerSettings" where coalesce("serverIp", '') <> ''
           union all select "ipAddress", name from server where "organizationId" = $1"#,
    )
    .bind(org)
    .fetch_all(&app.pool)
    .await?;
    Ok(rows.iter().map(|r| (r.get(0), r.get(1))).collect())
}

pub async fn zone(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Query(query): Query<ZoneQuery>,
) -> AppResult<Html> {
    let provider = find(&app, &actor.org_id, &id).await?;
    let zone = provider.zone(&query.zone).await?;
    let (records, left_out) = provider.records(&zone).await?;
    let addresses = addresses(&app, &actor.org_id).await?;
    let old = records.iter().find(|r| r.id == query.edit);
    let new = Record::default();
    let shown = old.unwrap_or(&new);
    let several = provider.kind.id == "route53";
    let editable = |r: &Record| TYPES.iter().any(|(kind, _)| *kind == r.kind);
    let url = zone_url(&id, &zone.id);
    Ok(ui::page(
        &actor,
        &zone.name,
        html! {
            p { a href=(format!("/dns/{id}")) { "All domains of " (provider.name) } }
            h2 { @if old.is_some() { "Edit the record" } @else { "New record" } }
            form method="post" action=(format!("/dns/{id}/records")) {
                input type="hidden" name="zone" value=(zone.id);
                input type="hidden" name="record" value=(shown.id);
                label { "Type" select name="kind" { @for (kind, example) in TYPES { option value=(kind) selected[kind == shown.kind] { (kind) ", such as " (example) } } } }
                label { "Name. Empty or @ stands for " (zone.name) " itself." input name="name" maxlength="255" autocapitalize="off" value=(below(&shown.name, &zone.name)) placeholder="www"; }
                @if several {
                    label { "Value. Write several values on lines of their own." textarea name="content" rows="3" required spellcheck="false" { (shown.content) } }
                } @else {
                    label { "Value" input name="content" required maxlength="4096" autocapitalize="off" value=(shown.content) list="addresses"; }
                    datalist id="addresses" { @for (ip, name) in &addresses { option value=(ip) { (name) } } }
                }
                label { "Seconds that others may remember it. Empty for the default." input name="ttl" type="number" min="1" max="604800" value=[(shown.ttl > 0).then_some(shown.ttl)]; }
                @if provider.kind.id == "cloudflare" {
                    label.check { input type="checkbox" name="proxied" value="on" checked[shown.proxied == Some(true)]; "Send visitors through Cloudflare (A, AAAA and CNAME)" }
                }
                button { "Save record" }
                @if old.is_some() { " " a href=(url) { "Cancel" } }
            }
            @if several && !addresses.is_empty() {
                p.muted { "Your servers: " @for (i, (ip, name)) in addresses.iter().enumerate() { @if i > 0 { ", " } (ip) " (" (name) ")" } }
            }
            h2 { "Records" }
            @if left_out > 0 { p.muted { (left_out) " records are aliases or have routing rules. They are not shown here; edit them at AWS." } }
            (ui::table(&["Name", "Type", "Value", "Seconds", ""], html! {
                @for r in &records { tr {
                    td { (r.name) }
                    td { (r.kind) @if r.proxied == Some(true) { " " (ui::badge("proxied")) } }
                    td.pre { (r.content) }
                    td { @if r.ttl > 0 { (r.ttl) } @else { "default" } }
                    td {
                        @if editable(r) {
                            a href=(format!("{url}&edit={}", encode(&r.id))) { "Edit" } " "
                            (ui::action(&format!("/dns/{id}/records/delete"), "Delete", Some(&format!("Delete the {} record of {}?", r.kind, r.name)), &[("zone", &zone.id), ("record", &r.id)]))
                        }
                    }
                } }
            }))
        },
    ))
}

#[derive(Deserialize)]
pub struct RecordInput {
    zone: String,
    #[serde(default)]
    record: String,
    kind: String,
    name: String,
    content: String,
    #[serde(default)]
    ttl: String,
    #[serde(default)]
    proxied: String,
}

fn check_value(kind: &str, value: &str) -> AppResult<()> {
    let parts: Vec<&str> = value.split_whitespace().collect();
    let numbers = |n: usize| parts.iter().take(n).all(|p| p.parse::<u16>().is_ok());
    let host = |h: &str| !h.is_empty() && !h.contains(char::is_whitespace);
    let fits = match kind {
        "A" => value.parse::<Ipv4Addr>().is_ok(),
        "AAAA" => value.parse::<Ipv6Addr>().is_ok(),
        "CNAME" | "NS" | "PTR" => host(value),
        "MX" => parts.len() == 2 && numbers(1),
        "SRV" => parts.len() == 4 && numbers(3),
        "CAA" => parts.len() >= 3 && numbers(1),
        "TXT" => !value.is_empty() && !value.chars().any(char::is_control),
        _ => return bad("Choose a type from the list."),
    };
    if fits {
        return Ok(());
    }
    let example = TYPES.iter().find(|(k, _)| *k == kind).map_or("", |t| t.1);
    bad(format!(
        "The value of this type must look like this: {example}"
    ))
}

fn read_record(i: &RecordInput, provider: &Provider, zone: &Zone) -> AppResult<Record> {
    let short = i.name.trim().trim_end_matches('.');
    if short.len() > 255
        || short
            .chars()
            .any(|c| c.is_whitespace() || c.is_control() || c == '/')
    {
        return bad("The name is not valid.");
    }
    let name = under(below(short, &zone.name), &zone.name).to_ascii_lowercase();
    let lines: Vec<&str> = i
        .content
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .collect();
    if lines.is_empty() {
        return bad("The value is missing.");
    }
    if lines.len() > 1 && provider.kind.id != "route53" {
        return bad("Create a record of its own for every value.");
    }
    for line in &lines {
        check_value(&i.kind, line)?;
    }
    let ttl = match i.ttl.trim() {
        "" => 0,
        ttl => match ttl.parse() {
            Ok(ttl @ 1..=604_800) => ttl,
            _ => return bad("The seconds must be a number from 1 to 604800."),
        },
    };
    let on_cloudflare = provider.kind.id == "cloudflare" && may_proxy(&i.kind);
    Ok(Record {
        id: match provider.kind.id {
            "route53" => format!("{}:{name}", i.kind),
            _ => String::new(),
        },
        kind: i.kind.clone(),
        name,
        content: lines.join("\n"),
        ttl,
        proxied: on_cloudflare.then_some(i.proxied == "on"),
    })
}

async fn existing(provider: &Provider, zone: &Zone, id: &str) -> AppResult<Record> {
    let (records, _) = provider.records(zone).await?;
    match records.into_iter().find(|r| r.id == id) {
        Some(record) => Ok(record),
        None => bad("This record is gone. Somebody may have changed it in the meantime."),
    }
}

pub async fn save_record(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(i): Form<RecordInput>,
) -> AppResult<Redirect> {
    let provider = find(&app, &actor.org_id, &id).await?;
    let zone = provider.zone(&i.zone).await?;
    let record = read_record(&i, &provider, &zone)?;
    let old = match i.record.as_str() {
        "" => None,
        id => Some(existing(&provider, &zone, id).await?),
    };
    provider.save(&zone, &record, old.as_ref()).await?;
    Ok(Redirect::to(&zone_url(&id, &zone.id)))
}

#[derive(Deserialize)]
pub struct RecordId {
    zone: String,
    record: String,
}

pub async fn delete_record(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(i): Form<RecordId>,
) -> AppResult<Redirect> {
    let provider = find(&app, &actor.org_id, &id).await?;
    let zone = provider.zone(&i.zone).await?;
    let old = existing(&provider, &zone, &i.record).await?;
    provider.delete(&zone, &old).await?;
    Ok(Redirect::to(&zone_url(&id, &zone.id)))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn record(kind: &str, name: &str, content: &str) -> Record {
        Record {
            kind: kind.into(),
            name: name.into(),
            content: content.into(),
            ..Default::default()
        }
    }

    #[test]
    fn names_are_split_at_the_zone_only() {
        assert_eq!(below("a.b.example.com", "example.com"), "a.b");
        assert_eq!(below("example.com", "example.com"), "");
        assert_eq!(below("notexample.com", "example.com"), "notexample.com");
        assert_eq!(under("@", "example.com"), "example.com");
    }

    #[test]
    fn route53_texts_are_quoted_and_split() {
        assert_eq!(quoted_text(r#"a "b" \ é"#), r#""a \"b\" \\ \303\251""#);
        assert_eq!(quoted_text(r#""a" "b""#), r#""a" "b""#);
        let long = quoted_text(&"x".repeat(300));
        assert_eq!(long.len(), 300 + 5);
        assert_eq!(
            readable_name(r"\052.a\056b.example.com."),
            r"*.a\056b.example.com"
        );
    }

    #[test]
    fn route53_leaves_out_what_it_cannot_edit() {
        let xml = r#"<R xmlns="x"><ResourceRecordSets>
            <ResourceRecordSet><Name>a.e.com.</Name><Type>A</Type><TTL>60</TTL><ResourceRecords><ResourceRecord><Value>1.1.1.1</Value></ResourceRecord><ResourceRecord><Value>2.2.2.2</Value></ResourceRecord></ResourceRecords></ResourceRecordSet>
            <ResourceRecordSet><Name>b.e.com.</Name><Type>A</Type><AliasTarget><DNSName>x</DNSName></AliasTarget></ResourceRecordSet>
            <ResourceRecordSet><Name>c.e.com.</Name><Type>A</Type><SetIdentifier>eu</SetIdentifier><TTL>60</TTL><ResourceRecords><ResourceRecord><Value>1.1.1.1</Value></ResourceRecord></ResourceRecords></ResourceRecordSet>
            </ResourceRecordSets></R>"#;
        let (records, left_out) = route53_records(&roxmltree::Document::parse(xml).unwrap());
        assert_eq!((records.len(), left_out), (1, 2));
        assert_eq!(records[0].content, "1.1.1.1\n2.2.2.2");
    }

    #[test]
    fn bodies_fit_the_providers() {
        let mx = record("MX", "example.com", "5 mail.example.com");
        let cloudflare = cloudflare_body(&mx);
        assert_eq!(
            (&cloudflare["priority"], &cloudflare["content"]),
            (&json!(5), &json!("mail.example.com"))
        );
        let caa = cloudflare_body(&record(
            "CAA",
            "example.com",
            r#"0 issue "letsencrypt.org""#,
        ));
        assert_eq!(caa["data"]["value"], "letsencrypt.org");
        assert_eq!(porkbun_body(&mx, "example.com")["prio"], "5");
        assert_eq!(
            ovh_body(&mx, "example.com")["target"],
            "5 mail.example.com."
        );
        assert_eq!(
            ovh_body(&record("A", "a.example.com", "1.2.3.4"), "example.com")["target"],
            "1.2.3.4"
        );
        let txt = infomaniak_body(&record("TXT", "example.com", "a b"), "example.com");
        assert_eq!(
            (&txt["source"], &txt["target"]),
            (&json!("."), &json!("\"a b\""))
        );
    }

    #[test]
    fn values_are_checked() {
        for (kind, example) in TYPES {
            assert!(check_value(kind, example).is_ok(), "{kind}");
        }
        for (kind, value) in [
            ("A", "2001:db8::1"),
            ("MX", "mail.example.com"),
            ("SRV", "1 2 host"),
            ("CAA", "0 issue"),
            ("CNAME", "a b"),
            ("SOA", "x"),
        ] {
            assert!(check_value(kind, value).is_err(), "{kind}");
        }
    }
}
