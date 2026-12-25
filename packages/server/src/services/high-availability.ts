import { eq } from "drizzle-orm";
import { db } from "../db";
import { environments } from "../db/schema";
import type { PlacementSwarm } from "../db/schema/shared";
import { getAuthConfig } from "../utils/builders";
import { getRemoteDocker } from "../utils/servers/remote-docker";
import { findApplicationById, updateApplication } from "./application";
import type { DockerNode } from "./cluster";
import { resolveServiceNetworks } from "./network";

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
	| "modeSwarm"
	| "endpointSpecSwarm"
	| "placementSwarm"
>;

export type HighAvailabilityNode = Pick<
	DockerNode,
	"ID" | "Spec" | "Description" | "Status"
>;

export type HighAvailabilityCheck = {
	id: "stateless" | "image" | "mode" | "nodes" | "healthcheck" | "hostPorts";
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

const nodeAttribute = (node: HighAvailabilityNode, key: string) => {
	if (key === "node.id") return node.ID;
	if (key === "node.hostname") return node.Description.Hostname;
	if (key === "node.role") return node.Spec.Role;
	if (key === "node.platform.os") return node.Description.Platform.OS;
	if (key === "node.platform.arch")
		return node.Description.Platform.Architecture;
	if (key.startsWith("node.labels."))
		return node.Spec.Labels?.[key.slice("node.labels.".length)] ?? "";
	return undefined;
};

// Constraints on attributes we can't read from the node list (engine labels)
// are treated as satisfied, so they never block enabling.
const matchesConstraint = (node: HighAvailabilityNode, constraint: string) => {
	const match = constraint.replace(/\s/g, "").match(/^(.+?)(==|!=)(.+)$/);
	if (!match) return true;
	const [, key = "", operator, value] = match;
	const actual = nodeAttribute(node, key);
	if (actual === undefined) return true;
	return (actual === value) === (operator === "==");
};

const countEligibleNodes = (
	nodes: HighAvailabilityNode[],
	constraints: string[],
) =>
	nodes.filter(
		(n) =>
			n.Status.State === "ready" &&
			n.Spec.Availability === "active" &&
			constraints.every((c) => matchesConstraint(n, c)),
	).length;

const otherConstraints = (placement: PlacementSwarm | null) =>
	(placement?.Constraints ?? []).filter((c) => !isWorkersOnlyConstraint(c));

const desiredReplicas = (
	application: Pick<Application, "modeSwarm" | "replicas">,
) =>
	application.modeSwarm
		? (application.modeSwarm.Replicated?.Replicas ?? 1)
		: application.replicas;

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
	const hostPorts = application.endpointSpecSwarm
		? (application.endpointSpecSwarm.Ports ?? []).some(
				(p) => (p.PublishMode || "host") === "host",
			)
		: application.ports.some((p) => p.publishMode === "host");
	const replicatedMode =
		!application.modeSwarm || !!application.modeSwarm.Replicated;
	const constraints = otherConstraints(application.placementSwarm);
	const eligibleNodes = countEligibleNodes(nodes, [
		...constraints,
		...(workersOnly ? [WORKERS_ONLY] : []),
	]);
	const nodeKind = workersOnly ? "worker node" : "node";
	const matching = constraints.length
		? " that match the placement constraints"
		: "";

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
			id: "mode",
			ok: replicatedMode,
			message: replicatedMode
				? "Replicated mode."
				: "Swarm Settings set a global or job mode. Switch the mode to replicated.",
		},
		{
			id: "nodes",
			ok: eligibleNodes >= 2,
			message:
				eligibleNodes >= 2
					? `${eligibleNodes} ${nodeKind}s available${matching}.`
					: `${eligibleNodes} ${nodeKind}(s) available${matching}, at least 2 are needed. Add ${workersOnly ? "workers" : "nodes"} to the swarm or relax the placement constraints.`,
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

	const replicas = desiredReplicas(application);
	const enabled = replicas >= 2 && hasSpreadByNode(application.placementSwarm);

	return {
		enabled,
		workersOnly: currentWorkersOnly,
		replicas,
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
	).catch(() => []);

	return {
		tasks,
		health: getHighAvailabilityHealth(
			desiredReplicas(application),
			tasks,
			countEligibleNodes(nodes, application.placementSwarm?.Constraints ?? []),
		),
	};
};

const listReplicas = async (
	serverId: string | null,
	appName: string,
	nodes: DockerNode[],
): Promise<HighAvailabilityReplica[]> => {
	const docker = await getRemoteDocker(serverId);
	const tasks = await docker.listTasks({
		filters: JSON.stringify({
			service: [appName],
			"desired-state": ["running"],
		}),
	});
	const hostnames = new Map(nodes.map((n) => [n.ID, n.Description.Hostname]));

	return tasks.map((t) => ({
		node: hostnames.get(t.NodeID) ?? t.NodeID ?? "unassigned",
		state: t.Status?.State ?? "unknown",
	}));
};

export interface ReplicaSummary {
	serviceId: string;
	desired: number;
	/** Null when Docker could not be reached. */
	tasks: HighAvailabilityReplica[] | null;
	network?: string;
}

export const findEnvironmentReplicas = async (
	environmentId: string,
	canAccess: (serviceId: string) => boolean,
): Promise<ReplicaSummary[]> => {
	const environment = await db.query.environments.findFirst({
		where: eq(environments.environmentId, environmentId),
		columns: { environmentId: true },
		with: {
			applications: {
				columns: {
					applicationId: true,
					appName: true,
					serverId: true,
					replicas: true,
					modeSwarm: true,
					networkSwarm: true,
					networkIds: true,
					detachDokployNetwork: true,
				},
			},
		},
	});
	const replicated = (environment?.applications ?? []).filter(
		(application) =>
			canAccess(application.applicationId) && desiredReplicas(application) > 1,
	);

	const nodesByServer = new Map<string | null, Promise<DockerNode[]>>();
	const nodesOf = (serverId: string | null) => {
		const nodes = nodesByServer.get(serverId) ?? listNodes(serverId);
		nodesByServer.set(serverId, nodes);
		return nodes;
	};

	return Promise.all(
		replicated.map(async (application) => {
			const { applicationId, appName, serverId } = application;
			const [tasks, networks] = await Promise.all([
				nodesOf(serverId)
					.then((nodes) => listReplicas(serverId, appName, nodes))
					.catch(() => null),
				resolveServiceNetworks(application),
			]);
			return {
				serviceId: applicationId,
				desired: desiredReplicas(application),
				tasks,
				network: networks[0]?.Target,
			};
		}),
	);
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
	const constraints = otherConstraints(placement);

	// Clearing modeSwarm makes Docker use the replicas column again.
	return updateApplication(applicationId, {
		replicas: Math.max(desiredReplicas(application), 2),
		modeSwarm: null,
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
	const constraints = otherConstraints(placement);
	const { Preferences: _, Constraints: __, ...rest } = placement;
	const nextPlacement = {
		...rest,
		...(constraints.length && { Constraints: constraints }),
		...(preferences.length && { Preferences: preferences }),
	};

	return updateApplication(applicationId, {
		replicas: 1,
		modeSwarm: null,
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
