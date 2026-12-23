use axum::Form;
use axum::extract::{Path, State};
use axum::response::Redirect;
use maud::{Html, html};
use rustls::pki_types::pem::PemObject;
use rustls::pki_types::{CertificateDer, PrivateKeyDer};
use serde::Deserialize;
use serde_json::json;
use sqlx::Row;
use x509_parser::prelude::*;

use crate::access::Actor;
use crate::error::{AppResult, bad};
use crate::exec::Target;
use crate::orgs::clean_name;
use crate::traefik::{self, DYNAMIC};
use crate::util::{app_name, is_docker_name, quote, random};
use crate::{App, servers, ui};

struct Info {
    names: Vec<String>,
    expires: chrono::DateTime<chrono::Utc>,
}

fn read(chain: &str) -> Option<Info> {
    let first = CertificateDer::pem_slice_iter(chain.as_bytes())
        .next()?
        .ok()?;
    let (_, cert) = X509Certificate::from_der(&first).ok()?;
    let mut names: Vec<String> = Vec::new();
    if let Ok(Some(alt)) = cert.subject_alternative_name() {
        for name in &alt.value.general_names {
            if let GeneralName::DNSName(name) = name {
                names.push(name.to_string());
            }
        }
    }
    let expires = chrono::DateTime::from_timestamp(cert.validity().not_after.timestamp(), 0)?;
    Some(Info { names, expires })
}

// The provider is deprecated for lacking post-quantum key exchange, which comparing two keys does not use.
#[allow(deprecated)]
fn matches(chain: &str, key: &str) -> bool {
    let Ok(chain) = CertificateDer::pem_slice_iter(chain.as_bytes()).collect::<Result<Vec<_>, _>>()
    else {
        return false;
    };
    let Ok(key) = PrivateKeyDer::from_pem_slice(key.as_bytes()) else {
        return false;
    };
    rustls::sign::CertifiedKey::from_der(chain, key, &rustls::crypto::ring::default_provider())
        .is_ok_and(|c| c.keys_match().is_ok())
}

fn pem_fields() -> Html {
    html! {
        label { "Certificate chain (PEM)" textarea name="chain" required spellcheck="false" placeholder="-----BEGIN CERTIFICATE-----" {} }
        label { "Private key (PEM)" textarea name="key" required spellcheck="false" autocomplete="off" {} }
    }
}

pub async fn list(State(app): State<App>, actor: Actor) -> AppResult<Html> {
    let rows = sqlx::query(
        r#"select c."certificateId", c.name, c."certificateData", coalesce(s.name, 'This server')
           from certificate c left join server s on s."serverId" = c."serverId"
           where c."organizationId" = $1 order by c.name"#,
    )
    .bind(&actor.org_id)
    .fetch_all(&app.pool)
    .await?;
    let servers = servers::options(&app, &actor).await?;
    Ok(ui::page(
        &actor,
        "Certificates",
        html! {
            p.muted { "Only needed for your own certificates. Let's Encrypt certificates are made and renewed by Traefik." }
            @if !rows.is_empty() {
                (ui::table(&["Name", "Domains", "Expires", "Server", ""], html! {
                    @for r in &rows {
                        @let info = read(r.get(2));
                        tr {
                            td { (r.get::<String, _>(1)) }
                            td { @if let Some(i) = &info { (i.names.join(", ")) } }
                            td { @if let Some(i) = &info {
                                (i.expires.format("%Y-%m-%d")) " "
                                @if i.expires < chrono::Utc::now() { span class="badge bad" { "expired" } }
                            } }
                            td { (r.get::<String, _>(3)) }
                            td {
                                details {
                                    summary { "Replace" }
                                    form method="post" action=(format!("/certificates/{}", r.get::<String, _>(0))) {
                                        label { "Name" input name="name" required maxlength="100" value=(r.get::<String, _>(1)); }
                                        (pem_fields())
                                        button { "Replace certificate" }
                                    }
                                }
                                (ui::action(&format!("/certificates/{}/delete", r.get::<String, _>(0)), "Delete", Some("Delete this certificate? Domains that use it stop working over HTTPS."), &[]))
                            }
                        }
                    }
                }))
            }
            h2 { "Add a certificate" }
            @if servers.is_empty() { p { a href="/servers" { "Add a server" } " first." } } @else {
                form method="post" action="/certificates" {
                    label { "Name" input name="name" required maxlength="100"; }
                    label { "Server" select name="server" { @for (id, name) in &servers { option value=(id) { (name) } } } }
                    (pem_fields())
                    button { "Add certificate" }
                }
            }
        },
    ))
}

