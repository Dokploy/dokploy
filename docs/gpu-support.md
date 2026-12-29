# GPU Support

Dokploy can configure Docker Swarm to advertise NVIDIA GPUs as the generic
resource `GPU`. Applications can then reserve a GPU count in their resource
settings.

When every detected GPU has a unique UUID (the normal case), Dokploy advertises
each GPU as a named generic resource:

```json
"node-generic-resources": [
  "GPU=GPU-aaaa1111-1111-1111-1111-111111111111",
  "GPU=GPU-bbbb2222-2222-2222-2222-222222222222"
]
```

A service reservation of `GPU=1` then consumes one named GPU, and Docker Swarm
injects the assigned UUID into the container as `DOCKER_RESOURCE_GPU`. The
NVIDIA container runtime uses that value to expose only the assigned GPU. Swarm
picks which UUID a replica receives; it does not support pinning a service to a
specific named GPU through generic resource reservations. If GPUs cannot be
uniquely identified by UUID, Dokploy falls back to the legacy count-based
resource (`"GPU=<count>"`).

## Requirements

On the server that owns the GPUs:

- An NVIDIA GPU with a working driver (`nvidia-smi` must succeed).
- CUDA support reported by `nvidia-smi`.
- `nvidia-container-runtime` installed on the host.
- Docker Swarm initialized for that server.

## Enabling GPU support

Open **Server Settings → GPU Setup** (local server) or **Infrastructure → GPU
setup** (remote server) and select **Enable GPU**.

If the NVIDIA driver and a GPU are detected but `nvidia-container-runtime` is
missing, the dialog offers **Install NVIDIA Container Toolkit**. The button is
only shown when the host distribution is supported (Debian/Ubuntu with
`apt-get`, or RHEL/Fedora/CentOS-family with `dnf`/`yum`). It installs the
toolkit from NVIDIA's official package repository using fixed package-manager
commands, requires admin permission, and is recorded in the audit log. It does
not install GPU drivers, enable CUDA, or restart Docker. On other
distributions, the dialog links to NVIDIA's manual installation guide.

When the toolkit is already installed on a supported distribution, the dialog
checks the package manager's metadata for a newer `nvidia-container-toolkit`
package. If an update is available, it shows the installed/available versions
and offers **Update NVIDIA Container Toolkit**, which runs the fixed package
manager upgrade command, requires admin permission, and is recorded in the
audit log. The check uses local package metadata (for example `apt-cache` and
`dnf --cacheonly`) and does not refresh repository indexes; update metadata
with the host's normal package-manager update timer or manually if needed.
Updating the toolkit does not install GPU drivers or restart Docker.

Setup performs the following steps:

1. Reads the existing `/etc/docker/daemon.json` and merges in the NVIDIA
   runtime, `default-runtime: nvidia`, and `node-generic-resources` entries for
   the detected GPUs. Unrelated Docker settings and non-GPU generic resources
   are preserved. Existing legacy `GPU=<count>` entries are replaced.
2. Validates the merged configuration with `dockerd --validate` before writing
   anything, when supported by the installed Docker version.
3. Updates `/etc/nvidia-container-runtime/config.toml` with
   `swarm-resource = "DOCKER_RESOURCE_GPU"`, preserving existing settings.
4. Labels the Swarm node with `gpu=true`.
5. Backs up the previous configuration under
   `/var/backups/dokploy/gpu-setup-<timestamp>/`. Existing configuration
   files keep their owner and permissions; newly created files are root-only.
6. Restarts Docker and verifies that Swarm advertises the expected GPU resources.

If setup fails before the Docker restart, the previous configuration files are
restored automatically. Existing manual configurations using lowercase `gpu=`
or named UUID resources are recognized in the status check; running **Enable
GPU** / **Reconfigure GPU** normalizes them to the UUID-based format above.

Do not add a GPU generic-resource reservation to the Dokploy service itself.
Dokploy only needs Docker access to configure and monitor the host; reserving a
GPU for Dokploy can prevent its own task from starting when the node advertises
named GPU resources.

### Running Dokploy in a container

Dokploy's production container does not include host administration tools. For
a local server, GPU setup and status checks run through a short-lived,
digest-pinned privileged helper container that enters the host namespaces with
`nsenter`. This requires:

