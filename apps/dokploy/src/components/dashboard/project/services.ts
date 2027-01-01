import type { ServiceType } from "@dokploy/server/db/schema";
import type { RouterOutputs } from "~/utils/api";

export interface CanvasService {
	id: string;
	type: ServiceType;
	name: string;
	createdAt: string;
	environmentId: string;
	status?: string | null;
	serverId?: string | null;
	serverName?: string | null;
	icon?: string | null;
	domain?: string;
	/** Where the code comes from, once a repository or image is set. */
	source?: string;
	volumes: ServiceVolume[];
	/** Only set while a build runs. */
	buildStartedAt?: string | null;
	/** Changes with every deployment, also one that already finished. */
	latestDeploymentAt?: string | null;
}

interface ServiceVolume {
	type: "volume" | "bind" | "file";
	name: string;
	mountPath: string;
}

/** Deploys and redeploys of applications and compose only join a queue; everything else is finished once the request returns. */
export const describeResult = (action: string, type: ServiceType) => {
	const finished: Record<string, string> = {
		start: "started",
		stop: "stopped",
		restart: "restarted",
	};
	if (action === "deploy" && type !== "application" && type !== "compose") {
		return "deployed";
	}
	return finished[action] ?? `${action} requested`;
};

/** A quick deploy can finish between two polls, so its status alone would look like nothing happened yet. */
export const isStillQueued = (
	atClick: Pick<CanvasService, "status" | "latestDeploymentAt">,
	now?: Pick<CanvasService, "status" | "latestDeploymentAt">,
) =>
	now?.status === atClick.status &&
	now?.latestDeploymentAt === atClick.latestDeploymentAt;

export const isInQueue = (
	jobs: RouterOutputs["deployment"]["queueList"],
	serviceId: string,
) =>
	jobs.some(
		({ data }) =>
			data?.applicationId === serviceId || data?.composeId === serviceId,
	);

interface Mount {
	type: ServiceVolume["type"];
	volumeName: string | null;
	hostPath: string | null;
	filePath: string | null;
	mountPath: string;
}

const MOUNT_ORDER = ["volume", "bind", "file"];

const getVolumes = (mounts: Mount[]): ServiceVolume[] =>
	mounts
		.map(({ type, volumeName, hostPath, filePath, mountPath }) => ({
			type,
			name: volumeName || hostPath || filePath || mountPath,
			mountPath,
		}))
		.sort((a, b) => MOUNT_ORDER.indexOf(a.type) - MOUNT_ORDER.indexOf(b.type));

// New services default to GitHub, so the source only counts once something is picked.
export const getSource = (
	type: ServiceType,
	service: {
		sourceType: string;
		repository: string | null;
		gitlabRepository: string | null;
		bitbucketRepository: string | null;
		giteaRepository: string | null;
		azureDevopsRepository: string | null;
		dockerImage?: string | null;
	},
) => {
	const picked: Record<string, string | null | undefined> = {
		github: service.repository,
		gitlab: service.gitlabRepository,
		bitbucket: service.bitbucketRepository,
		gitea: service.giteaRepository,
		"azure-devops": service.azureDevopsRepository,
		docker: service.dockerImage,
	};
	const { sourceType } = service;
	if (type === "application" && (sourceType === "git" || sourceType === "drop"))
		return sourceType;
	return picked[sourceType] ? sourceType : undefined;
};

// A service is marked as running just before its new deployment exists, so the latest one can still be the previous build.
const getBuildStart = (deployment?: {
	status: string | null;
	startedAt: string | null;
}) => (deployment?.status === "running" ? deployment.startedAt : undefined);

// The database returns a row in a different place after each update, which would move its card on the canvas.
const byAge = <K extends string, T extends Record<K | "createdAt", string>>(
	services: T[],
	idKey: K,
) =>
	[...services].sort(
		(a, b) =>
			a.createdAt.localeCompare(b.createdAt) ||
			a[idKey].localeCompare(b[idKey]),
	);

export const getEnvironmentServices = (
	environment: RouterOutputs["environment"]["one"] | undefined,
): CanvasService[] => {
	if (!environment) return [];
	const databases = [
		...byAge(environment.postgres, "postgresId").map((s) => ({
			...s,
			id: s.postgresId,
			type: "postgres" as const,
		})),
		...byAge(environment.mysql, "mysqlId").map((s) => ({
			...s,
			id: s.mysqlId,
			type: "mysql" as const,
		})),
		...byAge(environment.mariadb, "mariadbId").map((s) => ({
			...s,
			id: s.mariadbId,
			type: "mariadb" as const,
		})),
		...byAge(environment.mongo, "mongoId").map((s) => ({
			...s,
			id: s.mongoId,
			type: "mongo" as const,
		})),
		...byAge(environment.redis, "redisId").map((s) => ({
			...s,
			id: s.redisId,
			type: "redis" as const,
		})),
		...byAge(environment.libsql, "libsqlId").map((s) => ({
			...s,
			id: s.libsqlId,
			type: "libsql" as const,
		})),
	];
	return [
		...byAge(environment.applications, "applicationId").map((s) => ({
			id: s.applicationId,
			type: "application" as const,
			name: s.name,
			createdAt: s.createdAt,
			environmentId: environment.environmentId,
			status: s.applicationStatus,
			serverId: s.serverId,
			serverName: s.server?.name,
			icon: s.icon,
			domain: s.domains[0]?.host,
			source: getSource("application", s),
			volumes: getVolumes(s.mounts),
			buildStartedAt: getBuildStart(s.deployments[0]),
			latestDeploymentAt: s.deployments[0]?.startedAt,
		})),
		...byAge(environment.compose, "composeId").map((s) => ({
			id: s.composeId,
			type: "compose" as const,
			name: s.name,
			createdAt: s.createdAt,
			environmentId: environment.environmentId,
			status: s.composeStatus,
			serverId: s.serverId,
			serverName: s.server?.name,
			icon: s.icon,
			domain: s.domains[0]?.host,
			source: getSource("compose", s),
			volumes: getVolumes(s.mounts),
			buildStartedAt: getBuildStart(s.deployments[0]),
			latestDeploymentAt: s.deployments[0]?.startedAt,
		})),
		...databases.map((s) => ({
			id: s.id,
			type: s.type,
			name: s.name,
			createdAt: s.createdAt,
			environmentId: environment.environmentId,
			status: s.applicationStatus,
			serverId: s.serverId,
			serverName: s.server?.name,
			volumes: getVolumes(s.mounts),
		})),
	];
};
