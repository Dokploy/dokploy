import { db } from "@dokploy/server/db";
import { server } from "@dokploy/server/db/schema";
import type { Server } from "@dokploy/server/services/server";
import { TRPCError } from "@trpc/server";
import { and, eq, ne } from "drizzle-orm";
import { ExecError, execAsyncRemote } from "../utils/process/execAsync";
import { SANDBOX_LABEL } from "../utils/sandbox/container";
import { withVectorTargetLock } from "./vector-setup";

const DOKPLOY_RESOURCES = [
	"dokploy-traefik",
	"dokploy-traefik-next",
	"dokploy-traefik-previous",
	"dokploy-agent",
	"dokploy-monitoring",
	"dokploy-vector",
	"dokploy-cadvisor",
	"dokploy-forward-auth",
];

// Docker and the build tools stay: setup doesn't record whether they were there before it ran.
export const uninstallCommand = `
set -e

if [ "$(id -u)" -eq 0 ]; then
	SUDO_CMD=""
elif sudo -n true 2>/dev/null; then
	SUDO_CMD="sudo"
else
	echo "Non-root user requires passwordless sudo access" >&2
	exit 1
fi

HAS_DOCKER=false
HAD_NETWORK=false
if command -v docker >/dev/null 2>&1; then
	HAS_DOCKER=true
	if ! $SUDO_CMD docker info >/dev/null 2>&1; then
		echo "Docker is installed but not responding" >&2
		exit 1
	fi

	NAMES=$($SUDO_CMD docker ps -a --format '{{.Names}}'; $SUDO_CMD docker service ls --format '{{.Name}}' 2>/dev/null || true)
	if echo "$NAMES" | grep -Eq '^dokploy(-postgres)?([.]|$)'; then
		echo "This host runs the Dokploy panel itself" >&2
		exit 1
	fi

	NETWORK_ID=$($SUDO_CMD docker network inspect dokploy-network --format '{{.Id}}' 2>/dev/null || true)
	if [ -n "$NETWORK_ID" ]; then
		HAD_NETWORK=true
	fi

	# Isolated deployments are not on dokploy-network: Traefik joins their own network instead.
	TRAEFIK_NETWORKS=$($SUDO_CMD docker container inspect dokploy-traefik --format '{{range $name, $_ := .NetworkSettings.Networks}}{{println $name}}{{end}}' 2>/dev/null || true)
	WORKLOADS=$(
		{
			for network in dokploy-network $TRAEFIK_NETWORKS; do
				if [ "$network" != "bridge" ]; then
					$SUDO_CMD docker ps -a --filter "network=$network" --format '{{.Names}}'
				fi
			done
			for service in $($SUDO_CMD docker service ls -q 2>/dev/null); do
				$SUDO_CMD docker service inspect "$service" --format '{{.Spec.Name}}{{range .Spec.TaskTemplate.Networks}} {{.Target}}{{end}}'
			done | awk -v id="$NETWORK_ID" '{ for (i = 2; i <= NF; i++) if ($i == "dokploy-network" || $i == id) { print $1; next } }'
		} | grep -Ev '^(${DOKPLOY_RESOURCES.join("|")})([.]|$)' | sort -u || true
	)
	if [ -n "$WORKLOADS" ]; then
		echo "These containers or services still use Dokploy's Traefik or network:" $WORKLOADS >&2
		exit 1
	fi
fi

# Before the container: the timer would try to start it again.
if [ -d /run/systemd/system ]; then
	$SUDO_CMD systemctl disable --now dokploy-traefik.timer dokploy-traefik.service >/dev/null 2>&1 || true
	$SUDO_CMD rm -f /etc/systemd/system/dokploy-traefik.timer /etc/systemd/system/dokploy-traefik.service
	$SUDO_CMD systemctl daemon-reload
fi

if [ "$HAS_DOCKER" = true ]; then
	for name in ${DOKPLOY_RESOURCES.join(" ")}; do
		if $SUDO_CMD docker service inspect "$name" >/dev/null 2>&1; then
			$SUDO_CMD docker service rm "$name" >/dev/null
		fi
		# Tasks take a while to stop, and leaving the Swarm meanwhile orphans their containers.
		TASKS=$($SUDO_CMD docker ps -aq --filter "label=com.docker.swarm.service.name=$name")
		if [ -n "$TASKS" ]; then
			$SUDO_CMD docker rm -f $TASKS >/dev/null 2>&1 || true
		fi
		if $SUDO_CMD docker container inspect "$name" >/dev/null 2>&1; then
			$SUDO_CMD docker rm -f "$name" >/dev/null
		fi
	done

	SANDBOXES=$($SUDO_CMD docker ps -aq --filter label=${SANDBOX_LABEL})
	if [ -n "$SANDBOXES" ]; then
		$SUDO_CMD docker rm -f $SANDBOXES >/dev/null
	fi
	for network in $($SUDO_CMD docker network ls -q --filter label=${SANDBOX_LABEL}); do
		$SUDO_CMD docker network rm "$network" >/dev/null 2>&1 || true
	done

	# With more nodes the network and the Swarm belong to the whole cluster, not to this server.
	if [ "$HAD_NETWORK" = true ] && [ "$($SUDO_CMD docker info --format '{{.Swarm.ControlAvailable}} {{.Swarm.Nodes}}')" = "true 1" ]; then
		# The manager accepts the removal at once, but the network stays on the node until the
		# tasks of the services removed above stop, so the exit code of "network rm" isn't enough.
		attempt=0
		while $SUDO_CMD docker network inspect dokploy-network >/dev/null 2>&1; do
			if [ "$attempt" -ge 30 ]; then
				echo "dokploy-network is still in use" >&2
				exit 1
			fi
			attempt=$((attempt + 1))
			$SUDO_CMD docker network rm dokploy-network >/dev/null 2>&1 || true
			sleep 2
		done

		IN_SWARM=$(
			$SUDO_CMD docker service ls -q &&
				$SUDO_CMD docker secret ls -q &&
				$SUDO_CMD docker config ls -q &&
				$SUDO_CMD docker network ls --filter scope=swarm --format '{{.Name}}' | awk '$0 != "ingress"'
		) || IN_SWARM=unknown
		if [ -z "$IN_SWARM" ]; then
			$SUDO_CMD docker swarm leave --force >/dev/null
		fi
	fi
fi

$SUDO_CMD rm -f /tmp/dokploy-traefik-config.lock
# When /etc/dokploy is a mount point it can be emptied but not removed.
$SUDO_CMD rm -rf /etc/dokploy || [ -z "$($SUDO_CMD ls -A /etc/dokploy)" ]
`;

export const uninstallServer = async (currentServer: Server) => {
	const sameHost = await db.query.server.findFirst({
		where: and(
			eq(server.organizationId, currentServer.organizationId),
			eq(server.ipAddress, currentServer.ipAddress),
			eq(server.port, currentServer.port),
			ne(server.serverId, currentServer.serverId),
		),
		columns: { name: true },
	});
	if (sameHost) {
		throw new TRPCError({
			code: "BAD_REQUEST",
			message: `Dokploy can't be uninstalled from this host because the server "${sameHost.name}" uses it too`,
		});
	}

	try {
		await withVectorTargetLock(currentServer.serverId, () =>
			execAsyncRemote(currentServer.serverId, uninstallCommand),
		);
	} catch (error) {
		const reason =
			(error instanceof ExecError && error.stderr?.trim()) ||
			(error instanceof Error ? error.message : String(error));
		throw new TRPCError({
			code: "BAD_REQUEST",
			message: `Dokploy could not be uninstalled, so the server was not deleted: ${reason}`,
			cause: error,
		});
	}
};