- The Docker socket to be mounted into Dokploy (the default deployment).
- Permission to start privileged containers.

Because restarting Docker would interrupt the Dokploy container itself, the
restart is scheduled shortly after the HTTP response when `systemd-run` is
available. On hosts without `systemd-run`, the UI reports that a manual Docker
restart is required to apply the configuration.

For remote servers, setup runs over SSH using passwordless `sudo` (or root).

## GPU monitoring and backups

The GPU setup dialog shows:

- Driver version, GPU model, per-GPU UUID, memory total/used, and utilization.
- CUDA version and NVIDIA runtime status.
- Swarm runtime configuration, scheduling mode, and advertised GPU count.
- Previous configuration backups with their paths.

Use **Restore** on a backup to write back its `daemon.json` and
`config.toml`, then restart Docker. Backups beyond the 10 most recent are
pruned automatically.

## Deploying GPU workloads

### Applications

In an application's **Advanced → Resources** section, set **GPUs** to the
number of GPUs the service should reserve. Dokploy validates the request against
the GPUs advertised by eligible Swarm nodes (including workers, and respecting
placement constraints) and sets the Swarm generic resource reservation:

```json
{
  "Reservations": {
    "GenericResources": [
      { "DiscreteResourceSpec": { "Kind": "GPU", "Value": 1 } }
    ]
  }
}
```

Swarm schedules the service only on nodes advertising that GPU resource and
assigns the specific GPU UUIDs. A GPU manager node is not required if worker
nodes advertise the GPUs. Use an image with the NVIDIA runtime libraries
required by your workload.

After deployment, the same **Resources** section shows each replica's node,
state, and the GPU UUIDs reported in its `DOCKER_RESOURCE_GPU` environment
variable. The list refreshes automatically while the panel is open. In legacy
count-based scheduling Docker reports only a numeric resource allocation, so
individual GPU UUIDs are not shown.

Preview deployments do not reserve GPUs, even when the application itself sets
a GPU count. This prevents preview environments from consuming GPUs needed by
production replicas.

### Strict GPU pinning

Docker Swarm does not support requesting a specific named generic resource in a
service reservation. Swarm chooses which advertised GPU UUID is assigned to
each replica. Do not bypass Swarm by hard-coding `NVIDIA_VISIBLE_DEVICES`; doing
so can overcommit a GPU because Swarm would no longer account for the
reservation.

If a workload must always run on a specific physical GPU, place it on a
dedicated single-GPU server (or one server per GPU) and reserve a GPU there.
This keeps scheduling enforced by Swarm while making the physical GPU
deterministic.

### Compose stacks

For compose services deployed as stacks, add a generic GPU reservation:

```yaml
services:
  app:
    image: nvidia/cuda:12.6.0-base-ubuntu24.04
    deploy:
      resources:
        reservations:
          generic_resources:
            - discrete_resource_spec:
                kind: GPU
                value: 1
```

## Troubleshooting

- **`no suitable node (insufficient resources)`**: verify the server's GPU
  setup completed and that the advertised GPU resources cover the sum of
  reservations across running services.
- **Docker rejected `daemon.json`**: fix the reported setting in the existing
  `/etc/docker/daemon.json`; merge validation runs before any file is changed.
- **Status shows driver/CUDA/runtime missing**: install the NVIDIA driver and
  CUDA support on the host first. If the driver is present and the runtime is
  missing, use **Install NVIDIA Container Toolkit** when offered, or follow
  NVIDIA's manual guide on unsupported distributions, then refresh.
- **No toolkit update button appears**: package-manager metadata may be stale,
  or the installation did not come from the package repository. Refresh the
  host's package metadata or update the toolkit manually, then refresh status.
- **A container receives a different GPU than expected**: Docker Swarm selects
  named generic resources itself. See [Strict GPU pinning](#strict-gpu-pinning)
  and use a dedicated single-GPU server if the workload must always use a
  specific physical GPU.
- **Docker did not restart automatically**: restart Docker manually on the
  server (`systemctl restart docker`, `service docker restart`, or
  `rc-service docker restart`) and refresh the GPU status.
