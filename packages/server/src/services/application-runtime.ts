import { IS_CLOUD } from "@dokploy/server/constants";
import { db } from "@dokploy/server/db";
import {
	applications,
	environments,
	projects,
	server,
	swarmRuntimeSnapshots,
} from "@dokploy/server/db/schema";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { getRemoteDocker } from "../utils/servers/remote-docker";

const REQUEST_TIMEOUT_MS = 8_000;
const SERVER_BATCH_SIZE = 5;
const SNAPSHOT_TTL_MS = 30_000;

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

export interface CheckedApplicationRuntimeStatus
	extends ApplicationRuntimeStatus {
	checkedAt: Date | null;
	lastSuccessfulAt: Date | null;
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

const unchecked: CheckedApplicationRuntimeStatus = {
	...unknown,
	checkedAt: null,
	lastSuccessfulAt: null,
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

type Snapshot = typeof swarmRuntimeSnapshots.$inferSelect;

export function getFreshSnapshot(
	snapshot: Snapshot | undefined,
	apps: Pick<Application, "applicationId">[],
) {
	if (
		!snapshot ||
		Date.now() - snapshot.checkedAt.getTime() >= SNAPSHOT_TTL_MS
	) {
		return undefined;
	}
	const { statuses } = snapshot;
	if (
		statuses &&
		apps.some(({ applicationId }) => !Object.hasOwn(statuses, applicationId))
	) {
		return undefined;
	}
	return snapshot;
}

async function getServerSnapshot(apps: Application[], serverId: string | null) {
	const key = serverId === null ? "local" : `server:${serverId}`;
	const read = async (database: Pick<typeof db, "select">) => {
		const [snapshot] = await database
			.select()
			.from(swarmRuntimeSnapshots)
			.where(eq(swarmRuntimeSnapshots.key, key));
		return snapshot;
	};
	const snapshot = getFreshSnapshot(await read(db), apps);
	if (snapshot) return snapshot;

	// The SSH client reads credentials from PostgreSQL, so resolve it before taking a transaction connection.
	const docker = await getRemoteDocker(serverId).catch(() => null);
	return db.transaction(
		async (tx) => {
			await tx.execute(
				sql`select pg_advisory_xact_lock(hashtextextended(${`dokploy:swarm-runtime:${key}`}, 0))`,
			);
			const previous = await read(tx);
			const cached = getFreshSnapshot(previous, apps);
			if (cached) return cached;

			if (serverId !== null) {
				const [currentServer] = await tx
					.select({ serverId: server.serverId })
					.from(server)
					.where(eq(server.serverId, serverId))
					.for("key share");
				if (!currentServer) return undefined;
			}

			let statuses: Snapshot["statuses"] = null;
			if (docker) {
				const serverApps = await tx
					.select(applicationColumns)
					.from(applications)
					.where(
						serverId === null
							? isNull(applications.serverId)
							: eq(applications.serverId, serverId),
					);
				const observations = serverApps.length
					? await observeSwarmApplications(serverApps, docker).catch(() => null)
					: new Map<string, ApplicationRuntimeStatus>();
				if (observations) statuses = Object.fromEntries(observations);
			}

			const checkedAt = new Date();
			const values = {
				statuses,
				checkedAt,
				lastSuccessfulAt: statuses
					? checkedAt
					: (previous?.lastSuccessfulAt ?? null),
			};
			await tx
				.insert(swarmRuntimeSnapshots)
				.values({ key, serverId, ...values })
				.onConflictDoUpdate({ target: swarmRuntimeSnapshots.key, set: values });
			return { key, serverId, ...values };
		},
		{ isolationLevel: "read committed" },
	);
}

async function getServerStatuses(apps: Application[], serverId: string | null) {
	const snapshot = await getServerSnapshot(apps, serverId);
	// The snapshot covers the manager. Return only applications already authorized by the caller.
	return new Map(
		apps.map(({ applicationId }) => [
			applicationId,
			{
				...(snapshot?.statuses?.[applicationId] ?? unknown),
				checkedAt: snapshot?.checkedAt ?? null,
				lastSuccessfulAt: snapshot?.lastSuccessfulAt ?? null,
			},
		]),
	);
}

export async function getApplicationRuntimeStatus(applicationId: string) {
	if (IS_CLOUD) return unchecked;
	const [app] = await db
		.select(applicationColumns)
		.from(applications)
		.where(eq(applications.applicationId, applicationId));
	if (!app) return unchecked;
	return (
		(await getServerStatuses([app], app.serverId)).get(applicationId) ??
		unchecked
	);
}

export async function getApplicationRuntimeStatuses(
	organizationId: string,
	accessedServices: string[] | null,
	environmentId?: string,
): Promise<Record<string, CheckedApplicationRuntimeStatus>> {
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
	const statuses: Record<string, CheckedApplicationRuntimeStatus> = {};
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
