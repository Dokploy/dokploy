import { db } from "@dokploy/server/db";
import { server } from "@dokploy/server/db/schema";
import { and, eq, isNotNull } from "drizzle-orm";
import { execAsyncRemote } from "../process/execAsync";
import { getRemoteDocker } from "../servers/remote-docker";

/**
 * `docker ps` only sees the containers of one node. Asks the swarm where a
 * service runs instead, and finds the organization's server that is that node.
 *
 * Returns only the node's hostname when none of those servers is that node or
 * answers, and null when the service has no running task on another node.
 */
export const findServiceContainerOnOtherNode = async (
	appName: string,
	serverId: string | null,
	organizationId: string,
): Promise<
	{ serverId: string; containerId: string } | { node: string } | null
> => {
	const manager = await getRemoteDocker(serverId);
	const tasks = await manager
		.listTasks({
			filters: JSON.stringify({
				service: [appName],
				"desired-state": ["running"],
			}),
		})
		.catch(() => []);
	const self = await manager.info().catch(() => null);
	const containersByNode = new Map<string, string>();
	for (const { NodeID, Status } of tasks) {
		const containerId = Status?.ContainerStatus?.ContainerID;
		if (Status?.State !== "running" || !NodeID || !containerId) continue;
		if (NodeID === self?.Swarm?.NodeID) continue;
		containersByNode.set(NodeID, containerId);
	}
	const [firstNodeId] = containersByNode.keys();
	if (!firstNodeId) return null;

	const servers = await db.query.server.findMany({
		where: and(
			eq(server.organizationId, organizationId),
			eq(server.serverStatus, "active"),
			isNotNull(server.sshKeyId),
		),
		columns: { serverId: true },
	});

	try {
		return await Promise.any(
			servers
				.filter((candidate) => candidate.serverId !== serverId)
				.map(async (candidate) => {
					// The node ID proves it is the same swarm; an IP address would not.
					// `timeout` runs on the server: if its Docker hangs, closing our side
					// would not end the command, and its SSH channel would stay in use.
					const { stdout } = await execAsyncRemote(
						candidate.serverId,
						"timeout 10 docker info --format '{{.Swarm.NodeID}}'",
					);
					const containerId = containersByNode.get(stdout.trim());
					if (!containerId) throw new Error("Not a node of this service");
					return { serverId: candidate.serverId, containerId };
				}),
		);
	} catch {
		const node = await manager
			.getNode(firstNodeId)
			.inspect()
			.catch(() => null);
		return { node: node?.Description?.Hostname ?? firstNodeId };
	}
};
