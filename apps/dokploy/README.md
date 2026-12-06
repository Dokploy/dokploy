# Dokploy on TanStack Start

The Dokploy UI as native TanStack Start routes. Every page of `apps/dokploy/pages` has its own route file in `src/routes`. The UI (`src/components`, `src/hooks`, `src/lib`, `src/utils`) is a copy of `apps/dokploy`'s, migrated to TanStack Router (`Link`, `useNavigate`, `useParams`, `useSearch`), and is imported with `~/*`. The API, database and auth code still come from `apps/dokploy` (`@/*`) and `packages/server`.

## Commands

```bash
pnpm dev     # API, websockets and the UI with HMR on http://localhost:3000
pnpm build   # vite build (dist/) + esbuild server (dist-server/)
pnpm start   # migrations + single production process on :3000
```

## How it works

- `src/routes/dashboard/route.tsx` is the dashboard layout route. It checks the session in `beforeLoad` and renders `DashboardLayout` around the child routes. It has `ssr: false`: the server only sends the document shell for dashboard pages, and the guards and loaders run in the browser.
- Each route replaces `getServerSideProps` this way:
  - `beforeLoad` handles redirects (session, permissions, cloud-only pages).
  - `loader` prefetches tRPC queries through `context.trpc` (`createTRPCQueryUtils`), which shares the cache with the `api.*.useQuery()` hooks.
  - `@tanstack/react-router-ssr-query` dehydrates that cache to the client after SSR (public pages).
- Titles come from each route's `head()`. `pageTitle()` appends the whitelabel app name.
- Route files never import server code. Server-only logic is reached through tRPC. The public pages are server-rendered. The API and the SSR handler share a process, so SSR calls the tRPC router directly (`globalThis.__DOKPLOY_SSR_API`, set by `server/server.ts`).
- Search params a page reads must be declared in its route's `validateSearch`. TanStack parses them as JSON, so `?success=true` arrives as a boolean, not a string.
- While both apps exist, a UI change made in `apps/dokploy` has to be copied here too.
- `server/server.ts` is the Next-free HTTP server. It runs the `pages/api` handlers (`server/api-routes.ts`), the websockets, the crons and the deployment worker, plus the Start handler in production.

## Notes

- Dev and production are a single process on :3000. In dev, `server/server.ts` runs Vite in middleware mode for the UI and HMR.
- The root `Dockerfile` builds the production image: `docker build .`. Only the API server's externals (`dependencies` in `package.json`) are installed; everything else is bundled.

## Application availability

Self-hosted Dokploy displays the current Swarm replica count under **Overview → Services** and on each application's page. The deployment indicator records the most recent deployment operation. Dokploy polls Swarm about once a minute and displays the current replicas beside the deployment indicator. Hover or focus the replica badge to see the latest task error when available. It shows **Unknown** if the last observation is stale or the manager cannot be queried.

Enable **App Availability** for a destination under **Settings → Notifications**. Dokploy sends an alert after an application has had zero running replicas for at least one minute and sends a recovery notification once its replicas have recovered. Manually stopped applications and Swarm jobs do not trigger outages. These checks cover Swarm replicas. Use external HTTP monitoring to measure public endpoint availability.

## Headless

`DOKPLOY_HEADLESS=true` serves only the API (`/api/*`: tRPC, OpenAPI REST, auth, webhooks) and the websockets; any other path returns 404 and the UI is never loaded. Create the first admin through the API, the same call `/register` makes:

```bash
curl -X POST http://localhost:3000/api/auth/sign-up/email \
  -H 'content-type: application/json' \
  -d '{"email":"admin@example.com","password":"…","name":"Admin","lastName":"User"}'
```

Email links (invitations, password reset) and the GitHub/GitLab/Gitea OAuth callbacks still point at UI pages.
