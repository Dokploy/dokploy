import type { EnvironmentServiceType } from "@dokploy/server/db/schema";
import type { RouterOutputs } from "~/utils/api";

export interface CanvasService {
	id: string;
	type: EnvironmentServiceType;
	name: string;
	environmentId: string;
	status?: string | null;
	serverName?: string | null;
	icon?: string | null;
	domain?: string;
}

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
		})),
		...environment.kubernetes.map((s) => ({
			id: s.kubernetesId,
			type: "kubernetes" as const,
			name: s.name,
			environmentId: environment.environmentId,
			status: s.applicationStatus,
			serverName: s.cluster.name,
			icon: s.icon,
			domain: s.domains[0]?.host,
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
		})),
		...databases.map((s) => ({
			id: s.id,
			type: s.type,
			name: s.name,
			environmentId: environment.environmentId,
			status: s.applicationStatus,
			serverName: s.server?.name,
		})),
	];
};
