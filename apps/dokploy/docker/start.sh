#!/bin/bash
set -e

node -r dotenv/config dist-server/wait-for-postgres.mjs
node -r dotenv/config dist-server/migration.mjs

if [ "$DOKPLOY_GO_SERVER" != "true" ]; then
	exec node dist-server/server.mjs
fi

# Go takes the public port and proxies to Node on loopback (see apps/server-go).
trap 'kill $(jobs -p) 2>/dev/null' EXIT
PORT=3001 HOST=127.0.0.1 node dist-server/server.mjs &
DOKPLOY_NODE_UPSTREAM=http://127.0.0.1:3001 PORT=3000 ./dokploy-go &

# If either one dies, stop the container so Docker restarts it.
wait -n
exit $?
