# Dokploy Go server

Phase 0 of the migration of Dokploy's server from Node to Go. The Go server listens on the public
port and serves `/api/v2/*`; every other request (UI, tRPC, better-auth, webhooks, WebSockets) is
proxied unchanged to the Node server.

```
browser / CLI ──► Go :3000 ──► /api/v2/*            served by Go (huma + pgx + sqlc)
                          └──► everything else       proxied to Node (DOKPLOY_NODE_UPSTREAM)
```

Sessions stay owned by better-auth in Node. For protected routes Go calls Node's
`GET /api/internal/session`, which returns the same `validateRequest` result the tRPC context
uses, so cookies, API keys, sign-in requirements and API key rate limits behave the same. Go
answers 404 to `/api/internal/*` from outside, and Node only answers it over loopback.

## Running

In the Docker image, set `DOKPLOY_GO_SERVER=true` on the dokploy service: `start.sh` then runs Node
on `127.0.0.1:3001` and Go on `:3000`. Without it the image runs Node alone, as before.

Locally:

```sh
# Node on an internal port
PORT=3001 pnpm --filter=dokploy dev

# Go in front of it
cd apps/server-go
PORT=3000 DOKPLOY_NODE_UPSTREAM=http://127.0.0.1:3001 go run ./cmd/server
```

| Variable | Default | |
| --- | --- | --- |
| `PORT`, `HOST` | `3000`, `0.0.0.0` | Where Go listens |
| `DOKPLOY_NODE_UPSTREAM` | `http://127.0.0.1:3001` | The Node server |
| `DATABASE_URL`, `POSTGRES_*`, `POSTGRES_PASSWORD_FILE` | as in Node | Resolved like `packages/server/src/db/constants.ts` |
| `IS_CLOUD` | | Same meaning as in Node |

API docs: `/api/v2/docs`. Spec: `/api/v2/openapi.json` (also committed as `openapi.json`).

## Adding an endpoint

1. Write the SQL in `internal/db/queries/*.sql` and run `sqlc generate`.
2. Register the operation in `internal/api`, with `a.protected(procedurePolicy{...})` mirroring the
   tRPC procedure's middleware (sign-in requirement allowlist, Cloud plan check).
3. Add a Node vs Go comparison to `e2e/smoke.cjs` and run it against a running stack.
4. Regenerate the typed frontend client: `pnpm --filter=dokploy generate:api-v2`
   (writes `apps/dokploy/src/lib/api-v2`, with TanStack Query options).

`internal/db/schema.sql` is a `pg_dump --schema-only` of a database migrated with drizzle. Refresh it
when migrations change. Drizzle remains the owner of the schema.

## Tests

```sh
go test ./...                                                     # unit tests
DOKPLOY_TEST_DATABASE_URL=postgres://... go test ./...            # plus Postgres tests (disposable, migrated DB)
E2E_EMAIL=... E2E_PASSWORD=... node e2e/smoke.cjs                  # Playwright: log in through Go, compare with Node
```
