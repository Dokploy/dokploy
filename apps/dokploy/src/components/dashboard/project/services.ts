import type { ServiceType } from "@dokploy/server/db/schema";
import type { RouterOutputs } from "~/utils/api";

export const CANVAS_DOMAIN_PREVIEW_LIMIT = 5;

export interface CanvasDomain {
	domainId: string;
	host: string;
	https: boolean;
	path: string | null;
	enabled: boolean;
}

export interface CanvasService {
	id: string;
	type: ServiceType;
	name: string;
	environmentId: string;
	status?: string | null;
	serverName?: string | null;
	icon?: string | null;
	domains?: CanvasDomain[];
}

export const canvasDomainHref = (domain: {
	host: string;
	https: boolean;
	path?: string | null;
}) => {
	const path = domain.path && domain.path !== "/" ? domain.path : "";
	return `${domain.https ? "https" : "http"}://${domain.host}${path}`;
};

export const previewCanvasDomains = (domains: CanvasDomain[]) =>
	domains.slice(0, CANVAS_DOMAIN_PREVIEW_LIMIT);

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
			domains: s.domains,
		})),
		...environment.compose.map((s) => ({
			id: s.composeId,
			type: "compose" as const,
			name: s.name,
			environmentId: environment.environmentId,
			status: s.composeStatus,
			serverName: s.server?.name,
			icon: s.icon,
			domains: s.domains,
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
