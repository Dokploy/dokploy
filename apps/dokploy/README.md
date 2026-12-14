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

## Headless

`DOKPLOY_HEADLESS=true` serves only the API (`/api/*`: tRPC, OpenAPI REST, auth, webhooks) and the websockets; any other path returns 404 and the UI is never loaded. Create the first admin through the API, the same call `/register` makes:

```bash
curl -X POST http://localhost:3000/api/auth/sign-up/email \
  -H 'content-type: application/json' \
  -d '{"email":"admin@example.com","password":"…","name":"Admin","lastName":"User"}'
```

Email links (invitations, password reset) and the GitHub/GitLab/Gitea OAuth callbacks still point at UI pages.

## Deploy a prebuilt image from GitHub Actions

On a self-hosted instance, configure a Docker application and its registry
credentials once. Give CI access to that service with deployment create, promote and
read permissions. Use the digest output of the push step (here named `build`).

```yaml
- name: Deploy and wait for this release
  timeout-minutes: 20
  env:
    API: ${{ vars.DOKPLOY_URL }}/api
    KEY: ${{ secrets.DOKPLOY_API_KEY }}
    APP: ${{ vars.DOKPLOY_APPLICATION_ID }}
    IMAGE: ghcr.io/acme/web:sha-${{ github.sha }}@${{ steps.build.outputs.digest }}
  run: |
    body=$(jq -n --arg app "$APP" --arg image "$IMAGE" --arg id "$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT" \
      '{applicationId:$app,dockerImage:$image,requestId:$id}')
    id=$(curl -fsS -H "x-api-key: $KEY" --json "$body" "$API/application.deployFromImage" | jq -er .deploymentId)
    while true; do
      row=$(curl -fsSG -H "x-api-key: $KEY" --data-urlencode "applicationId=$APP" "$API/deployment.all" \
        | jq -ec --arg id "$id" '.[] | select(.deploymentId == $id)')
      case $(jq -r .status <<<"$row") in
        done) break ;;
        running) sleep 5 ;;
        *) jq '{status,errorMessage}' <<<"$row"; exit 1 ;;
      esac
    done
```

The optional `requestId` deduplicates retries per application while the deployment
is retained. A different image, title or description under that key returns 409.
Without a key every call creates a deployment. The response contains
`deploymentId` and `dockerImage`. The record is `running` with a null `startedAt`
while queued. A Swarm rollback returns `error` with `errorMessage` set to
`rollback_completed` or `rollback_paused`. Treat a missing record as unknown.

Use the exact configured repository, optionally a tag, and a SHA-256 digest.
This operation targets replicated services with at least one replica. It pulls
the image directly, skips build and registry push steps, and saves the exact image only after
Swarm confirms the rollout. The image and done status commit together. A
subsequent Deploy or Redeploy uses this reference. Failed, cancelled and
rolled-back releases do not replace it. Concurrent edits can prevent saving
even if Swarm applied the release. Check the running service before retrying.

The new endpoint requires both deployment.create and deployment.promote for
the application. Owners and admins have both. Give CI a custom role with
these permissions and deployment.read, without service.create. Ordinary
members cannot promote by default. Preview deployments are unaffected.
