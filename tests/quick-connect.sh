#!/usr/bin/env bash
set -euo pipefail

# This fixture uses only the disposable runner's local PostgreSQL cluster
# and an isolated SSH server. It never contacts a configured VPS.
test "${GITHUB_ACTIONS:-}" = true
sudo systemctl start postgresql
sudo -u postgres createuser --createdb "$(whoami)"
createdb vps_fixture
export VPS_FIXTURE_DB="postgresql:///vps_fixture?host=/var/run/postgresql"
docker build -q -t vps-fixture - <<'DOCKER'
FROM ubuntu:24.04
RUN apt-get update && \
    DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends openssh-server util-linux iproute2 && \
    apt-get -s install --no-install-recommends docker.io docker-compose-v2 >/dev/null && \
    mkdir -p /run/sshd && rm -f /etc/ssh/ssh_host_*
DOCKER
docker run --rm -d --name vps-fixture -p 127.0.0.1:20222:22 vps-fixture sleep 300
trap 'docker rm -f vps-fixture >/dev/null 2>&1 || true' EXIT
export VPS_FIXTURE_PASSWORD="$(openssl rand -hex 32)"
export BETTER_AUTH_SECRET="$(openssl rand -hex 32)"
printf 'root:%s\n' "$VPS_FIXTURE_PASSWORD" | docker exec -i vps-fixture chpasswd
docker exec vps-fixture ssh-keygen -q -t ed25519 -f /etc/ssh/ssh_host_ed25519_key -N ''
export VPS_FIXTURE_PIN="$(docker exec vps-fixture ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub | awk '{print $2}')"
docker exec vps-fixture /usr/sbin/sshd -f /dev/null -o PermitRootLogin=yes -o PasswordAuthentication=yes -h /etc/ssh/ssh_host_ed25519_key
cargo +stable test --locked quick_connect::tests::local_fixture -- --ignored
docker exec vps-fixture test ! -s /root/.ssh/authorized_keys
