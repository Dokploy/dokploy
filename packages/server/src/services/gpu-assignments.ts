import { getRemoteDocker } from "../utils/servers/remote-docker";
import { findApplicationById } from "./application";
import type { DockerNode } from "./cluster";

const GPU_RESOURCE_ENV = "DOCKER_RESOURCE_GPU";
const GPU_UUID_PATTERN = /^(?:GPU|MIG)-[A-Za-z0-9-]+(?:\/[A-Za-z0-9-]+)*$/;

type SwarmTask = {
	ID?: string;
	Slot?: number;
	NodeID?: string;
	Status?: {
		State?: string;
		ContainerStatus?: {
			ContainerID?: string;
		};
	};
};

export type ApplicationGpuAssignment = {
	taskId: string;
	slot: number | null;
	node: string;
	state: string;
	containerId: string | null;
	gpuUuids: string[];
	error?: string;
};

export type ApplicationGpuAssignments = {
	gpuCount: number;
	tasks: ApplicationGpuAssignment[];
	error?: string;
};

export const parseGpuUuidsFromEnv = (env: string[] | undefined): string[] => {
	const entry = env?.find((item) => item.startsWith(`${GPU_RESOURCE_ENV}=`));
	if (!entry) return [];

	const value = entry.slice(GPU_RESOURCE_ENV.length + 1).trim();
	if (!value) return [];

	return Array.from(
		new Set(
			value
				.split(/[,\s]+/)
				.map((item) => item.trim())
				.filter((item) => GPU_UUID_PATTERN.test(item)),
		),
	);
};

export const getApplicationGpuAssignments = async (
	applicationId: string,
): Promise<ApplicationGpuAssignments> => {
	const application = await findApplicationById(applicationId);
	const gpuCount = application.gpuCount ?? 0;
	if (gpuCount <= 0) {
		return { gpuCount, tasks: [] };
	}

	const docker = await getRemoteDocker(application.serverId);
	const [rawTasks, nodes] = await Promise.all([
		docker
			.listTasks({
				filters: JSON.stringify({
					service: [application.appName],
					"desired-state": ["running"],
				}),
			})
			.then((tasks): { tasks: SwarmTask[]; error?: string } => ({
				tasks: tasks as SwarmTask[],
			}))
			.catch((error: unknown) => ({
				tasks: [] as SwarmTask[],
				error: error instanceof Error ? error.message : "Failed to list tasks",
			})),
		docker.listNodes().catch(() => []),
	]);

	const nodeById = new Map(
		(nodes as DockerNode[]).map((node) => [node.ID, node]),
	);
	const hostnames = new Map(
		(nodes as DockerNode[]).map((node) => [
			node.ID,
			node.Description?.Hostname ?? node.ID,
		]),
	);
	const organizationId = application.environment?.project?.organizationId;
	const remoteDockers = new Map<string, ReturnType<typeof getRemoteDocker>>();

	const getNodeDocker = (serverId: string) => {
		let pending = remoteDockers.get(serverId);
		if (!pending) {
			pending = getRemoteDocker(serverId);
			remoteDockers.set(serverId, pending);
		}
		return pending;
	};

	type ServerCandidate = {
		serverId: string;
		ipAddress: string;
		name: string;
	};
	let serversPromise: Promise<ServerCandidate[]> | null = null;
	const getOrganizationServers = () => {
		if (!organizationId) return Promise.resolve([] as ServerCandidate[]);
		if (!serversPromise) {
			serversPromise = Promise.all([
				import("../db"),
				import("../db/schema/server"),
			]).then(([{ db, eq }, { server }]) =>
				db.query.server.findMany({
					where: eq(server.organizationId, organizationId),
					columns: { serverId: true, ipAddress: true, name: true },
				}),
			);
		}
		return serversPromise;
	};

	const nodeServerIds = new Map<string, string>();
	let nodeIdentityLookup: Promise<void> | null = null;
	const lookupNodeServerIds = async (servers: ServerCandidate[]) => {
		if (!nodeIdentityLookup) {
			nodeIdentityLookup = Promise.all(
				servers
					.filter((candidate) => candidate.serverId !== application.serverId)
					.map(async (candidate) => {
						try {
							const candidateDocker = await getNodeDocker(candidate.serverId);
							const info = await candidateDocker.info?.();
							const swarmNodeId = info?.Swarm?.NodeID;
							if (typeof swarmNodeId === "string" && swarmNodeId.trim()) {
								nodeServerIds.set(swarmNodeId.trim(), candidate.serverId);
							}
						} catch {}
					}),
			).then(() => undefined);
		}
		await nodeIdentityLookup;
	};

	const resolveNodeServerId = async (nodeId: string) => {
		if (!organizationId) return null;
		const node = nodeById.get(nodeId);
		if (!node) return null;
		const addresses = new Set(
			[node.Status?.Addr, node.Description?.Hostname, node.Spec?.Name].filter(
				(value): value is string => Boolean(value),
			),
		);
		const servers = (await getOrganizationServers()).filter(
			(candidate) => candidate.serverId !== application.serverId,
		);
		if (addresses.size > 0) {
			const direct = servers.find(
				(candidate) =>
					addresses.has(candidate.ipAddress) || addresses.has(candidate.name),
			);
			if (direct) return direct.serverId;
		}
		await lookupNodeServerIds(servers);
		return nodeServerIds.get(nodeId) ?? null;
	};

	const sortedTasks = [...rawTasks.tasks].sort((a, b) => {
		const slotDiff =
			(a.Slot ?? Number.MAX_SAFE_INTEGER) - (b.Slot ?? Number.MAX_SAFE_INTEGER);
		if (slotDiff !== 0) return slotDiff;
		return (a.ID ?? "").localeCompare(b.ID ?? "");
	});

	const tasks = await Promise.all(
		sortedTasks.map(async (task): Promise<ApplicationGpuAssignment> => {
			const state = task.Status?.State ?? "unknown";
			const containerId = task.Status?.ContainerStatus?.ContainerID ?? null;
			const base = {
				taskId: task.ID ?? "",
				slot: task.Slot ?? null,
				node:
					(task.NodeID && hostnames.get(task.NodeID)) ||
					task.NodeID ||
					"unassigned",
				state,
				containerId,
			};

			if (state !== "running" || !containerId) {
				return { ...base, gpuUuids: [] };
			}

			try {
				const inspect = await docker.getContainer(containerId).inspect();
				return {
					...base,
					gpuUuids: parseGpuUuidsFromEnv(inspect.Config?.Env),
				};
			} catch (error) {
				let failure = error;
				if (task.NodeID) {
					try {
						const nodeServerId = await resolveNodeServerId(task.NodeID);
						if (nodeServerId) {
							const nodeDocker = await getNodeDocker(nodeServerId);
							const inspect = await nodeDocker
								.getContainer(containerId)
								.inspect();
							return {
								...base,
								gpuUuids: parseGpuUuidsFromEnv(inspect.Config?.Env),
							};
						}
					} catch (nodeError) {
						failure = nodeError;
					}
				}
				return {
					...base,
					gpuUuids: [],
					error:
						failure instanceof Error
							? failure.message
							: "Failed to inspect container",
				};
			}
		}),
	);

	return {
		gpuCount,
		tasks,
		...(rawTasks.error ? { error: rawTasks.error } : {}),
	};
};
