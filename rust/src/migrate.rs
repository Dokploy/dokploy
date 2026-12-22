use anyhow::{Context, Result};
use include_dir::{Dir, include_dir};
use serde::Deserialize;
use sha2::{Digest, Sha256};
use sqlx::{AssertSqlSafe, PgPool};

static DRIZZLE: Dir = include_dir!("$CARGO_MANIFEST_DIR/../apps/dokploy/drizzle");

#[derive(Deserialize)]
struct Journal {
    entries: Vec<Entry>,
}

#[derive(Deserialize)]
struct Entry {
    when: i64,
    tag: String,
}

/// Applies the same migration files as the TypeScript build and records them the way
/// drizzle does, so either build can be started against one database.
pub async fn run(pool: &PgPool) -> Result<()> {
    let journal: Journal = serde_json::from_slice(
        DRIZZLE
            .get_file("meta/_journal.json")
            .context("migration journal missing")?
            .contents(),
    )?;

    let mut tx = pool.begin().await?;
    sqlx::query("select pg_advisory_xact_lock(724001)")
        .execute(&mut *tx)
        .await?;
    sqlx::raw_sql(
        r#"create schema if not exists drizzle;
           create table if not exists drizzle.__drizzle_migrations
             (id serial primary key, hash text not null, created_at bigint);"#,
    )
    .execute(&mut *tx)
    .await?;
    let last: Option<i64> =
        sqlx::query_scalar("select max(created_at) from drizzle.__drizzle_migrations")
            .fetch_one(&mut *tx)
            .await?;

    for entry in journal
        .entries
        .iter()
        .filter(|e| last.is_none_or(|l| e.when > l))
    {
        let file = DRIZZLE
            .get_file(format!("{}.sql", entry.tag))
            .with_context(|| format!("migration {} missing", entry.tag))?;
        let sql = file.contents_utf8().context("migration is not UTF-8")?;
        for statement in sql.split("--> statement-breakpoint") {
            if statement.trim().is_empty() {
                continue;
            }
            sqlx::raw_sql(AssertSqlSafe(statement.to_string()))
                .execute(&mut *tx)
                .await
                .with_context(|| format!("migration {} failed", entry.tag))?;
        }
        sqlx::query("insert into drizzle.__drizzle_migrations (hash, created_at) values ($1, $2)")
            .bind(hex::encode(Sha256::digest(file.contents())))
            .bind(entry.when)
            .execute(&mut *tx)
            .await?;
    }

    // Kept out of "public" so drizzle never sees tables it does not know about.
    sqlx::raw_sql(
        r#"create schema if not exists dokploy_rs;
           create table if not exists dokploy_rs.host_key (
             server_id text primary key references public.server("serverId") on delete cascade,
             fingerprint text not null
           );
           create table if not exists dokploy_rs.job (
             id text primary key,
             organization_id text not null references public.organization(id) on delete cascade,
             user_email text not null,
             title text not null,
             status text not null,
             output text not null default '',
             created_at timestamptz not null default now(),
             finished_at timestamptz
           );
           create index if not exists job_org_idx on dokploy_rs.job (organization_id, created_at desc);"#,
    )
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(())
}
