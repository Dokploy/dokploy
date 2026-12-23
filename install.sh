#!/usr/bin/env bash
# Installs OpenDeploy on a Linux computer or server with systemd, or updates it. Run it as root.
#
#   OPENDEPLOY_REF            branch, tag or commit to build from source instead of using a release
#   OPENDEPLOY_REPOSITORY     owner/name on GitHub
#   OPENDEPLOY_BINARY         path of a finished program to install
#   OPENDEPLOY_LEAVE_MACHINE  set it to 1 to keep the firewall, swap and updates of this machine as they are
#   PORT                      port of the web interface, 3000 if not set
set -euo pipefail

repository=${OPENDEPLOY_REPOSITORY:-mh-miyad/dokploy}
ref=${OPENDEPLOY_REF:-}
program=/usr/local/bin/opendeploy
settings=/etc/opendeploy.env
unit=/etc/systemd/system/opendeploy.service
# The names from before this program was called OpenDeploy.
old=dokploy-rs

say() { printf '\n==> %s\n' "$*"; }
fail() { printf '\nError: %s\n' "$*" >&2; exit 1; }
secret() { od -An -N32 -tx1 /dev/urandom | tr -d ' \n'; }

[ "$(id -u)" = 0 ] || fail "Run this as root, for example with sudo."
wsl=
if grep -qi microsoft /proc/version; then wsl=yes; fi
if [ ! -d /run/systemd/system ]; then
  [ -z "$wsl" ] || fail "Turn on systemd first. Run this here:
  printf '[boot]\nsystemd=true\n' | sudo tee -a /etc/wsl.conf
Then run  wsl --shutdown  in PowerShell, open this window again and repeat the install."
  fail "This needs Linux with systemd. On other systems use compose.yaml of $repository."
fi
if command -v docker >/dev/null && docker service inspect dokploy >/dev/null 2>&1; then
  fail "Dokploy runs on this server. Use an empty server, so that the two do not manage the same services."
fi
if [ -f "$settings" ]; then
  port=$(sed -n 's/^PORT=//p' "$settings")
elif [ -f "/etc/$old.env" ]; then
  port=$(sed -n 's/^PORT=//p' "/etc/$old.env")
else
  port=${PORT:-3000}
  [[ $port =~ ^[0-9]+$ ]] || fail "PORT must be a number."
  if (exec 3<>"/dev/tcp/127.0.0.1/$port") 2>/dev/null; then
    fail "Something already uses port $port. Choose another one with PORT."
  fi
fi

work=$(mktemp -d /var/tmp/opendeploy-install-XXXXXX)
trap 'swapoff "$work/swap" 2>/dev/null || true; rm -rf "$work" "$program.new"' EXIT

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
    tr -d ' \n' | grep -o '"tag_name":"v[0-9.]*"[^{}]*"prerelease":false' |
    sed 's/.*"v\([0-9.]*\)".*/\1/' | sort -V | tail -n 1 || true
}

download() {
  local file from
  file=opendeploy-$(uname -m)-linux
  from=https://github.com/$repository/releases/download/v$1
  say "Downloading version $1"
  curl -fL --progress-bar "$from/$file" -o "$work/$file"
  curl -fsSL "$from/SHA256SUMS" -o "$work/SHA256SUMS"
  (cd "$work" && grep -E " [ *]?$file\$" SHA256SUMS | sha256sum -c -)
  install -m 755 "$work/$file" "$program.new"
}

# In MB, with swap.
memory() { awk '/^(MemTotal|SwapTotal):/ { sum += $2 } END { print int(sum / 1024) }' /proc/meminfo; }

# Lends the machine swap until the program is built.
lend_swap() {
  local free
  free=$(df --output=avail -m "$work" | tail -n 1)
  if [ "$free" -ge $(($1 + 4000)) ]; then
    say "Adding $1 MB of swap until the program is built, because this machine has little memory"
    (umask 077; dd if=/dev/zero of="$work/swap" bs=1M count="$1" status=none)
    if mkswap "$work/swap" >/dev/null && swapon "$work/swap"; then return; fi
  fi
  fail "Building from source needs 4 GB of memory and swap together, and this machine has $(memory) MB. Add a swap file, or build the program on another machine and pass its path as OPENDEPLOY_BINARY."
}

