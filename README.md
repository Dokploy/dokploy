# OpenDeploy

Deploy applications, databases and Docker Compose services on your own servers. Install it on one VPS
and manage all the others from there over SSH: domains, backups, firewall, packages, files, terminal.

OpenDeploy is a single Rust program. The web interface is rendered on the server with
[maud](https://maud.lambda.xyz); there is no Node.js at runtime. Its data is in PostgreSQL.

It began as a port of [Dokploy](https://github.com/Dokploy/dokploy) and is not affiliated with it. The
TypeScript code it came from is on the `canary` branch. "The TypeScript build" below means that one.

## Install it on a server

On an empty Linux server with systemd, as root:

```sh
git clone --branch feature/secure-vps-connect --single-branch https://github.com/mh-miyad/dokploy.git
cd dokploy
OPENDEPLOY_REF="$(git rev-parse HEAD)" bash install.sh
```

It installs Docker if it is missing, starts PostgreSQL in a container that only this machine can reach,
and runs OpenDeploy as the systemd service `opendeploy`. The settings with the encryption key are in
`/etc/opendeploy.env`: keep a copy of that file. New installations listen on loopback. Put a trusted HTTPS proxy in front of the panel.
Read OPENDEPLOY_SETUP_TOKEN from the host settings to create the first owner. Once an owner exists
the token cannot create another. Remove the token from the settings after setup. Do not expose port 3000.
The commands above select this feature branch explicitly. An ordinary release update can replace it.

It downloads the newest release. Without a release, or when `OPENDEPLOY_REF` names a branch, tag or commit,
it builds from source, which needs 4 GB of memory and swap together. `OPENDEPLOY_BINARY` installs a program you built yourself, and `PORT` changes
the port from 3000. The other servers need nothing but SSH: add them in the web interface.

## Quick Connect

Back up PostgreSQL and keep the original BETTER_AUTH_SECRET separately before trying this branch.
Use a staging instance first. Startup migrates existing SSH private keys to encrypted storage.
Choose a random secret of at least 32 bytes. The same minimum applies to ENCRYPTION_KEY when set.
Environment-variable key exports do not unlock SSH keys. Restores require the original auth secret.
Older releases cannot read the new SSH records. Restore the pre-upgrade snapshot to roll back.

1. Serve the dashboard over HTTPS. Forward the original Host and overwrite X-Forwarded-Proto with
   https at the proxy. The panel accepts Quick Connect from a loopback proxy or the single proxy IP
   set in OPENDEPLOY_TRUSTED_PROXY. Limit backend traffic to that proxy.
2. Sign in as an owner or administrator trusted with the local host. Set up two-factor authentication
   under Account. Select Remote Servers → Quick Connect.
3. Enter the public IP, SSH port, Linux username and the trusted SHA256 host fingerprint.
   Ask the provider for the fingerprint of the host key negotiated by SSH, usually Ed25519.
   Never accept an unverified fingerprint. Private addresses and hostnames are excluded from this form.
4. Enter the VPS password and a fresh authenticator code. This uses SSH password authentication once.
   An SSH key-only server should use the existing key form. Management requires root or passwordless
   sudo and standard Linux tools including flock. It does not change sshd, passwords or sudoers.

| Mode | What happens |
| --- | --- |
| Inspect once | Reads a system snapshot as the SSH user. Saves no connection or key. |
| Existing VPS | Adds one dedicated Ed25519 public key, verifies an independent key login and saves the pinned connection. Leaves packages, containers, volumes and proxy settings alone. |
| Fresh Ubuntu 24.04 | Performs the same enrollment, then starts an Activity job for the Ubuntu Docker and Compose packages, Swarm and dokploy-network. Needs an empty systemd VPS with IPv4 routing and free ports. |

A failed key check triggers cleanup. If the server becomes unreachable, verify the indicated key
in authorized_keys from the provider console. Package installation can partially complete. Review
Activity before retrying and do not reset an existing Swarm. Web routing and ongoing monitoring
remain separate opt-in actions. Existing services are not imported automatically.

Use Settings → Rotate SSH key to replace a managed key without entering the VPS password again.
If cleanup is interrupted, repeat that action to retire the previous public key.
Use Settings → Revoke access and disconnect after moving dependent services. This requires a fresh
authenticator code and a reachable VPS. It removes only the dedicated key and the saved connection.
It does not uninstall packages, undo deployments or kill running processes. Keep an independent
recovery login. For a new host or changed fingerprint, disconnect before reprovisioning.
The browser host terminal and Run as root require a fresh code for each request on managed servers. This is a privileged management
panel. Grant server, Docker and deployment permissions only to people trusted with the host.

## Releases and updates

Pushing a tag such as `v0.2.0` builds that version for x86_64 and aarch64 and publishes it with
`.github/workflows/release.yml`. The Updates page then offers it. An update checks the download,
keeps the program and the database from before in `/var/lib/opendeploy/before-update`, and starts OpenDeploy
again. To go back:

```sh
systemctl stop opendeploy
cd /var/lib/opendeploy/before-update
cp opendeploy /usr/local/bin/opendeploy
docker exec -i opendeploy-postgres sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists' <database.dump
systemctl start opendeploy
```

A program built from source looks for releases in `OPENDEPLOY_REPOSITORY`.

## Run it by hand

Needs Rust (built and tested with 1.97) and PostgreSQL.

```sh
cargo build --release
# Supply DATABASE_URL and a persistent random BETTER_AUTH_SECRET through your secret manager.
# On an empty database also set a random OPENDEPLOY_SETUP_TOKEN (32+ characters).
HOST=127.0.0.1 ./target/release/opendeploy
```

`HOST` (default `0.0.0.0`) and `PORT` (default `3000`) are optional. Use the setup token over a trusted connection to register the owner.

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

## Members

Admins can do everything in their organization. Members see only the services they were given. Give
access only to people you trust with the server: someone who can change a service, or who may use Docker,
can also reach other data on the machine it runs on.

Only the first organization and its owner can manage "this server". Every organization can add its own.

If you cannot sign in, run one of these on the server with the same environment variables. Without an
email address they act on the owner.

```sh
opendeploy reset-password [EMAIL]
opendeploy reset-2fa [EMAIL]
```

## Moving from the TypeScript build

Monitoring has to be turned on again for each server, because it no longer uses the settings of the
monitoring container. That container can be removed.

The nightly Docker clean-up stays on where it was on. It now keeps the images of older versions of your
applications, so that going back to them works, and it runs at 23:50 UTC.

A new install does not start on a server where Dokploy runs. To move, make a backup of Dokploy itself
there, start a new OpenDeploy with the same `BETTER_AUTH_SECRET` or `ENCRYPTION_KEY`, and restore the backup
on its Backups page.

## Names that stay

These keep their Dokploy names, so that servers, Compose files, templates, scripts and dashboards made for
it work without changes: the folder `/etc/dokploy`, the Docker network `dokploy-network`, the container
`dokploy-traefik` and its routers, the `dokploy.*` labels, the `dokploy_*` labels of metrics, the variable
`DOKPLOY_DEPLOY_URL` in previews, and fields of the database and the API such as `dokployBackup`.
Templates come from `templates.dokploy.com` unless `TEMPLATES_URL` names another source.

## Status

| Area | State |
| --- | --- |
| Migrations, owner account, sign-in, sessions | Done |
| Organizations: create, rename, switch, delete | Done |
| Several servers from one install, over SSH with pinned host keys | Done |
| Package updates, install and removal (apt tested; dnf, yum and apk untested) | Done |
| Firewall rules with ufw | Done |
| Run a command as root | Done |
| systemd services, server restart | Done; tried on Ubuntu 24.04 with systemd in a container |
| Installer, updates from the web interface | Done; tried on the same machine, updates with a local release server. The release workflow has not run yet |
| Icons of applications and Compose services, logos of organizations | Done; icons that are only an address on another site are not shown |
| Docker containers and their details, images, builds, volumes, clean-up, recent events | Done |
| Requests to the websites of a server, from Traefik's access log, with clean-up | Done |
| Security check of a server (firewall, SSH, Fail2ban, updates) | Done |
| Health of a server (memory, disk, open files, addresses left in Docker networks, errors of Docker) | Done |
| NVIDIA graphics cards for services | Done, tested only with stand-ins for the driver and Docker |
| Logs of services and containers: search, time span, only errors and warnings, live, download | Done |
| Deploying, starting, restarting, stopping or deleting several services of a project at once | Done |
| Search across projects, services and domains | Done |
| Restarting services; checking whether a domain leads to the server; free test addresses from sslip.io | Done |
| Downloading a backup file by a link that ends after 15 minutes | Done; tried with a local S3 server |
| Bookmarked templates; keeping new services off OpenDeploy's own server | Done |
| Stopping a running action from its log page; builds wait for each other, with a limit per server | Done |
| PostgreSQL, MySQL, MariaDB, MongoDB, Redis: create, deploy, publish, stop, delete | Done |
| Storage of applications and databases, files of Compose services and published ports: add, change, remove | Done |
| Databases: change the image, the password, limits and the start command; delete the data and start again | Done. PostgreSQL cannot move to another major version in place, so that change is refused with a hint to restore a backup into a new database |
| Encrypted environment variables, shared by project and environment | Done |
| Projects and their environments: create, rename, copy, delete, variables; services can be renamed, copied and moved | Done; copies leave out stored data, domains, published ports and backup timetables, so that they cannot disturb the original |
| Applications from a Docker image or a Git address: Dockerfile and static builds, variables, ports, storage, limits, deployment history, going back to an older version | Done |
| Applications: Nixpacks builds | Written; the build itself has not been run to the end yet |
| Git accounts at GitHub, GitLab, Gitea and Bitbucket: choosing private repositories, deploying on a push or tag through the GitHub app | Done; tried with local stand-ins for the four services, not with the real ones. Giving one account to single members is part of the enterprise edition |
| Applications from uploaded zip files | Done |
| Applications: Paketo builds | Done |
| Applications: Heroku and Railpack builds | Written; both start, but no build has been run to the end yet, because the test network blocks what they download |
| Registries, build servers, and going back to versions kept in a registry | Done; tested with a private registry and a build server that has its own Docker. Docker Hub, GHCR and ECR are untested. Registries do not mirror applications that run a ready-made image, and nothing deletes old images from a registry |
| Applications and Compose: patches (changed files of a repository) | Done; files can be opened after the first deployment |
| Applications: a preview for every pull request at GitHub | Done; tried with a local stand-in for GitHub. Previews get no volumes, server folders or published ports of the application, and labels start a preview but do not rebuild it |
| Domains, paths, redirects, password protection, own certificates, a domain for OpenDeploy itself | Done |
| Traefik: install, update, restart, logs | Done; not tried on a remote server |
| Let's Encrypt certificates | Done; tried with Pebble, the test server of Let's Encrypt, not with the public one |
| Traefik: editing its files, more ports, variables, dashboard behind a password | Done |
| Single sign-on in front of a domain | Not part of this port: it belongs to the enterprise edition. Domains that use it are refused, so that they do not become public |
| Docker Compose and Swarm stacks: written in the UI or from Git, variables, files, domains, logs | Done |
| Templates, importing an exported template, showing the Compose file as it will be deployed | Done; tried with a local template source, not with templates.dokploy.com |
| Compose: isolated deployments, suffix on all names, extra networks, own command | Done; Docker's own YAML tags such as `!reset` are refused in combination with these |
| Docker networks: create, import, delete; join applications, databases and Compose services to them | Done |
| Forms for Swarm settings: health checks, restarts, updates, placement, networks, labels, limits | Done; jobs that were saved before are kept, but cannot be created |
| MongoDB replica sets | Done, with one member. They need a password here, while the TypeScript build runs them without one |
| libSQL, with replicas, namespaces and backups | Done; tested with the released server program in an own image, not with the official image. Replicas of the TypeScript build really ran as primaries: data written directly to one of them may be lost when it is deployed here |
| Variables from vaults: HashiCorp, Infisical, AWS Secrets Manager and Parameter Store, Doppler, Azure, Scaleway, Phase | Done; tried with a real HashiCorp Vault, an AWS simulator and local stand-ins for the others. As in all variables, Docker reads `{{ }}` inside a value as a template |
| Backups to S3: databases, databases inside Compose, Docker volumes; timetable, retention, restore | Done |
| Scheduled commands on a server or inside a service | Done |
| Backup and restore of OpenDeploy itself | Done; the files fit both builds. A restore checks everything first, keeps the state from before, and then starts OpenDeploy again. Tried on one machine, not yet with a move to a new server |
| Machines of a Swarm: list with their containers, commands for joining, labels, drain, promote, remove | Done |
| Moving a service with its data to another server | Done for applications, databases, Compose and stacks. It refuses to overwrite volumes and folders on the new server; previews must be deleted first |
| Overview of all services, backups and domains; tags for projects | Done |
| DNS records at Cloudflare, Route 53, Porkbun, Infomaniak and OVH | Done; tried with local stand-ins that follow the documentation, not with the real services. Aliases and routing rules of Route 53 are counted but not editable |
| AI assistant: suggested templates, log analysis | Done for services that speak the OpenAI, Anthropic or Ollama format; tried with local stand-ins, not with the real services or a real model |
| Sending server metrics and logs to a telemetry provider | Done; tried with real Loki, Prometheus and InfluxDB. For Elasticsearch, Datadog, Better Stack, Splunk, CloudWatch and New Relic the settings were checked by Vector and the connection test by local stand-ins |
| Terminal on a server and inside containers | Done |
| File manager on a server and inside containers: browse, edit text, upload, download, move, permissions, delete | Done |
| Members: invitation links, admin and member roles, access per project, environment and service | Done; links are shown for copying, not emailed |
| Your account: name, email, password, two-factor sign-in with backup codes, list of sessions with sign-out, passkeys | Done |
| Notifications: email, Discord, Slack, Teams, Mattermost, Lark, Gotify, ntfy, custom webhook | Done; tried with local test servers, not with the real services |
| Notifications: Telegram, Pushover, Resend | Written; only the content of the requests is tested |
| Monitoring: CPU, memory, disk and network per server, CPU and memory per service, limits, messages when a server is overloaded or cannot be reached | Done; measured over SSH, so the monitoring container is not needed |
| Automatic Docker clean-up every night | Done; off on new installs |
| Deploying on a push or a new image, by a webhook: GitHub, GitLab, Gitea, Bitbucket, Soft Serve, Docker Hub, GitHub packages | Done; tried with the messages these services document, not with the services |
| API keys | Done; members need the right to use the API, and keys stop working when it is taken away; keys of the TypeScript build keep working |
| Public API | Most of it: projects, services and what belongs to them, databases, backups, schedules, servers, Docker, networks, registries, storage, keys, certificates, tags, notifications, members, DNS, vaults, telemetry, AI, patches, Git accounts and their repositories, resources and Swarm settings, files of containers and volumes, and Traefik's files, ports and variables, restoring and downloading backups, connection tests, templates, the list of deployments, and monitoring values. `settings.getOpenApiDocument` describes it as OpenAPI. The two operations that take a file, `application.dropDeployment` and `docker.uploadFileToContainer`, need a multipart form instead of JSON. The page Account → API keys lists every operation. Others answer 404, and a field that is not supported is refused |

Until these exist, the build refuses rather than guesses: members with a custom role can only
open their own account, and services that use a setting marked as
not started cannot be deployed.

The terminal in the browser is [xterm.js](https://github.com/xtermjs/xterm.js) (MIT license), kept in
`assets/xterm`. It is the only third-party script.

## Tests

```sh
cargo test
```

## License

Apache License 2.0, see `LICENSE` and `NOTICE`. Code under the `proprietary` directories of Dokploy has a
separate license and is not part of OpenDeploy.
