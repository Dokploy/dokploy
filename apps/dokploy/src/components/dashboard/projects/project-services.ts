import type { RouterOutputs } from "~/utils/api";

type Project = RouterOutputs["project"]["all"][number];

export interface ProjectRow {
	project: Project;
	serviceCount: number;
}

export const countEnvironmentServices = (
	env: Project["environments"][number],
) =>
	env.applications.length +
	env.compose.length +
	env.postgres.length +
	env.mysql.length +
	env.mariadb.length +
	env.mongo.length +
	env.redis.length +
	env.libsql.length;

export const countServices = (project: Project) =>
	project.environments.reduce(
		(total, env) => total + countEnvironmentServices(env),
		0,
	);
