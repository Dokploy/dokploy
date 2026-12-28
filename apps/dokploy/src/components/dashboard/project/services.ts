import type { ServiceType } from "@dokploy/server/db/schema";
import type { RouterOutputs } from "~/utils/api";

export interface CanvasService {
	id: string;
	type: ServiceType;
	name: string;
	environmentId: string;
	status?: string | null;
	serverName?: string | null;
	icon?: string | null;
	domain?: string;
	/** Where the code comes from, once a repository or image is set. */
	source?: string;
	volumes: ServiceVolume[];
	buildStartedAt?: string | null;
}

export interface ServiceVolume {
	type: "volume" | "bind" | "file";
	name: string;
	mountPath: string;
}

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
const getSource = (service: {
	sourceType: string;
	repository: string | null;
	gitlabRepository: string | null;
	bitbucketRepository: string | null;
	giteaRepository: string | null;
	dockerImage?: string | null;
}) => {
	const picked: Record<string, string | null | undefined> = {
		github: service.repository,
		gitlab: service.gitlabRepository,
		bitbucket: service.bitbucketRepository,
		gitea: service.giteaRepository,
		docker: service.dockerImage,
	};
	return picked[service.sourceType] ? service.sourceType : undefined;
};

export const getEnvironmentServices = (
	environment: RouterOutputs["environment"]["one"] | undefined,
): CanvasService[] => {
	if (!environment) return [];
	const databases = [
		...environment.postgres.map((s) => ({
			...s,
			id: s.postgresId,
			type: "postgres" as const,
		})),
		...environment.mysql.map((s) => ({
			...s,
			id: s.mysqlId,
			type: "mysql" as const,
		})),
		...environment.mariadb.map((s) => ({
			...s,
			id: s.mariadbId,
			type: "mariadb" as const,
		})),
		...environment.mongo.map((s) => ({
			...s,
			id: s.mongoId,
			type: "mongo" as const,
		})),
		...environment.redis.map((s) => ({
			...s,
			id: s.redisId,
			type: "redis" as const,
		})),
		...environment.libsql.map((s) => ({
			...s,
			id: s.libsqlId,
			type: "libsql" as const,
		})),
	];
	return [
		...environment.applications.map((s) => ({
			id: s.applicationId,
			type: "application" as const,
			name: s.name,
			environmentId: environment.environmentId,
			status: s.applicationStatus,
			serverName: s.server?.name,
			icon: s.icon,
			domain: s.domains[0]?.host,
			source: getSource(s),
			volumes: getVolumes(s.mounts),
			buildStartedAt: s.deployments[0]?.startedAt,
		})),
		...environment.compose.map((s) => ({
			id: s.composeId,
			type: "compose" as const,
			name: s.name,
			environmentId: environment.environmentId,
			status: s.composeStatus,
			serverName: s.server?.name,
			icon: s.icon,
			domain: s.domains[0]?.host,
			source: getSource(s),
			volumes: getVolumes(s.mounts),
			buildStartedAt: s.deployments[0]?.startedAt,
		})),
		...databases.map((s) => ({
			id: s.id,
			type: s.type,
			name: s.name,
			environmentId: environment.environmentId,
			status: s.applicationStatus,
			serverName: s.server?.name,
			volumes: getVolumes(s.mounts),
		})),
	];
};
