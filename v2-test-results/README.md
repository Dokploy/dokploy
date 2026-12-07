# v2 UI — test results

Results of testing the new UI under `/v2` with Playwright against a local dev
server (Postgres 16 + Redis, no Docker daemon), on 2026-12-06.

## Summary

| Check | Result |
| --- | --- |
| `pnpm typecheck` | passes |
| `biome check` on `components/v2`, `routes/v2`, `v2.css` | clean |
| Click-through test (`scripts/clicks.cjs`) | 99 / 99 passed |
| Crawl: v2 screens rendered without errors (`scripts/crawl.cjs`) | 339 / 339 |
| Crawl: unique links clicked | 65 (59 internal, 6 external), all stay in v2 |

## What was tested

**Click-through test** (`logs/clicks.log`)

- **Header:** Projects, Infrastructure, Settings, the avatar menu, switching to the classic UI and back.
- **Projects:** grid and list views, search, filter chips, the project card menu, create project (lands in the v2 project), import project.
- **Project canvas:**
  - service nodes, the compact panel tabs, and all 11 "All settings" sections
  - the right-click menu, the Create menu and its dialog
  - the Shared variables and Settings tabs, and the breadcrumb
- **Infrastructure:** all 8 sections.
- **Settings:** all 21 self-hosted sections, plus nested DNS routes (provider → zones → records) with their back links.
- **Redirects:** 20 classic `/dashboard/...` routes that shared components link to. Each one redirects to its v2 counterpart while a v2 page is open.

**Crawl** (`logs/crawl.log`)

Visits every v2 screen built from the seeded data:

- every project and environment
- every service, with all panel tabs and expanded sections
- Infrastructure for the local server and two remote servers
- every Settings section
- nested DNS and the sandbox detail page

It opens every dropdown menu, collects every link, then clicks each unique link and checks where it lands.

## Mock data

Seeded with `scripts/seed*.cjs` (through tRPC) and `scripts/seed.sql` (direct
inserts for rows whose create endpoint needs network or Docker):

- 4 projects and 2 environments
- every service type: application, compose, Postgres, MySQL, MariaDB, Mongo, Redis, LibSQL
- 3 domains and 4 deployments (done, error, running)
- a remote deploy server and a build server
- SSH key, registry, certificate, S3 destination, Slack notification
- sandbox, database backup, schedule, invitation and DNS provider

## Known gaps

- **Links still pointing at `/dashboard`:** 14 of the 59 internal links are rendered by shared classic components (DNS back links, "Go to License", project names in member assignments, sandbox links and others). A normal click redirects them into v2, but opening one in a new tab, or copying the link, goes to the classic UI.
- **Actions:** destructive and Docker-dependent actions (delete, deploy, save) were not clicked. Only navigation and links were tested.
- **Cloud-only sections:** Billing, Cloud Servers and Invoices were not tested.
- **Roles:** only the owner role was tested.
- **External data:** DNS zones and records stay on "Loading…" in the screenshots because the test provider has no real Cloudflare token.

## Reproducing

1. Start Postgres and Redis.
2. Run `pnpm migration:run` and `pnpm dev` in `apps/dokploy`.
3. Register a user at `/register`. If the owner organization is not created, insert it by hand.
4. Log in with `scripts/login2.cjs`.
5. Run the seed scripts.
6. Run `clicks.cjs` or `crawl.cjs` with Node.

The scripts use the IDs from this run's seed data, so update them for a new database.
