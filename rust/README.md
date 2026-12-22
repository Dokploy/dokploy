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

Do not run this and the TypeScript build against the same database at the same time: both would run
every backup and schedule. Backups need Docker on the server they run on, because they use the
`rclone/rclone` image.

Set `TEMPLATES_URL` to use your own template source instead of `https://templates.dokploy.com`.

Set `BETTER_AUTH_SECRET` to a long random value and keep it safe: it encrypts the saved variables. For an
existing install, use the same `BETTER_AUTH_SECRET` or `ENCRYPTION_KEY` as before (`_FILE` variants work
too), or its variables cannot be read.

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
| Encrypted environment variables, shared by project and environment | Done |
| Projects | Basic |
| Applications from a Docker image or a Git address: Dockerfile and static builds, variables, ports, storage, limits, deployment history, going back to an older version | Done |
| Applications: Nixpacks builds | Written; the build itself has not been run to the end yet |
| Applications: GitHub, GitLab, Gitea and Bitbucket accounts, uploaded files | Not started |
| Applications: Railpack, Heroku and Paketo builds, separate registries and build servers, patches, preview deployments | Not started |
| Domains, paths, redirects, password protection, own certificates, a domain for Dokploy itself | Done |
| Traefik: install, update, restart, logs | Done; not tried on a remote server |
| Let's Encrypt certificates | Written; no certificate has been issued in a test yet |
| Editing Traefik files by hand, extra Traefik ports, single sign-on in front of a domain | Not started |
| Docker Compose and Swarm stacks: written in the UI or from Git, variables, files, domains, logs | Done |
| Templates | Done; tried with a local template source, not with templates.dokploy.com |
| Compose: isolated deployments, random names, extra networks, own command, patches | Not started; such services are refused, not deployed wrongly |
| Forms for advanced Swarm settings, MongoDB replica sets, libSQL, vault variables | Not started; saved Swarm settings are applied |
| Backups to S3: databases, databases inside Compose, Docker volumes; timetable, retention, restore | Done |
| Scheduled commands on a server or inside a service | Done |
| Backup and restore of Dokploy itself, libSQL backups, automatic Docker clean-up | Not started; saved ones do not run |
| Terminal on a server and inside containers | Done |
| File manager on a server and inside containers: browse, edit text, upload, download, move, permissions, delete | Done |
| Member invitations and permissions, two-factor sign-in, API keys | Not started |
| Notifications, monitoring | Not started |
| Webhooks and the public API | Not started |

Until these exist, the build refuses rather than guesses: members without the owner or admin role cannot
use it, accounts with two-factor authentication cannot sign in, and services that use a setting marked as
not started cannot be deployed.

The terminal in the browser is [xterm.js](https://github.com/xtermjs/xterm.js) (MIT license), kept in
`assets/xterm`. It is the only third-party script.

Code under `proprietary` directories has a separate license and is not part of this port.

## Tests

```sh
cargo test
```
