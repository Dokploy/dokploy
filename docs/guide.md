# OpenDeploy guide

- [Install](#install)
- [Connect a server](#connect-a-server)
- [Deploy an application](#deploy-an-application)
- [Security](#security)
- [Releases and updates](#releases-and-updates)
- [Run it by hand](#run-it-by-hand)
- [Members](#members)
- [Moving from the TypeScript build](#moving-from-the-typescript-build)
- [Names that stay](#names-that-stay)

"The TypeScript build" is [Dokploy](https://github.com/Dokploy/dokploy), from which OpenDeploy was ported. Its code is on
the `canary` branch.

## Install

### On a server

```sh
curl -fsSL https://raw.githubusercontent.com/mh-miyad/dokploy/main/install.sh -o install.sh
sudo bash install.sh
```

The installer brings Docker and the database, runs OpenDeploy as the systemd service `opendeploy`, and prints a
link such as `http://203.0.113.5:3000/setup?token=...`. It creates your account and works once. If the page does
not open, allow TCP port 3000 in the firewall on your provider's website.

When you have an account, OpenDeploy sets up the web server for your applications, turns on the firewall, blocks
addresses that guess SSH passwords, and lets security updates install themselves.

**Then turn on HTTPS.** Until you do, your password crosses the network unencrypted. Open Web Server, and enter a
domain that points to the server or press "Use a free address with HTTPS". Open OpenDeploy at that address, go to
Web Server again and press "Close port 3000".

Should you ever lose the domain, this opens the port again:

```sh
sudo OPENDEPLOY_HOST=0.0.0.0 bash install.sh
```

Or leave it closed, run `ssh -L 3000:127.0.0.1:3000 root@YOUR-SERVER` on your computer and open
`http://localhost:3000`.

A server with 1 GB of memory and 20 GB of disk is enough. Docker, the database, the web server, OpenDeploy
and one application with its own PostgreSQL and Redis took 640 MB together in a test.

The installer downloads the newest release, for x86_64 or aarch64, and checks it. Without a release, or with
`OPENDEPLOY_REF`, it builds OpenDeploy from source. That needs 4 GB of memory and swap together, and with less the installer adds swap
for that time. It took 12 minutes on a server with one processor core and 1 GB of memory.

Do the same again to update. The program and the database from before are kept, see
[Releases and updates](#releases-and-updates). The settings with the encryption key are in `/etc/opendeploy.env`.
Keep a copy of that file: without it the saved SSH keys and variables cannot be read.

| Variable | Meaning |
| --- | --- |
| `PORT` | Port of the web interface, 3000 if it is not set |
| `OPENDEPLOY_HOST` | `0.0.0.0` lets everybody reach the login, `127.0.0.1` only this machine. Without it, a new install takes the first on a server and the second on a computer with a desktop |
| `OPENDEPLOY_LEAVE_MACHINE=1` | Leaves the firewall, swap and updates of the machine as they are |
| `OPENDEPLOY_REF` | Branch, tag or commit to build from source |
| `OPENDEPLOY_BINARY` | Path of a program that you built yourself |

### On your own computer

**Linux:** the same two commands. Only this computer can open the web interface then, and its firewall stays as it is.

**Windows:** install [WSL](https://learn.microsoft.com/windows/wsl/install) with Ubuntu and run the two commands
in its window. WSL stops soon after its last window is closed, and OpenDeploy with it.

**Mac, and every computer with Docker:**

```sh
git clone https://github.com/mh-miyad/dokploy.git opendeploy
cd opendeploy
docker compose up -d
docker compose logs opendeploy
```

The first start builds the program, which takes several minutes. The log shows the link that creates your
account. This version manages your servers and deploys to them. It does not deploy to the computer it runs on.
Only programs on that computer can open it.

## Connect a server

Open Remote Servers → Quick Connect. It asks you to turn on two-factor authentication first, because whoever
gets into your account controls your servers.

1. Enter the name, IP address, SSH port and user name of the server.
2. OpenDeploy shows the fingerprint of what answers there. Compare it in the console on your provider's
   website. The password is only sent to the machine with this fingerprint.
3. Choose what to do with the server and enter its password.

| Choice | What happens |
| --- | --- |
| New server: set up everything | Docker from the packages of Ubuntu, Swarm mode, the web server, firewall, protection against guessed passwords, security updates. For Ubuntu 22.04, 24.04 and 26.04. It stops if Docker or a web server is there already |
| Server in use: connect and change nothing on it | Adds one SSH key and shows the containers, volumes and ports. Packages, containers, databases, firewall rules and Traefik stay as they are until you change them yourself |
| Server in use: only watch it | The same, and OpenDeploy refuses every change until you allow them on its Settings tab |
| Only look at it once | Shows the same overview, adds no key and saves nothing |

The password is used once. It is not saved, and it is in no log. OpenDeploy makes a key for this server
alone, checks that it can sign in with it, and uses only that key from then on. The user has to be root or
have `sudo` without a password.

Everything else is on the pages of the server: updates, any command, terminal, files, firewall, services,
Docker, restart. A terminal or a command on a server connected this way asks for a new code from your
authenticator app each time. The Security tab turns on the protection of a new server for one in use, and
turns off signing in over SSH by password. The Settings tab changes the key, and disconnects: that removes
the key from the server and leaves everything else as it is.

For a server that accepts no passwords, add a key under SSH Keys and then the server under Remote Servers.

## Deploy an application

Open Deploy and paste the address of a Git repository. If it has no Dockerfile, OpenDeploy finds out what it
is and how to build and start it: Node.js (Next.js, Nuxt, SvelteKit, Astro, Vite, NestJS and others), .NET,
PHP (Laravel, Symfony, WordPress), Python (Django, FastAPI, Flask, Streamlit), Ruby on Rails, Java (Spring
Boot), Go, Rust, Deno, Hugo and plain HTML. The redirects and headers of `netlify.toml`, `_redirects`,
`_headers` and `vercel.json` work for static sites.

If the code uses PostgreSQL, MySQL, MariaDB, MongoDB or Redis, OpenDeploy starts that database on the same
server and passes its address in the variable the code reads. It also makes up secrets such as `JWT_SECRET`,
and says which variables only you can fill in.

### On a computer that nobody can reach from outside

Free addresses end in `.localhost` there and work on that computer. "Public link" on the Domains tab of an
application gives it an address that everybody can open. Cloudflare runs these links for free and for tests:
the address changes when the computer restarts. For your own domain, connect a Cloudflare Tunnel on the Web
server tab of the server.

## Security

- The first account needs the link that the installer prints. Nobody else can take over a new install.
- Connecting servers by password works only over HTTPS, or in a browser on the computer where OpenDeploy runs. If
  your own reverse proxy handles HTTPS, set `OPENDEPLOY_TRUSTED_PROXY` to its IP address, and let it overwrite
  `X-Forwarded-Proto` and pass on `Host`.
- SSH keys are encrypted in the database. The key for that is only in `/etc/opendeploy.env`. A backup of
  OpenDeploy therefore holds no readable SSH key, and a restore needs that file.
- After ten wrong passwords an address has to wait 15 minutes.
- OpenDeploy controls your servers. Give rights for servers, Docker and deployments only to people whom you
  trust with those machines.

## Releases and updates

To publish a release, raise `version` in `Cargo.toml` and `Cargo.lock` on `main`. Then open Actions on GitHub, choose
Release and press "Run workflow". It tests and builds that version for x86_64 and aarch64, and publishes it with its
tag. Pushing a tag such as `v0.2.0` does the same. The Updates page then offers the release. An update checks the
download, keeps the program and the database from before in `/var/lib/opendeploy/before-update`, and starts OpenDeploy
again. The installer keeps them too. To go back:

```sh
systemctl stop opendeploy
cd /var/lib/opendeploy/before-update
cp opendeploy /usr/local/bin/opendeploy
docker exec -i opendeploy-postgres sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists' <database.dump
systemctl start opendeploy
```

Restore the database together with the program: since SSH keys are encrypted, older programs cannot read
the newer database.

A program built from source looks for releases in `OPENDEPLOY_REPOSITORY`.

## Run it by hand

Needs Rust (built and tested with 1.97) and PostgreSQL.

```sh
cargo build --release
export DATABASE_URL=postgres://USER:PASSWORD@127.0.0.1/DATABASE
export BETTER_AUTH_SECRET=...  # 32 characters or more, always the same
HOST=127.0.0.1 ./target/release/opendeploy
```

`HOST` (default `0.0.0.0`) and `PORT` (default `3000`) are optional. With an empty database the log shows
the link that creates your account.

Do not run this and the TypeScript build against the same database at the same time: both would run
every backup and schedule. Backups need Docker on the server they run on, because they use the
`rclone/rclone` image.

Set `TEMPLATES_URL` to use your own template source instead of `https://templates.dokploy.com`.

Set `BETTER_AUTH_SECRET` to a long random value and keep it safe: it encrypts the saved variables. For an
existing install, use the same `BETTER_AUTH_SECRET` or `ENCRYPTION_KEY` as before (`_FILE` variants work
too), or its variables cannot be read.

Run the binary directly on the host, as root or as a user with passwordless sudo. "This server" manages
the machine the process runs on, so inside a container it would manage that container. Put it behind
HTTPS before using it over the internet.

Back up the database before pointing this build at an existing install.

## Members

Admins can do everything in their organization. Members see only the services they were given. Give
access only to people you trust with the server: someone who can change a service, or who may use Docker,
can also reach other data on the machine it runs on.

Only the first organization and its owner can manage "this server". Every organization can add its own.

If you cannot sign in, run one of these on the server with the same environment variables. Without an
email address they act on the owner.

```sh
opendeploy reset-password [EMAIL]
opendeploy reset-2fa [EMAIL]
```

## Moving from the TypeScript build

Monitoring has to be turned on again for each server, because it no longer uses the settings of the
monitoring container. That container can be removed.

The nightly Docker clean-up stays on where it was on. It now keeps the images of older versions of your
applications, so that going back to them works, and it runs at 23:50 UTC.

A new install does not start on a server where Dokploy runs. To move, make a backup of Dokploy itself
there, start a new OpenDeploy with the same `BETTER_AUTH_SECRET` or `ENCRYPTION_KEY`, and restore the backup
on its Backups page.

## Names that stay

These keep their Dokploy names, so that servers, Compose files, templates, scripts and dashboards made for
it work without changes: the folder `/etc/dokploy`, the Docker network `dokploy-network`, the container
`dokploy-traefik` and its routers, the `dokploy.*` labels, the `dokploy_*` labels of metrics, the variable
`DOKPLOY_DEPLOY_URL` in previews, and fields of the database and the API such as `dokployBackup`.
Templates come from `templates.dokploy.com` unless `TEMPLATES_URL` names another source.
