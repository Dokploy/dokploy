# Dokploy on TanStack Start

The Dokploy UI as native TanStack Start routes. Every page of `apps/dokploy/pages` has its own route file in `src/routes`. The UI (`src/components`, `src/hooks`, `src/lib`, `src/utils`) is a copy of `apps/dokploy`'s, migrated to TanStack Router (`Link`, `useNavigate`, `useParams`, `useSearch`), and is imported with `~/*`. The API, database and auth code still come from `apps/dokploy` (`@/*`) and `packages/server`.

## Commands

```bash
pnpm dev     # API on :3000 + Vite UI on :5173 (open http://localhost:5173)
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
- Route files never import server code. Server-only logic is reached through tRPC. The public pages are server-rendered: in production the API and the SSR handler share a process, so SSR calls the tRPC router directly (`globalThis.__DOKPLOY_SSR_API`, set by `server/server.ts`). In development the API is another process and SSR reaches it over loopback with the browser's cookies (`src/lib/api-fetch.ts`).
- Search params a page reads must be declared in its route's `validateSearch`. TanStack parses them as JSON, so `?success=true` arrives as a boolean, not a string.
- While both apps exist, a UI change made in `apps/dokploy` has to be copied here too.
- `server/server.ts` is the Next-free HTTP server. It runs the `pages/api` handlers (`server/api-routes.ts`), the websockets, the crons and the deployment worker, plus the Start handler in production.

## Notes

- Dev runs two processes (API + Vite); production is one.
- `Dockerfile.tanstack` (repo root) builds the production image: `docker build -f Dockerfile.tanstack .`. Only the API server's externals (`dependencies` in `package.json`) are installed; everything else is bundled.
