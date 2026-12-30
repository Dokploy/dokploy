# Dokploy Agent

A lightweight metrics agent for Dokploy. It reads host and container metrics and pushes them to the Dokploy panel at a fixed interval.

The agent is stateless: it stores nothing on disk, serves no HTTP API and opens no ports. The panel stores, aggregates and expires the data.

- No dependencies outside the Go standard library
- Static binary (`CGO_ENABLED=0`) in a `scratch` image: ~2.5 MB compressed
- About 5 MB of RAM at runtime

## What it collects

**Host:** CPU %, load average, memory, swap, disk usage, disk read/write rates, network rx/tx rates and uptime. It also sends static info: hostname, OS, kernel, architecture, CPU model and core count.

**Containers** (running only): CPU %, memory used and limit, network rx/tx rates, block I/O rates, state and health. Each container also carries its Swarm service name (`com.docker.swarm.service.name`) and Compose project (`com.docker.compose.project`), so the panel can map it to a Dokploy app.

Host metrics come from `/proc` and `/sys`. Container metrics come from the Docker API over the Unix socket, with no `docker` CLI involved. CPU and rates are averages over the whole interval, not one-second snapshots.

## Configuration

| Variable | Required | Default | Description |
|---|---|---|---|
| `DOKPLOY_URL` | yes | | Panel endpoint that receives the metrics, or `unix:///path/to.sock` to send them over a Unix socket |
| `TOKEN` | yes | | Sent as `Authorization: Bearer <TOKEN>` |
| `INTERVAL` | no | `60` | Seconds between reports |
| `HEADERS` | no | | Extra request headers, `Name: value, Name2: value2` |
| `HOST_PROC` | no | `/proc` | Path to the host's `/proc` |
| `HOST_SYS` | no | `/sys` | Path to the host's `/sys` |
| `DISK_PATH` | no | `/` | Filesystem used for disk usage |
| `OS_RELEASE` | no | `/etc/os-release` | Used to read the OS name |
| `DOCKER_SOCKET` | no | `/var/run/docker.sock` | Docker API socket |

### Resource alerts

In **Infrastructure → Monitoring → Monitoring settings**, set a CPU, memory
or disk percentage for each server. Zero disables a resource (the default).
Select an averaging window of 1–30 minutes, then save and redeploy. Enable
**Server threshold reached** on the desired channels in **Settings → Notifications**.

For example, with 80% and a five-minute window at the default interval, the
panel checks the last five reports once per minute. It sends one alert when
the average exceeds 80% and a recovery when it returns to 80% or below.
Incomplete windows and missing disk or memory totals do not trigger recovery.
Disk usage covers the filesystem at the agent's `DISK_PATH` (default `/`).

Remote alerts use the server's organization. For the local server, the
panel selects the instance owner's default owned organization, falling back
to their oldest owner membership. No alerts are broadcast across organizations.

### Behind Cloudflare Access or another proxy

If the panel sits behind Cloudflare Zero Trust, create a service token and pass it with `HEADERS`:

```shell
HEADERS="CF-Access-Client-Id: <id>, CF-Access-Client-Secret: <secret>"
```

This works with any proxy that authenticates with a static header, such as basic auth.

## Running

```shell
docker run -d --name dokploy-agent \
  --network host \
  -v /var/run/docker.sock:/var/run/docker.sock:ro \
  -v /proc:/host/proc:ro \
  -v /sys:/host/sys:ro \
  -v /etc/os-release:/etc/os-release:ro \
  -e HOST_PROC=/host/proc \
  -e HOST_SYS=/host/sys \
  -e DOKPLOY_URL=https://dokploy.example.com/api/agent/metrics \
  -e TOKEN=<server token> \
  dokploy/agent
```

`--network host` is needed so the network counters are the host's, not the container's.

## Payload

The agent sends one `POST` with a JSON body per interval:

```json
{
  "timestamp": 1765692690000,
  "info": { "hostname": "server-1", "os": "Ubuntu 24.04 LTS", "kernel": "6.8.0", "arch": "amd64", "cpuModel": "AMD EPYC", "cpuCores": 4 },
  "host": { "cpu": 6.21, "load": [0.4, 0.3, 0.2], "memUsed": 4248354816, "memTotal": 8320954368, "swapUsed": 0, "swapTotal": 0, "diskUsed": 53611724800, "diskTotal": 977896124416, "diskRead": 0, "diskWrite": 1343520, "netRx": 141976, "netTx": 92397, "uptime": 618655 },
  "containers": [
    { "id": "50e07274b269", "name": "app.1.xyz", "image": "nginx", "service": "app", "state": "running", "health": "healthy", "cpu": 0.67, "memUsed": 4521984, "memLimit": 8320954368, "netRx": 0, "netTx": 0, "diskRead": 0, "diskWrite": 0 }
  ]
}
```

Memory and disk are in bytes. `netRx`, `netTx`, `diskRead` and `diskWrite` are in bytes per second. `cpu` is a percentage. For containers it can go above 100 when a container uses more than one core.

If the panel is unreachable, the agent keeps up to 30 reports and sends them in order once the panel responds again.

## Building

```shell
docker build -f Dockerfile.agent -t dokploy/agent .
```

Run the command from the repository root.
