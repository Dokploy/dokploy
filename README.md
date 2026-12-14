> [!IMPORTANT]
> **Unofficial community fork of [Dokploy](https://github.com/Dokploy/dokploy) by UmarSidiki — not affiliated with Dokploy Technology, Inc.**
>
> This fork tracks upstream Dokploy and adds custom multi-arch builds with a self-updating panel image (see [Fork Features](#-fork-features) below). For the official project, documentation, and support, visit [dokploy.com](https://dokploy.com).

<div align="center">
  <a href="https://dokploy.com">
    <img src=".github/sponsors/logo.png" alt="Dokploy - Open Source Alternative to Vercel, Heroku and Netlify." width="100%"  />
  </a>
  </br>
  </br>
  <p>Join the upstream Dokploy Discord for help, feedback, and discussions!</p>
  <a href="https://discord.gg/2tBnJ3jDJc">
    <img src="https://discordapp.com/api/guilds/1234073262418563112/widget.png?style=banner2" alt="Discord Shield"/>
  </a>
</div>
<br />


Dokploy is a free, self-hostable Platform as a Service (PaaS) that simplifies the deployment and management of applications, databases, and servers, for your team and for your AI agents. This repository is UmarSidiki's community fork of Dokploy, with its own build and update pipeline.

## 🔀 Fork Features

On top of upstream Dokploy, this fork adds:

- **Multi-arch custom builds**: Every push to `canary` builds and publishes a Docker image for both `linux/amd64` and `linux/arm64` to [`ghcr.io/umarsidiki/dokploy-custom`](https://github.com/UmarSidiki/dokploy/pkgs/container/dokploy-custom), tagged `latest`, `<base>-fork.<run>`, and `sha-<sha>`.
- **Self-updating panel image**: Fork images check GHCR for updates and deploy the exact manifest they checked. The default channel is `latest`. Set `DOKPLOY_UPDATE_TAG` to an existing version tag to pin the panel to that build.
- **Version-stamped images**: Each build stamps its fork version into the image, and that version is shown in the panel's update check, so you can always see exactly which fork build you are running.
- **Monitoring on self-hosted servers**: The monitoring tab and modal are available for remote servers on self-hosted installs, not only on Dokploy Cloud.

## ✨ Features

Dokploy includes multiple features to make your life easier.

- **Applications**: Deploy any type of application (Node.js, PHP, Python, Go, Ruby, etc.) using Nixpacks, Railpack, Heroku or Paketo Buildpacks, a Dockerfile, or as a static site.
- **Git & Image Sources**: Deploy from GitHub, GitLab, Bitbucket, Gitea, any Git repository, a Docker image, or a drag-and-drop upload, with automatic deploys on push.
- **Preview Deployments**: Get an isolated preview deployment for every GitHub pull request.
- **Rollbacks**: Roll back an application to a previous deployment in one click.
- **Databases**: Create and manage databases with support for PostgreSQL, MySQL, MariaDB, MongoDB, Redis, and libSQL.
- **Backups**: Schedule backups of databases, Docker volumes, and Dokploy itself to S3-compatible destinations, with optional encryption and restore.
- **Docker Compose**: Native support for Docker Compose and Docker Swarm stacks to manage complex applications.
- **Templates**: Deploy open-source templates (Plausible, Pocketbase, Calcom, etc.) with a single click +700 Templates.
- **AI Assistant**: Describe what you want to run and get a ready-to-deploy setup, or let AI analyze your logs, using your own AI provider.
- **Domains & HTTPS**: Route traffic with Traefik, with automatic Let's Encrypt certificates, custom certificates, redirects, basic auth, and middlewares.
- **DNS Providers**: Manage DNS records in Cloudflare, Route 53, OVH, Porkbun, and Infomaniak from the dashboard.
- **Projects & Environments**: Organize services into projects with separate environments (production, staging, etc.), and duplicate, export, or import them.
- **Environment Variables & Secrets**: Shared project and environment variables encrypted at rest, with secrets pulled from HashiCorp Vault, Infisical, AWS Secrets Manager, AWS Parameter Store, Doppler, Azure Key Vault, Scaleway, or Phase.
- **Volumes, Ports & Networks**: Manage mounts, published ports, and custom Docker networks for every service.
- **Patches**: Modify files in your repository at build time without touching the source.
- **Schedules**: Run cron jobs inside your applications, compose services, or directly on your servers.
- **Real-time Monitoring**: Monitor CPU, memory, storage, and network usage for every resource, plus Traefik request logs.
- **Logs & Metrics**: Ship container logs and host/container metrics to Grafana (Loki, Prometheus/Mimir), Datadog, New Relic, InfluxDB, VictoriaMetrics, Better Stack, Elasticsearch/OpenSearch, Splunk, or AWS CloudWatch, tagged by project/environment/application.
- **Docker Management**: Manage containers, images, and volumes, browse their files, and open a web terminal into any container.
- **Notifications**: Get notified about deployments, backups, and server events via Slack, Discord, Telegram, Email, Resend, Gotify, Ntfy, Pushover, Mattermost, Microsoft Teams, Lark, or a custom webhook.
- **Multi Server**: Deploy to remote servers, offload builds to dedicated build servers, move services between servers, and harden them with Fail2ban and SSH settings.
- **Multi Node & High Availability**: Scale applications across multiple nodes using Docker Swarm and run stateless apps with high availability.
- **Sandboxes**: Launch ephemeral, isolated containers on demand through the API.
- **Built for AI Agents**: Let agents like Claude, Cursor, or Codex deploy and operate your infrastructure through the official [MCP server](https://github.com/Dokploy/mcp), which exposes the Dokploy API as tools.
- **CLI/API/SDK**: Manage everything from the [CLI](https://github.com/Dokploy/cli), the REST API (with OpenAPI docs and API keys), or the [TypeScript SDK](https://github.com/Dokploy/sdk), or run Dokploy headless with `DOKPLOY_HEADLESS=true` to serve only the API.
- **Users & Permissions**: Invite your team to organizations with owner, admin, and member roles, plus custom roles (Enterprise).
- **Authentication**: Secure accounts with 2FA and passkeys, plus SSO (OIDC/SAML), SCIM provisioning, and SSO-protected services via forward auth (Enterprise).
- **Audit Logs & Whitelabeling**: Track every action in your organization and brand Dokploy as your own (Enterprise).
- **Self-Hosted**: Self-host Dokploy on your VPS.

## 🚀 Getting Started

For a new VPS, follow the [Dokploy installation guide](https://docs.dokploy.com/docs/core/installation) to set up Docker Swarm, Traefik, and the Dokploy service. For an existing install, back up the Dokploy database and configuration before switching images.

On the Swarm manager, choose a tested version from the [fork's container package](https://github.com/UmarSidiki/dokploy/pkgs/container/dokploy-custom). Replace `YOUR_TESTED_TAG` below with that tag.

```bash
docker service update \
  --image ghcr.io/umarsidiki/dokploy-custom:YOUR_TESTED_TAG \
  --env-add DOKPLOY_IMAGE=ghcr.io/umarsidiki/dokploy-custom \
  --env-add DOKPLOY_UPDATE_TAG=YOUR_TESTED_TAG \
  --update-failure-action rollback \
  --update-monitor 4m \
  dokploy
```

The panel displays the upstream version with a `-fork.<run>` suffix. To follow new builds from `canary`, set `DOKPLOY_UPDATE_TAG=latest`. For production, keep a tested version pinned and validate releases on a staging copy before promoting them.

### Recovering after an update

Check the failed task and startup logs on the Swarm manager.

```bash
docker service ps --no-trunc dokploy
docker service logs --tail 100 dokploy
```

If the previous service spec was working and the update did not apply incompatible database migrations, run `docker service rollback dokploy`. Swarm restores the previous service spec. Database changes require a compatible image or recovery from a matching backup. Verify the panel is reachable before attempting another update.

For detailed documentation, visit the upstream docs at [docs.dokploy.com](https://docs.dokploy.com).

Support upstream Dokploy development: [GitHub Sponsors (upstream maintainer)](https://github.com/sponsors/Siumauricio)

### Contributors 🤝

<a href="https://github.com/UmarSidiki/dokploy/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=UmarSidiki/dokploy" alt="Contributors" />
</a>

This fork is built on the work of the [upstream Dokploy contributors](https://github.com/dokploy/dokploy/graphs/contributors).

## 📺 Video Tutorial

Upstream Dokploy video tutorial:

<a href="https://youtu.be/mznYKPvhcfw">
  <img src="https://dokploy.com/banner.png" alt="Watch the video" width="400"/>
</a>

## 🤝 Contributing

Check out the [Contributing Guide](CONTRIBUTING.md) for more information. Fork-specific changes (build workflow, `DOKPLOY_IMAGE` update logic) live on the `canary` branch; contributions to Dokploy itself should go to the [upstream repository](https://github.com/Dokploy/dokploy).

## 📄 License

This fork is based on Dokploy and keeps its original licensing: see [LICENSE.MD](LICENSE.MD) for the Apache-2.0 licensed parts and [LICENSE_PROPRIETARY.md](LICENSE_PROPRIETARY.md) for the proprietary parts, which remain under the Dokploy Source Available License. Dokploy is a trademark of its respective owner; this fork is not affiliated with or endorsed by Dokploy Technology, Inc.
