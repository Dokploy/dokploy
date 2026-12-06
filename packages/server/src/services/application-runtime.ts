import { IS_CLOUD } from "@dokploy/server/constants";
import { db } from "@dokploy/server/db";
import {
	applications,
	environments,
	projects,
} from "@dokploy/server/db/schema";
import { and, eq, inArray } from "drizzle-orm";
import { getRemoteDocker } from "../utils/servers/remote-docker";

const REQUEST_TIMEOUT_MS = 8_000;
const SERVER_BATCH_SIZE = 5;

export type ApplicationRuntimeState =
	| "running"
	| "degraded"
	| "down"
	| "stopped"
	| "not-deployed"
	| "job"
	| "unknown";

export interface ApplicationRuntimeStatus {
	state: ApplicationRuntimeState;
	runningReplicas: number | null;
	desiredReplicas: number | null;
	error: string | null;
}

type Task = {
	ServiceID: string;
	Spec?: { ForceUpdate?: number };
	Status?: { State?: string; Err?: string; Timestamp?: string };
};

const unknown: ApplicationRuntimeStatus = {
	state: "unknown",
	runningReplicas: null,
	desiredReplicas: null,
	error: null,
};

const applicationColumns = {
	applicationId: applications.applicationId,
	appName: applications.appName,
	serverId: applications.serverId,
	modeSwarm: applications.modeSwarm,
	replicas: applications.replicas,
	applicationStatus: applications.applicationStatus,
};

type Application = Pick<
	typeof applications.$inferSelect,
	keyof typeof applicationColumns
>;

function getReplicaState(
	runningReplicas: number,
	desiredReplicas: number,
): ApplicationRuntimeState {
	if (desiredReplicas === 0) return "stopped";
	if (runningReplicas >= desiredReplicas) return "running";
	return runningReplicas === 0 ? "down" : "degraded";
}

async function getServerStatuses(apps: Application[], serverId: string | null) {
	try {
		const docker = await getRemoteDocker(serverId);
		return await observeSwarmApplications(apps, docker);
	} catch {
		return new Map(apps.map(({ applicationId }) => [applicationId, unknown]));
	}
}

export async function getApplicationRuntimeStatus(applicationId: string) {
	if (IS_CLOUD) return unknown;
	const [app] = await db
		.select(applicationColumns)
		.from(applications)
		.where(eq(applications.applicationId, applicationId));
	if (!app) return unknown;
	return (
		(await getServerStatuses([app], app.serverId)).get(applicationId) ?? unknown
	);
}

export async function getApplicationRuntimeStatuses(
	organizationId: string,
	accessedServices: string[] | null,
	environmentId?: string,
): Promise<Record<string, ApplicationRuntimeStatus>> {
	if (IS_CLOUD || accessedServices?.length === 0) return {};
	const apps = await db
		.select(applicationColumns)
		.from(applications)
		.innerJoin(
			environments,
			eq(applications.environmentId, environments.environmentId),
		)
		.innerJoin(projects, eq(environments.projectId, projects.projectId))
		.where(
			and(
				eq(projects.organizationId, organizationId),
				environmentId
					? eq(applications.environmentId, environmentId)
					: undefined,
				accessedServices
					? inArray(applications.applicationId, accessedServices)
					: undefined,
			),
		);

	const byServer = new Map<string | null, Application[]>();
	for (const app of apps) {
		const group = byServer.get(app.serverId);
		if (group) group.push(app);
		else byServer.set(app.serverId, [app]);
	}
	const statuses: Record<string, ApplicationRuntimeStatus> = {};
	const servers = [...byServer];
	for (let i = 0; i < servers.length; i += SERVER_BATCH_SIZE) {
		const results = await Promise.all(
			servers
				.slice(i, i + SERVER_BATCH_SIZE)
				.map(([serverId, apps]) => getServerStatuses(apps, serverId)),
		);
		for (const serverStatuses of results) {
			for (const [applicationId, status] of serverStatuses) {
				statuses[applicationId] = status;
			}
		}
	}
	return statuses;
}

export async function observeSwarmApplications(
	apps: Application[],
	docker: Pick<
		Awaited<ReturnType<typeof getRemoteDocker>>,
		"listServices" | "listTasks"
	>,
) {
	const services = await docker.listServices({
		status: true,
		filters: JSON.stringify({ name: apps.map((app) => app.appName) }),
		abortSignal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
	});
	const servicesByName = new Map(
		services.map((service) => [service.Spec?.Name, service]),
	);
	const observations = new Map<string, ApplicationRuntimeStatus>();
	const failedServices = new Map<
		string,
		{ applicationId: string; forceUpdate: number }
	>();

	for (const app of apps) {
		const service = servicesByName.get(app.appName);
		const mode = service?.Spec?.Mode ?? app.modeSwarm;
		if (mode?.ReplicatedJob || mode?.GlobalJob) {
			observations.set(app.applicationId, { ...unknown, state: "job" });
			continue;
		}

		if (!service) {
			const down = app.applicationStatus === "done" && app.replicas > 0;
			observations.set(app.applicationId, {
				state: down ? "down" : "not-deployed",
				runningReplicas: down ? 0 : null,
				desiredReplicas: down ? app.replicas : null,
				error: down ? "Swarm service is missing" : null,
			});
			continue;
		}

		const counts = service.ServiceStatus;
		if (
			!Number.isInteger(counts?.RunningTasks) ||
			!Number.isInteger(counts?.DesiredTasks) ||
			!counts
		) {
			observations.set(app.applicationId, unknown);
			continue;
		}
		const runningReplicas = counts.RunningTasks;
		const desiredReplicas = counts.DesiredTasks;
		const state = getReplicaState(runningReplicas, desiredReplicas);
		observations.set(app.applicationId, {
			state,
			runningReplicas,
			desiredReplicas,
			error: null,
		});

		if (state === "down" || state === "degraded") {
			failedServices.set(service.ID, {
				applicationId: app.applicationId,
				forceUpdate: service.Spec?.TaskTemplate?.ForceUpdate ?? 0,
			});
		}
	}

	if (failedServices.size === 0) return observations;

	const tasks: Task[] = await docker
		.listTasks({
			filters: JSON.stringify({ service: [...failedServices.keys()] }),
			abortSignal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
		})
		.catch(() => []);
	const latestErrors = new Map<string, { timestamp: string; error: string }>();
	for (const task of tasks) {
		const service = failedServices.get(task.ServiceID);
		const status = task.Status;
		if (
			!service ||
			(task.Spec?.ForceUpdate ?? 0) !== service.forceUpdate ||
			!status?.Err ||
			(status.State !== "failed" &&
				status.State !== "rejected" &&
				status.State !== "pending")
		)
			continue;

		const previous = latestErrors.get(service.applicationId);
		if (!previous || (status.Timestamp ?? "") > previous.timestamp) {
			latestErrors.set(service.applicationId, {
				timestamp: status.Timestamp ?? "",
				error: status.Err.replace(/\s+/g, " ").trim().slice(0, 500),
			});
		}
	}
	for (const [applicationId, { error }] of latestErrors) {
		const observation = observations.get(applicationId);
		if (observation) observation.error = error;
	}
	return observations;
}
