import type { ServiceType } from "@dokploy/server/db/schema";
import type { RouterOutputs } from "~/utils/api";

type Project = RouterOutputs["project"]["all"][number];
type Status = "idle" | "running" | "done" | "error";

export interface ProjectService {
	id: string;
	type: ServiceType;
	name: string;
	status: Status;
	environmentId: string;
}

export const getProjectServices = (project: Project): ProjectService[] =>
	project.environments.flatMap(({ environmentId, ...env }) => {
		const toService = (
			type: ServiceType,
			id: string,
			name: string,
			status: Status,
		) => ({ id, type, name, status, environmentId });
		return [
			...env.applications.map((s) =>
				toService("application", s.applicationId, s.name, s.applicationStatus),
			),
			...env.compose.map((s) =>
				toService("compose", s.composeId, s.name, s.composeStatus),
			),
			...env.postgres.map((s) =>
				toService("postgres", s.postgresId, s.name, s.applicationStatus),
			),
			...env.mysql.map((s) =>
				toService("mysql", s.mysqlId, s.name, s.applicationStatus),
			),
			...env.mariadb.map((s) =>
				toService("mariadb", s.mariadbId, s.name, s.applicationStatus),
			),
			...env.mongo.map((s) =>
				toService("mongo", s.mongoId, s.name, s.applicationStatus),
			),
			...env.redis.map((s) =>
				toService("redis", s.redisId, s.name, s.applicationStatus),
			),
			...env.libsql.map((s) =>
				toService("libsql", s.libsqlId, s.name, s.applicationStatus),
			),
		];
	});

export interface ProjectRow {
	project: Project;
	services: ProjectService[];
	lastDeployedAt?: string;
}
