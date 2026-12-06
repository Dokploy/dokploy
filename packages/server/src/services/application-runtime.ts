import { db } from "@dokploy/server/db";
import {
	applicationRuntime,
	applications,
	environments,
	projects,
} from "@dokploy/server/db/schema";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { sendApplicationAvailabilityNotifications } from "../utils/notifications/application-availability";
import { getRemoteDocker } from "../utils/servers/remote-docker";
import {
	type ApplicationRuntimeStatus,
	getOutageTransition,
	getReplicaState,
	RUNTIME_POLL_INTERVAL_MS,
	RUNTIME_STALE_MS,
} from "./application-runtime-state";

const REQUEST_TIMEOUT_MS = 8_000;
const SERVER_BATCH_SIZE = 5;

type Application = Pick<
	typeof applications.$inferSelect,
	| "applicationId"
	| "appName"
	| "name"
	| "serverId"
	| "replicas"
	| "modeSwarm"
	| "applicationStatus"
>;

type Observation = Omit<ApplicationRuntimeStatus, "observedAt">;
type Task = {
	ServiceID: string;
	Spec?: { ForceUpdate?: number };
	Status?: { State?: string; Err?: string; Timestamp?: string };
};

const unknown: Observation = {
	state: "unknown",
	runningReplicas: null,
	desiredReplicas: null,
	error: null,
};

const runtimeColumns = {
	state: applicationRuntime.state,
	runningReplicas: applicationRuntime.runningReplicas,
	desiredReplicas: applicationRuntime.desiredReplicas,
	error: applicationRuntime.error,
	observedAt: applicationRuntime.observedAt,
	checkedAt: applicationRuntime.checkedAt,
};

function publicStatus({
	checkedAt,
	...status
}: ApplicationRuntimeStatus & { checkedAt: Date }): ApplicationRuntimeStatus {
	if (Date.now() - checkedAt.getTime() > RUNTIME_STALE_MS) {
		return { ...unknown, observedAt: status.observedAt };
	}
	return status;
}

export async function getApplicationRuntimeStatus(applicationId: string) {
	const [row] = await db
		.select(runtimeColumns)
		.from(applicationRuntime)
		.where(eq(applicationRuntime.applicationId, applicationId));
	return row ? publicStatus(row) : { ...unknown, observedAt: null };
}

export async function getApplicationRuntimeStatuses(
	organizationId: string,
	accessedServices: string[] | null,
) {
	if (accessedServices?.length === 0) return {};
	const rows = await db
		.select({ applicationId: applications.applicationId, ...runtimeColumns })
		.from(applicationRuntime)
		.innerJoin(
			applications,
			eq(applicationRuntime.applicationId, applications.applicationId),
		)
		.innerJoin(
			environments,
			eq(applications.environmentId, environments.environmentId),
		)
		.innerJoin(projects, eq(environments.projectId, projects.projectId))
		.where(
			and(
				eq(projects.organizationId, organizationId),
				accessedServices
					? inArray(applications.applicationId, accessedServices)
					: undefined,
			),
		);
	return Object.fromEntries(
		rows.map(({ applicationId, ...status }) => [
			applicationId,
			publicStatus(status),
		]),
	);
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
		abortSignal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
	});
	const servicesByName = new Map(
		services.map((service) => [service.Spec?.Name, service]),
	);
	const observations = new Map<string, Observation>();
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

