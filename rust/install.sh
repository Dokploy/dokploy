#!/usr/bin/env bash
# Installs Dokploy in Rust on a Linux server with systemd, or updates it. Run it as root.
#
#   DOKPLOY_REF         branch, tag or commit to build from source instead of using a release
#   DOKPLOY_REPOSITORY  owner/name on GitHub
#   DOKPLOY_BINARY      path of a finished program to install
#   PORT                port of the web interface, 3000 if not set
set -euo pipefail

repository=${DOKPLOY_REPOSITORY:-mh-miyad/dokploy}
ref=${DOKPLOY_REF:-}
program=/usr/local/bin/dokploy-rs
settings=/etc/dokploy-rs.env
unit=/etc/systemd/system/dokploy-rs.service

say() { printf '\n==> %s\n' "$*"; }
fail() { printf '\nError: %s\n' "$*" >&2; exit 1; }
secret() { od -An -N32 -tx1 /dev/urandom | tr -d ' \n'; }

[ "$(id -u)" = 0 ] || fail "Run this as root, for example with sudo."
[ -d /run/systemd/system ] || fail "This needs a Linux server that runs systemd."
if command -v docker >/dev/null && docker service inspect dokploy >/dev/null 2>&1; then
  fail "The TypeScript build of Dokploy runs on this server. Use an empty server, so that the two do not manage the same services."
fi
if [ -f "$settings" ]; then
  port=$(sed -n 's/^PORT=//p' "$settings")
else
  port=${PORT:-3000}
  [[ $port =~ ^[0-9]+$ ]] || fail "PORT must be a number."
  if (exec 3<>"/dev/tcp/127.0.0.1/$port") 2>/dev/null; then
    fail "Something already uses port $port. Choose another one with PORT."
  fi
fi

work=$(mktemp -d /var/tmp/dokploy-install-XXXXXX)
trap 'rm -rf "$work"' EXIT

packages() {
  if command -v apt-get >/dev/null; then
    DEBIAN_FRONTEND=noninteractive apt-get update -qq
    DEBIAN_FRONTEND=noninteractive apt-get install -y -qq "$@" >/dev/null
  elif command -v dnf >/dev/null; then dnf install -y -q "$@"
  else fail "Install these packages first: $*"; fi
}
command -v curl >/dev/null || packages curl ca-certificates

# The newest release that is not a preview, as "version".
newest() {
  curl -fsSL "https://api.github.com/repos/$repository/releases?per_page=50" 2>/dev/null |
    tr -d ' \n' | grep -o '"tag_name":"rust-v[0-9.]*"[^{}]*"prerelease":false' |
    sed 's/.*"rust-v\([0-9.]*\)".*/\1/' | sort -V | tail -n 1 || true
}

download() {
  local file from
  file=dokploy-rs-$(uname -m)-linux
  from=https://github.com/$repository/releases/download/rust-v$1
  say "Downloading version $1"
  curl -fL --progress-bar "$from/$file" -o "$work/$file"
  curl -fsSL "$from/SHA256SUMS" -o "$work/SHA256SUMS"
  (cd "$work" && grep -E " [ *]?$file\$" SHA256SUMS | sha256sum -c -)
  install -m 755 "$work/$file" "$program.new"
}

build() {
  local memory jobs
  memory=$(awk '/^(MemTotal|SwapTotal):/ { sum += $2 } END { print int(sum / 1024) }' /proc/meminfo)
  [ "$memory" -ge 3500 ] || fail "Building from source needs 4 GB of memory and swap together, and this server has $memory MB. Add a swap file, or build the program on another machine and pass its path as DOKPLOY_BINARY."
  jobs=$((memory / 2000)); [ "$jobs" -le "$(nproc)" ] || jobs=$(nproc)
  say "Building from source. This takes a while."
  if command -v apt-get >/dev/null; then packages git gcc libc6-dev ca-certificates
  else packages git gcc glibc-devel; fi
  git -c advice.detachedHead=false clone -q --filter=blob:none --no-checkout "https://github.com/$repository.git" "$work/source"
  git -C "$work/source" sparse-checkout set rust apps/dokploy/drizzle
  git -C "$work/source" -c advice.detachedHead=false checkout -q "${ref:-HEAD}"
  [ -f "$work/source/rust/Cargo.toml" ] || fail "There is no Rust build in ${ref:-the default branch} of $repository. Name the branch with DOKPLOY_REF."
  export RUSTUP_HOME=$work/rustup CARGO_HOME=$work/cargo
  curl -fsSL "https://static.rust-lang.org/rustup/dist/$(uname -m)-unknown-linux-gnu/rustup-init" -o "$work/rustup-init"
  chmod 755 "$work/rustup-init"
  "$work/rustup-init" -y -q --no-modify-path --profile minimal
  DOKPLOY_REPOSITORY=$repository CARGO_PROFILE_RELEASE_LTO=off \
    "$work/cargo/bin/cargo" build --release --locked -j "$jobs" --manifest-path "$work/source/rust/Cargo.toml"
  install -m 755 "$work/source/rust/target/release/dokploy-rs" "$program.new"
}