/// The cleaned texts of a certificate and its key, if they fit together and are still valid.
fn check(chain: &str, key: &str) -> AppResult<(String, String)> {
    let clean = |s: &str| format!("{}\n", s.replace('\r', "").trim());
    let (chain, key) = (clean(chain), clean(key));
    let Some(info) = read(&chain) else {
        return bad("The certificate is not valid PEM text.");
    };
    if !matches(&chain, &key) {
        return bad("The private key is not valid or does not belong to this certificate.");
    }
    if info.expires < chrono::Utc::now() {
        return bad("This certificate has already expired.");
    }
    Ok((chain, key))
}

/// The folder of a certificate and the server it is on.
async fn place(app: &App, actor: &Actor, id: &str) -> AppResult<(String, Target)> {
    let row = sqlx::query(r#"select "certificatePath", "serverId" from certificate where "certificateId" = $1 and "organizationId" = $2"#)
        .bind(id)
        .bind(&actor.org_id)
        .fetch_one(&app.pool)
        .await?;
    let folder: String = row.get(0);
    if !is_docker_name(&folder) {
        return bad("This certificate has an invalid folder name.");
    }
    let server: Option<String> = row.get(1);
    let (_, target) = servers::open(app, actor, server.as_deref().unwrap_or("local")).await?;
    Ok((folder, target))
}

#[derive(Deserialize)]
pub struct CertInput {
    name: String,
    server: String,
    chain: String,
    key: String,
}

pub async fn create(
    State(app): State<App>,
    actor: Actor,
    Form(i): Form<CertInput>,
) -> AppResult<Redirect> {
    let name = clean_name(&i.name)?;
    let (chain, key) = check(&i.chain, &i.key)?;
    let (_, target) = servers::open(&app, &actor, &i.server).await?;
    let folder = app_name(name);
    let dir = format!("{DYNAMIC}/certificates/{folder}");
    let (crt, private) = (format!("{dir}/chain.crt"), format!("{dir}/privkey.key"));
    traefik::write(&target, &crt, &chain).await?;
    traefik::write(&target, &private, &key).await?;
    let config = json!({"tls": {"certificates": [{"certFile": crt, "keyFile": private}]}});
    traefik::write(
        &target,
        &format!("{dir}/certificate.yml"),
        &config.to_string(),
    )
    .await?;
    traefik::reload(&target).await?;
    sqlx::query(
        r#"insert into certificate ("certificateId", name, "certificateData", "privateKey", "certificatePath", "autoRenew", "serverId", "organizationId")
           values ($1, $2, $3, $4, $5, false, $6, $7)"#,
    )
    .bind(random(21))
    .bind(name)
    .bind(&chain)
    .bind(&key)
    .bind(&folder)
    .bind((i.server != "local").then_some(&i.server))
    .bind(&actor.org_id)
    .execute(&app.pool)
    .await?;
    Ok(Redirect::to("/certificates"))
}

#[derive(Deserialize)]
pub struct ReplaceInput {
    name: String,
    chain: String,
    key: String,
}

pub async fn replace(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(i): Form<ReplaceInput>,
) -> AppResult<Redirect> {
    let name = clean_name(&i.name)?;
    let (chain, key) = check(&i.chain, &i.key)?;
    let (folder, target) = place(&app, &actor, &id).await?;
    let dir = format!("{DYNAMIC}/certificates/{folder}");
    traefik::write(&target, &format!("{dir}/chain.crt"), &chain).await?;
    traefik::write(&target, &format!("{dir}/privkey.key"), &key).await?;
    traefik::reload(&target).await?;
    sqlx::query(r#"update certificate set name = $1, "certificateData" = $2, "privateKey" = $3 where "certificateId" = $4"#)
        .bind(name)
        .bind(&chain)
        .bind(&key)
        .bind(&id)
        .execute(&app.pool)
        .await?;
    Ok(Redirect::to("/certificates"))
}

pub async fn delete(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
) -> AppResult<Redirect> {
    let (folder, target) = place(&app, &actor, &id).await?;
    target
        .root(&format!(
            "rm -rf {}",
            quote(&format!("{DYNAMIC}/certificates/{folder}"))
        ))
        .await?
        .ok()?;
    traefik::reload(&target).await?;
    sqlx::query(r#"delete from certificate where "certificateId" = $1"#)
        .bind(&id)
        .execute(&app.pool)
        .await?;
    Ok(Redirect::to("/certificates"))
}