async function pollServer(apps: Application[], serverId: string | null) {
	const startedAt = new Date();
	const observations = await getRemoteDocker(serverId)
		.then((docker) => observeSwarmApplications(apps, docker))
		.catch(
			() => new Map(apps.map(({ applicationId }) => [applicationId, unknown])),
		);
	const checkedAt = new Date();
	const notifications = await db.transaction(async (tx) => {
		// Serialize transitions even when two Dokploy instances briefly overlap during an update.
		await tx.execute(
			sql`select pg_advisory_xact_lock(hashtext('dokploy-application-runtime'))`,
		);
		const currentApps = await tx
			.select({
				applicationId: applications.applicationId,
				appName: applications.appName,
				name: applications.name,
				organizationId: projects.organizationId,
				projectName: projects.name,
			})
			.from(applications)
			.innerJoin(
				environments,
				eq(applications.environmentId, environments.environmentId),
			)
			.innerJoin(projects, eq(environments.projectId, projects.projectId))
			.where(
				and(
					inArray(
						applications.applicationId,
						apps.map((app) => app.applicationId),
					),
					serverId
						? eq(applications.serverId, serverId)
						: isNull(applications.serverId),
				),
			)
			.for("share");
		const currentById = new Map(
			currentApps.map((app) => [app.applicationId, app]),
		);
		const previousRows = await tx
			.select()
			.from(applicationRuntime)
			.where(
				inArray(applicationRuntime.applicationId, [...currentById.keys()]),
			);
		const previousById = new Map(
			previousRows.map((row) => [row.applicationId, row]),
		);
		const events: Parameters<
			typeof sendApplicationAvailabilityNotifications
		>[0][] = [];

		for (const app of apps) {
			const { applicationId } = app;
			const currentApp = currentById.get(applicationId);
			if (!currentApp || currentApp.appName !== app.appName) continue;
			const previous = previousById.get(applicationId);
			if (previous && previous.checkedAt >= startedAt) continue;

			const observation = observations.get(applicationId);
			if (!observation) {
				if (previous) {
					await tx
						.delete(applicationRuntime)
						.where(eq(applicationRuntime.applicationId, applicationId));
				}
				continue;
			}
			const { event, ...outage } = getOutageTransition(
				observation.state,
				previous ?? { downSince: null, downNotified: false },
				checkedAt,
				previous?.checkedAt ?? null,
			);
			const values = {
				...observation,
				...outage,
				checkedAt,
				observedAt:
					observation.state === "unknown"
						? (previous?.observedAt ?? null)
						: checkedAt,
			};
			await tx
				.insert(applicationRuntime)
				.values({ applicationId, ...values })
				.onConflictDoUpdate({
					target: applicationRuntime.applicationId,
					set: values,
				});

			if (
				event &&
				observation.runningReplicas !== null &&
				observation.desiredReplicas !== null
			) {
				events.push({
					organizationId: currentApp.organizationId,
					projectName: currentApp.projectName,
					applicationName: currentApp.name,
					appName: app.appName,
					runningReplicas: observation.runningReplicas,
					desiredReplicas: observation.desiredReplicas,
					error: observation.error,
					checkedAt,
					event,
				});
			}
		}
		return events;
	});
	for (const event of notifications) {
		await sendApplicationAvailabilityNotifications(event).catch(() => {
			console.error(
				"Could not send Dokploy application availability notification",
			);
		});
	}
}

export async function pollApplicationRuntime() {
	const apps = await db
		.select({
			applicationId: applications.applicationId,
			appName: applications.appName,
			name: applications.name,
			serverId: applications.serverId,
			modeSwarm: applications.modeSwarm,
			replicas: applications.replicas,
			applicationStatus: applications.applicationStatus,
		})
		.from(applications);

	const byServer = new Map<string | null, Application[]>();
	for (const app of apps) {
		const group = byServer.get(app.serverId);
		if (group) group.push(app);
		else byServer.set(app.serverId, [app]);
	}
	const servers = [...byServer];
	for (let i = 0; i < servers.length; i += SERVER_BATCH_SIZE) {
		const results = await Promise.allSettled(
			servers
				.slice(i, i + SERVER_BATCH_SIZE)
				.map(([serverId, apps]) => pollServer(apps, serverId)),
		);
		for (const result of results) {
			if (result.status === "rejected") {
				console.error(
					"Could not update Dokploy application availability",
					result.reason,
				);
			}
		}
	}
}

export function startApplicationRuntimeMonitor() {
	const run = async () => {
		try {
			await pollApplicationRuntime();
		} catch (error) {
			console.error("Could not poll Dokploy application availability", error);
		} finally {
			setTimeout(() => void run(), RUNTIME_POLL_INTERVAL_MS).unref();
		}
	};
	void run();
}