if [ -n "${DOKPLOY_BINARY:-}" ]; then
  install -m 755 "$DOKPLOY_BINARY" "$program.new"
elif [ -z "$ref" ] && version=$(newest) && [ -n "$version" ]; then
  download "$version"
else
  build
fi
version=$("$program.new" version) || fail "The program does not run on this server."
mv -f "$program.new" "$program"

say "Preparing Docker"
"$program" prepare

if [ ! -f "$settings" ]; then
  say "Creating the database"
  if docker volume inspect dokploy-rs-postgres >/dev/null 2>&1; then
    fail "There is a database of an earlier install (Docker volume dokploy-rs-postgres), but its password in $settings is missing. Restore that file, or delete the container and the volume dokploy-rs-postgres if you do not need the data."
  fi
  database_port=5432
  while (exec 3<>"/dev/tcp/127.0.0.1/$database_port") 2>/dev/null; do database_port=$((database_port + 1)); done
  password=$(secret)
  (umask 077
   cat >"$settings.part" <<SETTINGS
DATABASE_URL=postgres://dokploy:$password@127.0.0.1:$database_port/dokploy
BETTER_AUTH_SECRET=$(secret)
DOKPLOY_REPOSITORY=$repository
HOST=0.0.0.0
PORT=$port
SETTINGS
   printf 'POSTGRES_USER=dokploy\nPOSTGRES_DB=dokploy\nPOSTGRES_PASSWORD=%s\n' "$password" >"$work/database.env")
  docker run -d --name dokploy-rs-postgres --restart unless-stopped --env-file "$work/database.env" \
    -p "127.0.0.1:$database_port:5432" -v dokploy-rs-postgres:/var/lib/postgresql/data postgres:17-alpine >/dev/null
  mv "$settings.part" "$settings"
fi
# The server that only sets up the files of a new database answers on its socket, not on this address.
ready=
for _ in $(seq 60); do
  if docker exec dokploy-rs-postgres pg_isready -q -h 127.0.0.1 -U dokploy 2>/dev/null; then ready=yes; break; fi
  sleep 1
done
[ -n "$ready" ] || fail "The database does not start. Look at: docker logs dokploy-rs-postgres"

cat >"$unit" <<UNIT
[Unit]
Description=Dokploy
After=network-online.target docker.service
Wants=network-online.target docker.service

[Service]
EnvironmentFile=$settings
Environment=HOME=/root
ExecStart=$program
Restart=always
RestartSec=3
LimitNOFILE=1048576

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable -q dokploy-rs
systemctl restart dokploy-rs

for _ in $(seq 60); do
  if curl -fsS -o /dev/null --noproxy '*' "http://127.0.0.1:$port/login" 2>/dev/null; then
    address=$(ip route get 1.1.1.1 2>/dev/null | sed -n 's/.* src \([^ ]*\).*/\1/p')
    say "Dokploy $version is running at http://${address:-ADDRESS-OF-THIS-SERVER}:$port"
    echo "Open it now and create the owner account: whoever does that first owns this install."
    echo "If the page does not load, open TCP port $port in the firewall of this server and of its provider."
    exit 0
  fi
  sleep 1
done
fail "Dokploy does not answer. Look at: journalctl -u dokploy-rs"
