import type { ServiceType } from "@dokploy/server/db/schema";
import type { ReactNode } from "react";
import { SERVICE_TYPE_OPTIONS } from "~/components/shared/service-type-icon";
import type { RouterOutputs } from "~/utils/api";

export type DatabaseType = Exclude<ServiceType, "application" | "compose">;

export interface CanvasService {
	id: string;
	name: string;
	type: ServiceType;
	status: "idle" | "running" | "done" | "error" | null;
	description: string | null;
	serverName: string | null;
	icon: string | null;
	createdAt: string;
}

export interface ServiceSection {
	id: string;
	label: string;
	group: "Run" | "Configure" | "Automate";
	compact?: boolean;
	hidden?: boolean;
	content: ReactNode;
}

type Environment = RouterOutputs["environment"]["one"];

interface Row {
	name: string;
	description: string | null;
	createdAt: string;
	server: { name: string } | null;
}

const toService = (
	row: Row,
	id: string,
	type: ServiceType,
	status: CanvasService["status"],
	icon: string | null = null,
): CanvasService => ({
	id,
	name: row.name,
	type,
	status,
	description: row.description,
	serverName: row.server?.name ?? null,
	icon,
	createdAt: row.createdAt,
});

export const getServices = (environment?: Environment): CanvasService[] => {
	if (!environment) return [];
	return [
		...environment.applications.map((s) =>
			toService(s, s.applicationId, "application", s.applicationStatus, s.icon),
		),
		...environment.compose.map((s) =>
			toService(s, s.composeId, "compose", s.composeStatus, s.icon),
		),
		...environment.postgres.map((s) =>
			toService(s, s.postgresId, "postgres", s.applicationStatus),
		),
		...environment.mysql.map((s) =>
			toService(s, s.mysqlId, "mysql", s.applicationStatus),
		),
		...environment.mariadb.map((s) =>
			toService(s, s.mariadbId, "mariadb", s.applicationStatus),
		),
		...environment.mongo.map((s) =>
			toService(s, s.mongoId, "mongo", s.applicationStatus),
		),
		...environment.redis.map((s) =>
			toService(s, s.redisId, "redis", s.applicationStatus),
		),
		...environment.libsql.map((s) =>
			toService(s, s.libsqlId, "libsql", s.applicationStatus),
		),
	].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
};

export const serviceKind = (type: ServiceType) => {
	const label = SERVICE_TYPE_OPTIONS.find((o) => o.value === type)?.label;
	return type === "application" || type === "compose"
		? label
		: `Database · ${label}`;
};
