# OpenDeploy

Deploy applications, databases and Docker Compose services, and manage all your servers from one place:
domains, backups, firewall, packages, files, terminal. Install it on your own computer or on one server.
The other servers need nothing but SSH. Enter the IP address and the password of a server once, and
OpenDeploy does the rest.

OpenDeploy is a single Rust program. The web interface is rendered on the server with
[maud](https://maud.lambda.xyz); there is no Node.js at runtime. Its data is in PostgreSQL.

It began as a port of [Dokploy](https://github.com/Dokploy/dokploy) and is not affiliated with it. The
TypeScript code it came from is on the `canary` branch. "The TypeScript build" below means that one.

## Install it

### Linux: your computer or a server

```sh
curl -fsSL https://raw.githubusercontent.com/mh-miyad/dokploy/main/install.sh -o install.sh
sudo bash install.sh
```

There is nothing to set up before or after this. The installer brings Docker and the database, runs
OpenDeploy as the systemd service `opendeploy`, and prints a link that creates your account. The link works
once. When you have an account, OpenDeploy sets up the web server for your applications. On a server with a
public address it also turns on the firewall, blocks addresses that guess SSH passwords, and lets security
updates install themselves. On your own computer the firewall stays as it is.

On a server the web interface can only be reached from that server at first. The installer prints an
`ssh -L` command: run it on your computer, leave it open and open the link. Later you can give OpenDeploy a
domain with HTTPS on its Web Server page.

A server with 1 GB of memory and 20 GB of disk is enough. Docker, the database, the web server, OpenDeploy
and one application with its own PostgreSQL and Redis took 640 MB together in a test.

The installer downloads the newest release. Until there is one, it builds OpenDeploy from source, which
takes several minutes and needs 4 GB of memory and swap together. With less it adds swap for that time.

Do the same again to update. The program and the database from before are kept, see "Releases and updates".
The settings with the encryption key are in `/etc/opendeploy.env`. Keep a copy of that file: without it the
saved SSH keys and variables cannot be read.

| Variable | Meaning |
| --- | --- |
| `PORT` | Port of the web interface, 3000 if it is not set |
| `OPENDEPLOY_LEAVE_MACHINE=1` | Leaves the firewall, swap and updates of the machine as they are |
| `OPENDEPLOY_REF` | Branch, tag or commit to build from source |
| `OPENDEPLOY_BINARY` | Path of a program that you built yourself |

### Windows

Install [WSL](https://learn.microsoft.com/windows/wsl/install) with Ubuntu and run the two commands above
in its window. WSL stops soon after its last window is closed, and OpenDeploy with it.

### Mac, and every computer with Docker

```sh
git clone https://github.com/mh-miyad/dokploy.git opendeploy
cd opendeploy
docker compose up -d
docker compose logs opendeploy
```

The first start builds the program, which takes several minutes. The log shows the link that creates your
account. This version manages your servers and deploys to them. It
does not deploy to the computer it runs on. Only programs on that computer can open it.

## Connect a server

Open Remote Servers → Quick Connect. It asks you to turn on two-factor authentication first, because whoever
gets into your account controls your servers.

1. Enter the name, IP address, SSH port and user name of the server.
2. OpenDeploy shows the fingerprint of what answers there. Compare it in the console on your provider's
   website. The password is only sent to the machine with this fingerprint.
3. Choose what to do with the server and enter its password.

| Choice | What happens |
| --- | --- |
| New server: set up everything | Docker from the packages of Ubuntu, Swarm mode, the web server, firewall, protection against guessed passwords, security updates. For Ubuntu 22.04, 24.04 and 26.04. It stops if Docker or a web server is there already |
| Server in use: connect and change nothing on it | Adds one SSH key and shows the containers, volumes and ports. Packages, containers, databases, firewall rules and Traefik stay as they are until you change them yourself |
| Server in use: only watch it | The same, and OpenDeploy refuses every change until you allow them on its Settings tab |
| Only look at it once | Shows the same overview, adds no key and saves nothing |

The password is used once. It is not saved, and it is in no log. OpenDeploy makes a key for this server
alone, checks that it can sign in with it, and uses only that key from then on. The user has to be root or
have `sudo` without a password.

Everything else is on the pages of the server: updates, any command, terminal, files, firewall, services,
Docker, restart. A terminal or a command on a server connected this way asks for a new code from your
authenticator app each time. The Security tab turns on the protection of a new server for one in use, and
turns off signing in over SSH by password. The Settings tab changes the key, and disconnects: that removes
the key from the server and leaves everything else as it is.

For a server that accepts no passwords, add a key under SSH Keys and then the server under Remote Servers.

## Deploy an application

Open Deploy and paste the address of a Git repository. If it has no Dockerfile, OpenDeploy finds out what it
is and how to build and start it: Node.js (Next.js, Nuxt, SvelteKit, Astro, Vite, NestJS and others), .NET,
PHP (Laravel, Symfony, WordPress), Python (Django, FastAPI, Flask, Streamlit), Ruby on Rails, Java (Spring
Boot), Go, Rust, Deno, Hugo and plain HTML. The redirects and headers of `netlify.toml`, `_redirects`,
`_headers` and `vercel.json` work for static sites.

If the code uses PostgreSQL, MySQL, MariaDB, MongoDB or Redis, OpenDeploy starts that database on the same
server and passes its address in the variable the code reads. It also makes up secrets such as `JWT_SECRET`,
and says which variables only you can fill in.

### On a computer that nobody can reach from outside

Free addresses end in `.localhost` there and work on that computer. "Public link" on the Domains tab of an
application gives it an address that everybody can open. Cloudflare runs these links for free and for tests:
the address changes when the computer restarts. For your own domain, connect a Cloudflare Tunnel on the Web
server tab of the server.

## Security

- The first account needs the link that the installer prints.
- Creating the first account and connecting servers by password work only over HTTPS, or in a browser on the
  computer where OpenDeploy runs. If your own reverse proxy handles HTTPS, set `OPENDEPLOY_TRUSTED_PROXY` to
  its IP address, and let it overwrite `X-Forwarded-Proto` and pass on `Host`.
- SSH keys are encrypted in the database. The key for that is only in `/etc/opendeploy.env`. A backup of
  OpenDeploy therefore holds no readable SSH key, and a restore needs that file.
- OpenDeploy controls your servers. Give rights for servers, Docker and deployments only to people whom you
  trust with those machines.

## Releases and updates

Pushing a tag such as `v0.2.0` builds that version for x86_64 and aarch64 and publishes it with
`.github/workflows/release.yml`. The Updates page then offers it. An update checks the download,
keeps the program and the database from before in `/var/lib/opendeploy/before-update`, and starts OpenDeploy
again. The installer keeps them too. To go back:

```sh
systemctl stop opendeploy
cd /var/lib/opendeploy/before-update
cp opendeploy /usr/local/bin/opendeploy
docker exec -i opendeploy-postgres sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists' <database.dump
systemctl start opendeploy
```

Restore the database together with the program: since SSH keys are encrypted, older programs cannot read
the newer database.

A program built from source looks for releases in `OPENDEPLOY_REPOSITORY`.

## Run it by hand

Needs Rust (built and tested with 1.97) and PostgreSQL.

```sh
cargo build --release
export DATABASE_URL=postgres://USER:PASSWORD@127.0.0.1/DATABASE
export BETTER_AUTH_SECRET=...  # 32 characters or more, always the same
HOST=127.0.0.1 ./target/release/opendeploy
```

`HOST` (default `0.0.0.0`) and `PORT` (default `3000`) are optional. With an empty database the log shows
the link that creates your account.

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
| Quick Connect: a server by IP address and password, with a key of its own, checks of what runs there, a mode that only watches, key change, disconnect | Done; tried with Ubuntu 24.04 machines in containers, an empty one and one in use, not yet with a rented server |
| Setting up an empty server: Docker, web server, firewall, Fail2ban, security updates, swap for little memory | Done; tried on Ubuntu 24.04. The steps for Debian and Fedora are written but have not been run |
| Building a repository without a Dockerfile, with its databases and secrets | Done; tried with 20 sample applications |
| Public links and Cloudflare Tunnel for machines without a public address | Written after the documentation of Cloudflare; tried with a local stand-in, because the test network cannot reach Cloudflare |
| Docker version for Mac and Windows | Done; tried on Linux only |
| Package updates, install and removal (apt tested; dnf, yum and apk untested) | Done |
| Firewall rules with ufw | Done |
| Run a command as root | Done |
| systemd services, server restart | Done; tried on Ubuntu 24.04 with systemd in a container |
| Installer, updates from the web interface | Done; tried on Ubuntu 24.04 with 1 GB of memory, on a machine behind a router, and as an update of the version before Quick Connect; updates from the web interface with a local release server. The release workflow has not run yet, and WSL is untested |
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

`tests/quick-connect.sh` connects to an SSH server in a container. It needs PostgreSQL and Docker, and runs on
GitHub for every push to `main`.

## License

Apache License 2.0, see `LICENSE` and `NOTICE`. Code under the `proprietary` directories of Dokploy has a
separate license and is not part of OpenDeploy.
