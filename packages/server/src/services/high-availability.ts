import type { PlacementSwarm } from "../db/schema/shared";
import { getAuthConfig } from "../utils/builders";
import { getRemoteDocker } from "../utils/servers/remote-docker";
import { findApplicationById, updateApplication } from "./application";
import type { DockerNode } from "./cluster";

const SPREAD_BY_NODE = "node.id";
const WORKERS_ONLY = "node.role==worker";

type Application = Awaited<ReturnType<typeof findApplicationById>>;

export type HighAvailabilityApplication = Pick<
	Application,
	| "sourceType"
	| "registry"
	| "buildRegistry"
	| "mounts"
	| "healthCheckSwarm"
	| "ports"
>;

export type HighAvailabilityNode = Pick<DockerNode, "Spec" | "Status">;

export type HighAvailabilityCheck = {
	id: "stateless" | "image" | "nodes" | "healthcheck" | "hostPorts";
	ok: boolean;
	message: string;
};

const isWorkersOnlyConstraint = (constraint: string) =>
	constraint.replace(/\s/g, "") === WORKERS_ONLY;

const hasSpreadByNode = (placement: PlacementSwarm | null) =>
	!!placement?.Preferences?.some(
		(p) => p.Spread?.SpreadDescriptor === SPREAD_BY_NODE,
	);

const hasWorkersOnly = (placement: PlacementSwarm | null) =>
	!!placement?.Constraints?.some(isWorkersOnlyConstraint);

const countEligibleNodes = (
	nodes: HighAvailabilityNode[],
	workersOnly: boolean,
) =>
	nodes.filter(
		(n) =>
			n.Status.State === "ready" &&
			n.Spec.Availability === "active" &&
			(!workersOnly || n.Spec.Role === "worker"),
	).length;

export type HighAvailabilityReplica = { node: string; state: string };

export const getHighAvailabilityHealth = (
	desired: number,
	replicas: HighAvailabilityReplica[],
	eligibleNodes: number,
) => {
	const running = replicas.filter((r) => r.state === "running");
	const usedNodes = new Set(running.map((r) => r.node)).size;
	const expectedNodes = Math.min(running.length, eligibleNodes);
	const canRebalance = usedNodes < expectedNodes;
	const result = (degraded: string | null) => ({
		running: running.length,
		degraded,
		canRebalance,
	});

	if (running.length < desired) {
		return result(`${running.length} of ${desired} replicas running.`);
	}
	if (canRebalance) {
		return result(
			`Replicas run on ${usedNodes} node(s) while ${eligibleNodes} are available, usually after a node went down and came back. Rebalance to spread them again.`,
		);
	}
	if (running.length > 1 && usedNodes < 2) {
		return result(
			`All replicas run on 1 node because only ${eligibleNodes} node(s) are available. If that node goes down, the application goes down too.`,
		);
	}
	return result(null);
};

export const getHighAvailabilityChecks = (
	application: HighAvailabilityApplication,
	nodes: HighAvailabilityNode[],
	workersOnly: boolean,
): HighAvailabilityCheck[] => {
	const imageReachable =
		application.sourceType === "docker" ||
		!!application.registry ||
		!!application.buildRegistry;
	const healthTest = application.healthCheckSwarm?.Test ?? [];
	const hasHealthCheck = healthTest.length > 0 && healthTest[0] !== "NONE";
	const hostPorts = application.ports.some((p) => p.publishMode === "host");
	const eligibleNodes = countEligibleNodes(nodes, workersOnly);
	const nodeKind = workersOnly ? "worker node" : "node";

	return [
		{
			id: "stateless",
			ok: application.mounts.length === 0,
			message:
				application.mounts.length === 0
					? "No volumes or file mounts: replicas can run on any node."
					: `Has ${application.mounts.length} mount(s). Mounts are local to a node, so other replicas would start with empty data. Remove them to enable high availability.`,
		},
		{
			id: "image",
			ok: imageReachable,
			message: imageReachable
				? "Every node can pull the image."
				: "The image is built on this server only. Select a registry in Cluster Settings so other nodes can pull it.",
		},
		{
			id: "nodes",
			ok: eligibleNodes >= 2,
			message:
				eligibleNodes >= 2
					? `${eligibleNodes} ${nodeKind}s available.`
					: `${eligibleNodes} ${nodeKind}(s) available, at least 2 are needed. Add ${workersOnly ? "workers" : "nodes"} to the swarm first.`,
		},
		{
			id: "healthcheck",
			ok: hasHealthCheck,
			message: hasHealthCheck
				? "Health check configured."
				: "No health check. Add one in Swarm Settings so Swarm only sends traffic to replicas that are ready and can roll back a broken deploy.",
		},
		{
			id: "hostPorts",
			ok: !hostPorts,
			message: hostPorts
				? "Has ports in host mode, which allow only one replica per node. Switch them to ingress mode."
				: "No host-mode ports.",
		},
	];
};

const listNodes = async (serverId: string | null) => {
	const docker = await getRemoteDocker(serverId);
	const nodes: DockerNode[] = await docker.listNodes();
	return nodes;
};

