<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/banner-dark.png">
    <img src="docs/images/banner-light.png" alt="OpenDeploy. Paste a Git address, get a running website. Your apps, databases and servers in one place.">
  </picture>
</p>

<p align="center">
  <a href="https://github.com/mh-miyad/dokploy/actions/workflows/tests.yml"><img src="https://github.com/mh-miyad/dokploy/actions/workflows/tests.yml/badge.svg?branch=main" alt="Tests"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache_2.0-18181b" alt="License: Apache 2.0"></a>
  <img src="https://img.shields.io/badge/written_in-Rust-18181b" alt="Written in Rust">
</p>

<p align="center">
  <a href="#install">Install</a>&emsp;
  <a href="#why-opendeploy">Why OpenDeploy</a>&emsp;
  <a href="#features">Features</a>&emsp;
  <a href="#compared-with-dokploy-and-coolify">Comparison</a>&emsp;
  <a href="docs/guide.md">Guide</a>
</p>

OpenDeploy turns a plain Linux server into your own Vercel or Heroku, and lets you run the server itself from the
same page: firewall, updates, files, terminal. It is free and open source.

## Install

On an empty server with Ubuntu, 1 GB of memory and 20 GB of disk or more:

```sh
curl -fsSL https://raw.githubusercontent.com/mh-miyad/dokploy/main/install.sh -o install.sh
sudo bash install.sh
```

It prints a link that creates your account. Open it, press **Deploy a repository** and paste a Git address. There
is nothing else to set up: Docker, the database, the web server and the firewall are taken care of.

It also runs on [your own computer](docs/guide.md#on-your-own-computer) with Linux, Windows or Mac.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/project-dark.png">
  <img src="docs/images/project-light.png" alt="A project in OpenDeploy with its applications and databases">
</picture>

> [!NOTE]
> OpenDeploy is new. As long as there is no release for your machine, the installer builds it from source, which
> takes several minutes. It has been tested on Ubuntu 24.04 machines in containers, not on rented servers. Try it on
> an empty server before you trust it with something important. [What has been tested, part by part](docs/status.md)

## Why OpenDeploy

- **Small.** One program of 35 MB that takes about 15 MB of memory after its start. With Docker, the web server, one
  application and its PostgreSQL and Redis, a 1 GB server used 640 MB.
- **No Dockerfile needed.** It recognizes Next.js, .NET, Laravel, Django, Spring Boot, Go and more, and builds them.
- **The databases come along.** If the code uses PostgreSQL, MySQL, MariaDB, MongoDB or Redis, OpenDeploy starts that
  database and passes its address to the application.
- **The server too, not only the apps.** Install updates, change firewall rules, edit files and restart services
  without typing commands.
- **Protected from the first minute.** The installer's link is the only way to create the owner account. The firewall
  goes on, addresses that guess passwords are blocked, and security updates install themselves.
- **At home with Dokploy.** The same look, templates, Compose files and backups.

## Features

**Applications**

- From GitHub, GitLab, Gitea, Bitbucket or any Git address, from a Docker image or from a zip file
- Built without a Dockerfile: Node.js, .NET, PHP, Python, Ruby on Rails, Java, Go, Rust, Deno, Hugo, plain HTML
- Or with a Dockerfile or Paketo, and with Nixpacks, Railpack or Heroku, which are not fully tested yet
- Deploy on every push, previews for pull requests at GitHub, going back to an older version
- Docker Compose, Swarm stacks and ready-made templates

**Domains**

- HTTPS certificates from Let's Encrypt, redirects, paths, password protection
- A free address for every application until you have a domain
- DNS records at Cloudflare, Route 53, Porkbun, Infomaniak and OVH
- Cloudflare Tunnel for machines without a public address

**Databases and backups**

- PostgreSQL, MySQL, MariaDB, MongoDB, Redis and libSQL
- Backups of databases, volumes and OpenDeploy itself to S3 storage, on a timetable, with restore

**Servers**

- Packages and updates, firewall, services, restart, any command
- File manager and terminal in the browser, for the server and for containers
- Monitoring with messages when a server is overloaded or cannot be reached
- More servers over SSH: connect one with its IP address and password, and choose whether OpenDeploy sets it up,
  leaves what runs there alone, or only watches
- Moving an application with its data to another server

**People and security**

- Organizations, members, and rights per project, environment and service
- Two-factor sign-in, passkeys, list of sessions
- Encrypted SSH keys and variables, also from vaults such as HashiCorp and AWS

**Automation**

- API with keys, webhooks, scheduled commands
- Notifications by email, Slack, Discord, Telegram, Teams and more

## Compared with Dokploy and Coolify

Both are good and have years of use behind them. This is where OpenDeploy differs.

| | OpenDeploy | Dokploy | Coolify |
| --- | --- | --- | --- |
| Server it asks for | 1 GB memory, 20 GB disk | [2 GB, 30 GB](https://docs.dokploy.com/docs/core/installation) | [2 GB, 30 GB](https://coolify.io/docs/get-started/installation) |
| Databases the code needs | Found in the code, started and connected | You create and connect them | You create and connect them |
| Another server | IP address and password, or an SSH key | [A command that you run on that server](https://dokploy.com/blog/sandboxes-cloud-servers-project-export-import-security-hardening), or an SSH key | [SSH key, added on that server first](https://coolify.io/docs/core/infrastructure/servers/add-server) |
| Firewall of the server | Rules in the web interface | Shows whether ufw is on | [Set up by hand](https://coolify.io/docs/core/infrastructure/servers/firewall) |
| Package updates of the server | In the web interface | By hand | [In the web interface](https://coolify.io/docs/core/infrastructure/servers/server-patching) |
| File manager | Servers and containers | No | [Containers](https://coolify.io/docs/core/container-file-browser) |
| Experience | New | Widely used | Widely used |

Checked on 23 December 2026 against the documentation of both. What is said about firewall, package updates and
files in Dokploy comes from the code of version 0.30.11; the code of 0.31 was not checked. If something here is wrong
or out of date, please open an issue.

## Learn more

- [Guide](docs/guide.md): install options, HTTPS, connecting servers, updates, going back, moving from Dokploy
- [Status](docs/status.md): every part, how it was tested, and what is missing

## Development

Needs Rust and PostgreSQL. [How to run it](docs/guide.md#run-it-by-hand)

```sh
cargo test
```

`tests/quick-connect.sh` connects to an SSH server in a container. It needs PostgreSQL and Docker, and runs on
GitHub for every push to `main`.

## License

Apache License 2.0, see [LICENSE](LICENSE) and [NOTICE](NOTICE). OpenDeploy began as a port of
[Dokploy](https://github.com/Dokploy/dokploy) to Rust and is not affiliated with it. Code under the `proprietary`
directories of Dokploy has a separate license and is not part of OpenDeploy. The terminal in the browser is
[xterm.js](https://github.com/xtermjs/xterm.js) (MIT license).
