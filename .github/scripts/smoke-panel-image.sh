#!/usr/bin/env bash
set -euo pipefail

image=$1
expected_version=$2
postgres_password=$(openssl rand -hex 24)
auth_secret=$(openssl rand -hex 32)

cleanup() {
  local status=$?
  if (( status != 0 )); then
    docker logs --tail 80 dokploy-smoke 2>&1 |
      awk 'length($0) < 1000' |
      sed -E 's#postgres(ql)?://[^[:space:]]+#postgres://[redacted]#g' || true
  fi
  docker rm -f dokploy-smoke dokploy-postgres dokploy-redis >/dev/null 2>&1 || true
  docker network rm dokploy-smoke >/dev/null 2>&1 || true
}
trap cleanup EXIT

docker swarm init --advertise-addr 127.0.0.1
docker network create dokploy-smoke
docker run -d --name dokploy-postgres --network dokploy-smoke \
  -e POSTGRES_USER=dokploy -e POSTGRES_DB=dokploy \
  -e POSTGRES_PASSWORD="$postgres_password" postgres:16
docker run -d --name dokploy-redis --network dokploy-smoke redis:7
docker run -d --name dokploy-smoke --network dokploy-smoke \
  -v /var/run/docker.sock:/var/run/docker.sock \
  -p 127.0.0.1:3000:3000 \
  -e "DATABASE_URL=postgres://dokploy:${postgres_password}@dokploy-postgres:5432/dokploy" \
  -e "BETTER_AUTH_SECRET=$auth_secret" "$image"

for attempt in {1..60}; do
  if curl -fsS --max-time 3 http://127.0.0.1:3000/api/trpc/settings.health >/dev/null &&
     curl -fsS --max-time 3 http://127.0.0.1:3000/ >/dev/null; then
    actual_version=$(docker exec dokploy-smoke node -p 'require("./package.json").version')
    test "$actual_version" = "$expected_version"
    exit 0
  fi
  test "$(docker inspect --format '{{.State.Running}}' dokploy-smoke)" = true
  sleep 3
done

echo "The packaged panel did not become ready." >&2
exit 1
