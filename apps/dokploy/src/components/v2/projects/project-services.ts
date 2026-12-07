import type { RouterOutputs } from "~/utils/api";

type Project = RouterOutputs["project"]["all"][number];
type Status = "idle" | "running" | "done" | "error";

export const getProjectServices = (project: Project) =>
	project.environments.flatMap((env) => [
		...env.applications.map((s) => ({
			id: s.applicationId,
			name: s.name,
			status: s.applicationStatus,
		})),
		...env.compose.map((s) => ({
			id: s.composeId,
			name: s.name,
			status: s.composeStatus,
		})),
		...env.postgres.map((s) => toService(s.postgresId, s)),
		...env.mysql.map((s) => toService(s.mysqlId, s)),
		...env.mariadb.map((s) => toService(s.mariadbId, s)),
		...env.mongo.map((s) => toService(s.mongoId, s)),
		...env.redis.map((s) => toService(s.redisId, s)),
		...env.libsql.map((s) => toService(s.libsqlId, s)),
	]);

// For owners and admins project.all omits database statuses.
const toService = (
	id: string,
	service: { name: string; applicationStatus?: Status },
) => ({ id, name: service.name, status: service.applicationStatus });

export const getHealth = (services: { status?: Status }[]): Status => {
	if (services.some((s) => s.status === "error")) return "error";
	if (services.some((s) => s.status === "running")) return "running";
	if (services.some((s) => s.status === "done")) return "done";
	return "idle";
};

export interface ProjectRow {
	project: Project;
	services: ReturnType<typeof getProjectServices>;
	health: ReturnType<typeof getHealth>;
}