build() {
  local jobs
  if [ "$(memory)" -lt 3500 ]; then lend_swap $((4096 - $(memory))); fi
  jobs=$(($(memory) / 2000)); [ "$jobs" -le "$(nproc)" ] || jobs=$(nproc)
  say "Building from source. This takes a while."
  if command -v apt-get >/dev/null; then packages git gcc libc6-dev ca-certificates
  else packages git gcc glibc-devel; fi
  git clone -q --filter=blob:none --no-checkout "https://github.com/$repository.git" "$work/source"
  git -C "$work/source" -c advice.detachedHead=false checkout -q "${ref:-origin/main}"
  [ -f "$work/source/Cargo.toml" ] || fail "${ref:-main} of $repository does not hold OpenDeploy. Name another branch with OPENDEPLOY_REF."
  export RUSTUP_HOME=$work/rustup CARGO_HOME=$work/cargo
  curl -fsSL "https://static.rust-lang.org/rustup/dist/$(uname -m)-unknown-linux-gnu/rustup-init" -o "$work/rustup-init"
  chmod 755 "$work/rustup-init"
  "$work/rustup-init" -y -q --no-modify-path --profile minimal
  OPENDEPLOY_REPOSITORY=$repository CARGO_PROFILE_RELEASE_LTO=off \
    "$work/cargo/bin/cargo" build --release --locked -j "$jobs" --manifest-path "$work/source/Cargo.toml"
  install -m 755 "$work/source/target/release/opendeploy" "$program.new"
}

if [ -n "${OPENDEPLOY_BINARY:-}" ]; then
  install -m 755 "$OPENDEPLOY_BINARY" "$program.new"
elif [ -z "$ref" ] && version=$(newest) && [ -n "$version" ]; then
  download "$version"
else
  build
fi
version=$("$program.new" version) || fail "The program does not run on this server."

say "Preparing Docker"
"$program.new" prepare

if [ ! -f "$settings" ] && [ -f "/etc/$old.env" ]; then
  say "Taking over the install named $old"
  systemctl disable -q --now "$old"
  if docker container inspect "$old-postgres" >/dev/null 2>&1; then docker rename "$old-postgres" opendeploy-postgres; fi
  if [ -d "/var/lib/$old" ]; then mv "/var/lib/$old" /var/lib/opendeploy; fi
  (umask 077; sed 's/^DOKPLOY_REPOSITORY=/OPENDEPLOY_REPOSITORY=/' "/etc/$old.env" >"$settings.part")
  mv "$settings.part" "$settings"
  mv -f "/usr/local/bin/$old" "$program"
  rm -f "/etc/$old.env" "/etc/systemd/system/$old.service"