export const getHighAvailabilityStatus = async (
	applicationId: string,
	workersOnly?: boolean,
) => {
	const application = await findApplicationById(applicationId);
	const nodes = await listNodes(application.serverId);
	const currentWorkersOnly = hasWorkersOnly(application.placementSwarm);
	const checks = getHighAvailabilityChecks(
		application,
		nodes,
		workersOnly ?? currentWorkersOnly,
	);

	const enabled =
		application.replicas >= 2 && hasSpreadByNode(application.placementSwarm);

	return {
		enabled,
		workersOnly: currentWorkersOnly,
		replicas: application.replicas,
		nodes: nodes.length,
		canEnable: checks.every((c) => c.ok),
		checks,
	};
};

export const getHighAvailabilityReplicas = async (applicationId: string) => {
	const application = await findApplicationById(applicationId);
	const nodes = await listNodes(application.serverId);
	const tasks = await listReplicas(
		application.serverId,
		application.appName,
		nodes,
	);

	return {
		tasks,
		health: getHighAvailabilityHealth(
			application.replicas,
			tasks,
			countEligibleNodes(nodes, hasWorkersOnly(application.placementSwarm)),
		),
	};
};

const listReplicas = async (
	serverId: string | null,
	appName: string,
	nodes: DockerNode[],
): Promise<HighAvailabilityReplica[]> => {
	const docker = await getRemoteDocker(serverId);
	const tasks = await docker
		.listTasks({
			filters: JSON.stringify({
				service: [appName],
				"desired-state": ["running"],
			}),
		})
		.catch(() => []);
	const hostnames = new Map(nodes.map((n) => [n.ID, n.Description.Hostname]));

	return tasks.map((t) => ({
		node: hostnames.get(t.NodeID) ?? t.NodeID ?? "unassigned",
		state: t.Status?.State ?? "unknown",
	}));
};

export const rebalanceHighAvailability = async (applicationId: string) => {
	const application = await findApplicationById(applicationId);
	const docker = await getRemoteDocker(application.serverId);
	const service = docker.getService(application.appName);
	const inspect = await service.inspect();

	await service.update({
		version: Number(inspect.Version.Index),
		authconfig: await getAuthConfig(application),
		...inspect.Spec,
		TaskTemplate: {
			...inspect.Spec.TaskTemplate,
			ForceUpdate: Number(inspect.Spec.TaskTemplate.ForceUpdate ?? 0) + 1,
		},
	});
};

export const enableHighAvailability = async (
	applicationId: string,
	workersOnly: boolean,
) => {
	const status = await getHighAvailabilityStatus(applicationId, workersOnly);
	const failed = status.checks.find((c) => !c.ok);
	if (failed) throw new Error(failed.message);

	const application = await findApplicationById(applicationId);
	const placement = application.placementSwarm ?? {};
	const constraints = (placement.Constraints ?? []).filter(
		(c) => !isWorkersOnlyConstraint(c),
	);

	return updateApplication(applicationId, {
		replicas: Math.max(application.replicas, 2),
		placementSwarm: {
			...placement,
			Constraints: workersOnly ? [...constraints, WORKERS_ONLY] : constraints,
			Preferences: hasSpreadByNode(placement)
				? placement.Preferences
				: [
						...(placement.Preferences ?? []),
						{ Spread: { SpreadDescriptor: SPREAD_BY_NODE } },
					],
		},
		// start-first makes the spread preference count the old task's node as busy,
		// so new tasks stack on one node; stop-first with one task at a time keeps
		// the other replicas serving and preserves the spread.
		updateConfigSwarm: {
			...application.updateConfigSwarm,
			Parallelism: 1,
			Order: "stop-first",
			FailureAction: "rollback",
		},
		rollbackConfigSwarm: {
			...application.rollbackConfigSwarm,
			Parallelism: 1,
			Order: "stop-first",
		},
	});
};

export const disableHighAvailability = async (applicationId: string) => {
	const application = await findApplicationById(applicationId);
	const placement = application.placementSwarm ?? {};
	const preferences = (placement.Preferences ?? []).filter(
		(p) => p.Spread?.SpreadDescriptor !== SPREAD_BY_NODE,
	);
	const constraints = (placement.Constraints ?? []).filter(
		(c) => !isWorkersOnlyConstraint(c),
	);
	const { Preferences: _, Constraints: __, ...rest } = placement;
	const nextPlacement = {
		...rest,
		...(constraints.length && { Constraints: constraints }),
		...(preferences.length && { Preferences: preferences }),
	};

	return updateApplication(applicationId, {
		replicas: 1,
		placementSwarm: Object.keys(nextPlacement).length ? nextPlacement : null,
		updateConfigSwarm: application.updateConfigSwarm && {
			...application.updateConfigSwarm,
			Order: "start-first",
		},
		rollbackConfigSwarm: application.rollbackConfigSwarm && {
			...application.rollbackConfigSwarm,
			Order: "start-first",
		},
	});
};
