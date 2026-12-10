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

Self-hosted Dokploy fetches Swarm replica counts when you open **Home**, **Overview → Services**, a project environment, or an application's page. Dokploy shares a PostgreSQL snapshot for each Swarm manager for 30 seconds. The first request after a snapshot expires refreshes it and concurrent requests share the result. Use external monitoring for continuous checks and alerts.

The **Swarm applications** card on Home opens the services list filtered to affected applications when there is a replica shortage. Service cards in a project environment show the replica badge. On Overview and the application page, hover over or focus the badge for the check time and the latest task error when available. If the manager cannot be queried, the badge shows **Unknown** and its tooltip includes the last successful check when available.

## Headless

`DOKPLOY_HEADLESS=true` serves only the API (`/api/*`: tRPC, OpenAPI REST, auth, webhooks) and the websockets; any other path returns 404 and the UI is never loaded. Create the first admin through the API, the same call `/register` makes:

```bash
curl -X POST http://localhost:3000/api/auth/sign-up/email \
  -H 'content-type: application/json' \
  -d '{"email":"admin@example.com","password":"…","name":"Admin","lastName":"User"}'
```

Email links (invitations, password reset) and the GitHub/GitLab/Gitea OAuth callbacks still point at UI pages.