fi
if [ ! -f "$settings" ]; then
  say "Creating the database"
  if docker volume inspect opendeploy-postgres >/dev/null 2>&1; then
    fail "There is a database of an earlier install (Docker volume opendeploy-postgres), but its password in $settings is missing. Restore that file, or delete the container and the volume opendeploy-postgres if you do not need the data."
  fi
  for try in 1 2 3; do
    if docker pull -q postgres:17-alpine >/dev/null; then break; fi
    [ "$try" -lt 3 ] || fail "Docker could not download the database. Check the internet connection of this machine and run this again."
    sleep 5
  done
  database_port=5432
  while (exec 3<>"/dev/tcp/127.0.0.1/$database_port") 2>/dev/null; do database_port=$((database_port + 1)); done
  password=$(secret)
  (umask 077
   cat >"$settings.part" <<SETTINGS
DATABASE_URL=postgres://opendeploy:$password@127.0.0.1:$database_port/opendeploy
BETTER_AUTH_SECRET=$(secret)
OPENDEPLOY_SETUP_TOKEN=$(secret)
OPENDEPLOY_REPOSITORY=$repository
HOST=127.0.0.1
PORT=$port
${OPENDEPLOY_LEAVE_MACHINE:+OPENDEPLOY_LEAVE_MACHINE=1}
SETTINGS
   printf 'POSTGRES_USER=opendeploy\nPOSTGRES_DB=opendeploy\nPOSTGRES_PASSWORD=%s\n' "$password" >"$work/database.env")
  docker run -d --name opendeploy-postgres --restart unless-stopped --env-file "$work/database.env" \
    -p "127.0.0.1:$database_port:5432" -v opendeploy-postgres:/var/lib/postgresql/data postgres:17-alpine \
    postgres -c shared_buffers=32MB -c max_connections=40 -c maintenance_work_mem=32MB -c min_wal_size=32MB -c max_wal_size=256MB -c jit=off >/dev/null
  mv "$settings.part" "$settings"
fi
if ! grep -q '^OPENDEPLOY_SETUP_TOKEN=' "$settings"; then
  printf '\nOPENDEPLOY_SETUP_TOKEN=%s\n' "$(secret)" >>"$settings"
fi
# The server that only sets up the files of a new database answers on its socket, not on this address.
ready=
for _ in $(seq 60); do
  if docker exec opendeploy-postgres pg_isready -q -h 127.0.0.1 2>/dev/null; then ready=yes; break; fi
  sleep 1
done
[ -n "$ready" ] || fail "The database does not start. Look at: docker logs opendeploy-postgres"

if [ -x "$program" ] && ! cmp -s "$program.new" "$program"; then
  before=/var/lib/opendeploy/before-update
  say "Keeping the program and the database from before in $before"
  (umask 077; mkdir -p "$before"
   docker exec opendeploy-postgres sh -c 'pg_dump -Fc -U "$POSTGRES_USER" "$POSTGRES_DB"' >"$before/database.dump.part")
  mv "$before/database.dump.part" "$before/database.dump"
  cp "$program" "$before/opendeploy"
fi
mv -f "$program.new" "$program"

cat >"$unit" <<UNIT
[Unit]
Description=OpenDeploy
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
systemctl enable -q opendeploy
systemctl restart opendeploy

for _ in $(seq 60); do
  if curl -fsS -o /dev/null --noproxy '*' "http://127.0.0.1:$port/login" 2>/dev/null; then
    say "OpenDeploy $version is running"
    link=http://localhost:$port
    address=$(ip -4 route get 1.1.1.1 2>/dev/null | sed -n 's/.* src \([0-9.]*\).*/\1/p')
    owner=$link/setup?token=$(sed -n 's/^OPENDEPLOY_SETUP_TOKEN=//p' "$settings")
    # Once there is an owner, this page sends the browser to the login.
    if [ "$(curl -s -o /dev/null -w '%{http_code}' --noproxy '*' "${owner/localhost/127.0.0.1}")" = 200 ]; then
      printf 'Create your account in the browser. The link works once:\n\n  %s\n' "$owner"
    else
      printf 'Open it in the browser:\n\n  %s\n' "$link"
    fi
    if ! grep -q '^HOST=127\.' "$settings"; then
      printf '\nOr as before:\n\n  http://%s:%s\n\nThat way has no HTTPS. Once you open it through a domain or the first link, set HOST=127.0.0.1 in %s and restart opendeploy.\n' "${address:-ADDRESS}" "$port" "$settings"
    fi
    if [ -z "$wsl" ]; then
      printf '\nIf this is a server and not the computer in front of you, run this on your computer first and leave it open:\n\n  ssh -L %s:127.0.0.1:%s root@%s\n' "$port" "$port" "${address:-ADDRESS}"
    fi
    exit 0
  fi
  sleep 1
done
fail "OpenDeploy does not answer. Look at: journalctl -u opendeploy"
