# Dokploy in Rust

A port of Dokploy to a single Rust binary. The web interface is rendered on the server with
[maud](https://maud.lambda.xyz); there is no Node.js at runtime. It uses the same PostgreSQL schema as
the TypeScript build and applies the same migrations from `apps/dokploy/drizzle`.

The port is not complete. The TypeScript build stays the reference until every row below is done.

## Run it

Needs Rust (built and tested with 1.97) and PostgreSQL.

```sh
cd rust
cargo build --release
DATABASE_URL=postgres://user:password@127.0.0.1:5432/dokploy ./target/release/dokploy-rs
```

`HOST` (default `0.0.0.0`) and `PORT` (default `3000`) are optional. Open the address and create the
owner account. Do this straight away: whoever opens a new install first becomes its owner.

Run the binary directly on the host, as root or as a user with passwordless sudo. "This server" manages
the machine the process runs on, so inside a container it would manage that container. Put it behind
HTTPS before using it over the internet.

Back up the database before pointing this build at an existing install.

## Status

| Area | State |
| --- | --- |
| Migrations, owner account, sign-in, sessions | Done |
| Organizations: create, rename, switch, delete | Done |
| Several servers from one install, over SSH with pinned host keys | Done |
| Package updates, install and removal (apt tested; dnf, yum and apk untested) | Done |
| Firewall rules with ufw | Done |
| Run a command as root | Done |
| systemd services, server restart | Written, not yet tried on a systemd machine |
| Docker containers, images, builds, volumes, clean-up | Done |
| PostgreSQL, MySQL, MariaDB, MongoDB, Redis: create, deploy, publish, stop, delete | Done |
| Projects | Basic |
| Applications: Git sources, build packs, deployments, rollbacks | Not started |
| Domains, Traefik, certificates | Not started |
| Docker Compose and templates | Not started |
| Encrypted environment variables, advanced database settings | Not started |
| Backups and schedules | Not started |
| Interactive terminal, file manager | Not started |
| Member invitations and permissions, two-factor sign-in, API keys | Not started |
| Notifications, monitoring | Not started |
| Webhooks and the public API | Not started |

Until these exist, the build refuses rather than guesses: members without the owner or admin role cannot
use it, accounts with two-factor authentication cannot sign in, and databases with advanced settings
cannot be redeployed.

Code under `proprietary` directories has a separate license and is not part of this port.

## Tests

```sh
cargo test
```
