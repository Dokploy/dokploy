# Status of every part

"The TypeScript build" is [Dokploy](https://github.com/Dokploy/dokploy), from which OpenDeploy was ported. "Done" means
that it works in the tests named here. None of it has run on a rented server yet.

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
| Installer, updates from the web interface | Done; tried on Ubuntu 24.04, also building from source with one processor core and 1 GB of memory (12 minutes), on a machine behind a router, and as an update of older versions; updates from the web interface with a local release server. The release workflow has not run yet, and WSL is untested |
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
| Domains, paths, redirects, password protection, own certificates, a domain for OpenDeploy itself and closing its port without HTTPS | Done |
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
