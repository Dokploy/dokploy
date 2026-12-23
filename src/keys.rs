use anyhow::Context;
use axum::Form;
use axum::extract::{Path, State};
use axum::response::Redirect;
use maud::{Html, html};
use russh::keys::ssh_key::LineEnding;
use russh::keys::{Algorithm, PrivateKey, decode_secret_key};
use serde::Deserialize;
use sqlx::Row;

use crate::access::Actor;
use crate::error::{AppError, AppResult, bad};
use crate::orgs::clean_name;
use crate::util::{now_iso, random};
use crate::{App, ui};

/// A shared database may have keys written by a previous version.
pub async fn protect_existing(pool: &sqlx::PgPool) -> anyhow::Result<()> {
    let mut tx = pool.begin().await?;
    let rows = sqlx::query(
        r#"select "sshKeyId", "privateKey" from "ssh-key"
           where "privateKey" <> '' and "privateKey" not like 'ssh:v1:%' for update"#,
    )
    .fetch_all(&mut *tx)
    .await?;
    for row in rows {
        let private = crate::crypto::decrypt_ssh(row.get(1))?;
        sqlx::query(r#"update "ssh-key" set "privateKey" = $1 where "sshKeyId" = $2"#)
            .bind(crate::crypto::encrypt_ssh(&private)?)
            .bind(row.get::<String, _>(0))
            .execute(&mut *tx)
            .await?;
    }
    tx.commit().await?;
    Ok(())
}

pub async fn list(State(app): State<App>, actor: Actor) -> AppResult<Html> {
    let rows = sqlx::query(
        r#"select "sshKeyId", name, "publicKey" from opendeploy.shared_ssh_keys
           where "organizationId" = $1 order by "createdAt" desc"#,
    )
    .bind(&actor.org_id)
    .fetch_all(&app.pool)
    .await?;
    Ok(ui::page(
        &actor,
        "SSH Keys",
        html! {
            p.muted { "Add the public key to ~/.ssh/authorized_keys on each server you want to manage." }
            @if !rows.is_empty() {
                (ui::table(&["Name", "Public key", ""], html! {
                    @for r in &rows {
                        @let name: String = r.get(1);
                        tr {
                            td { (name) }
                            td { code { (r.get::<String, _>(2)) } }
                            td {
                                details { summary { "Rename" } form method="post" action=(format!("/ssh-keys/{}", r.get::<String, _>(0))) {
                                    label { "Name" input name="name" required maxlength="100" value=(name); } button { "Save name" } } }
                                (ui::action(&format!("/ssh-keys/{}/delete", r.get::<String, _>(0)), "Delete",
                                Some(&format!("Delete the SSH key {name}?")), &[]))
                            }
                        }
                    }
                }))
            }
            h2 { "New SSH key" }
            form method="post" action="/ssh-keys" {
                label { "Name" input name="name" required maxlength="100"; }
                label { "Private key (leave empty to generate a new key)"
                    textarea name="private_key" spellcheck="false" autocomplete="off" {} }
                button { "Save key" }
            }
        },
    ))
}

#[derive(Deserialize)]
pub struct KeyInput {
    name: String,
    private_key: String,
}

pub async fn create(
    State(app): State<App>,
    actor: Actor,
    Form(input): Form<KeyInput>,
) -> AppResult<Redirect> {
    if !crate::crypto::ssh_ready() {
        return bad("Set a strong BETTER_AUTH_SECRET before saving SSH keys.");
    }
    let name = clean_name(&input.name)?;
    let pasted = input.private_key.replace('\r', "");
    let (private, key) = if pasted.trim().is_empty() {
        let key = PrivateKey::random(&mut rand::rng(), Algorithm::Ed25519)
            .context("could not generate a key")?;
        let text = key
            .to_openssh(LineEnding::LF)
            .context("could not encode the key")?;
        (text.to_string(), key)
    } else {
        let text = format!("{}\n", pasted.trim());
        match decode_secret_key(&text, None) {
            Ok(key) => (text, key),
            Err(_) => {
                return bad(
                    "That is not a private key this app can read. Keys with a passphrase are not supported.",
                );
            }
        }
    };
    let public = key
        .public_key()
        .to_openssh()
        .context("could not encode the key")?;
    sqlx::query(
        r#"insert into "ssh-key" ("sshKeyId", "privateKey", "publicKey", name, "createdAt", "organizationId")
           values ($1, $2, $3, $4, $5, $6)"#,
    )
    .bind(random(21))
    .bind(crate::crypto::encrypt_ssh(&private)?)
    .bind(public)
    .bind(name)
    .bind(now_iso())
    .bind(&actor.org_id)
    .execute(&app.pool)
    .await?;
    Ok(Redirect::to("/ssh-keys"))
}

#[derive(Deserialize)]
pub struct NameInput {
    name: String,
}

pub async fn rename(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
    Form(i): Form<NameInput>,
) -> AppResult<Redirect> {
    let changed = sqlx::query(
        r#"update opendeploy.shared_ssh_keys set name = $1 where "sshKeyId" = $2 and "organizationId" = $3"#,
    )
    .bind(clean_name(&i.name)?)
    .bind(&id)
    .bind(&actor.org_id)
    .execute(&app.pool)
    .await?;
    if changed.rows_affected() == 0 {
        return Err(AppError::NotFound);
    }
    Ok(Redirect::to("/ssh-keys"))
}

pub async fn delete(
    State(app): State<App>,
    actor: Actor,
    Path(id): Path<String>,
) -> AppResult<Redirect> {
    let used: bool = sqlx::query_scalar(
        r#"select exists(select 1 from server where "sshKeyId" = k."sshKeyId")
               or exists(select 1 from application where "customGitSSHKeyId" = k."sshKeyId")
               or exists(select 1 from compose where "customGitSSHKeyId" = k."sshKeyId")
           from "ssh-key" k where "sshKeyId" = $1 and "organizationId" = $2"#,
    )
    .bind(&id)
    .bind(&actor.org_id)
    .fetch_optional(&app.pool)
    .await?
    .ok_or(AppError::NotFound)?;
    if used {
        return bad("A server or application still uses this key.");
    }
    sqlx::query(r#"delete from "ssh-key" where "sshKeyId" = $1"#)
        .bind(&id)
        .execute(&app.pool)
        .await?;
    Ok(Redirect::to("/ssh-keys"))
}
