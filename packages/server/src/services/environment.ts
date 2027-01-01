import { db } from "@dokploy/server/db";
import {
	type apiCreateEnvironment,
	type apiDuplicateEnvironment,
	deployments,
	environments,
} from "@dokploy/server/db/schema";
import { TRPCError } from "@trpc/server";
import { asc, desc, eq, inArray, or } from "drizzle-orm";
import type { z } from "zod";

export type Environment = typeof environments.$inferSelect;

export const createEnvironment = async (
	input: z.infer<typeof apiCreateEnvironment>,
	assignedTo: string,
) => {
	const newEnvironment = await db
		.insert(environments)
		.values({
			...input,
			assignedTo,
		})
		.returning()
		.then((value) => value[0]);

	if (!newEnvironment) {
		throw new TRPCError({
			code: "BAD_REQUEST",
			message: "Error creating the environment",
		});
	}

	return newEnvironment;
};

// Never the content of a file mount: it can hold secrets.
const mountColumns = {
	type: true,
	volumeName: true,
	hostPath: true,
	filePath: true,
	mountPath: true,
} as const;

export const findEnvironmentById = async (environmentId: string) => {
	const environment = await db.query.environments.findFirst({
		where: eq(environments.environmentId, environmentId),
		columns: {
			name: true,
			description: true,
			environmentId: true,
			isDefault: true,
			projectId: true,
			env: true,
		},
		with: {
			applications: {
				with: {
					mounts: { columns: mountColumns },
					domains: {
						columns: { host: true },
						orderBy: (domain, { asc }) => [asc(domain.createdAt)],
						limit: 1,
					},
					server: {
						columns: {
							name: true,
							serverId: true,
						},
					},
				},
				columns: {
					name: true,
					applicationId: true,
					createdAt: true,
					applicationStatus: true,
					description: true,
					serverId: true,
					icon: true,
					sourceType: true,
					repository: true,
					gitlabRepository: true,
					bitbucketRepository: true,
					giteaRepository: true,
					azureDevopsRepository: true,
					dockerImage: true,
				},
			},
			mariadb: {
				with: {
					mounts: { columns: mountColumns },
					server: {
						columns: {
							name: true,
							serverId: true,
						},
					},
				},
				columns: {
					mariadbId: true,
					name: true,
					createdAt: true,
					applicationStatus: true,
					description: true,
					serverId: true,
				},
			},
			mongo: {
				with: {
					mounts: { columns: mountColumns },
					server: {
						columns: {
							name: true,
							serverId: true,
						},
					},
				},
				columns: {
					mongoId: true,
					name: true,
					createdAt: true,
					applicationStatus: true,
					description: true,
					serverId: true,
				},
			},
			mysql: {
				with: {
					mounts: { columns: mountColumns },
					server: {
						columns: {
							name: true,
							serverId: true,
						},
					},
				},
				columns: {
					mysqlId: true,
					name: true,
					createdAt: true,
					applicationStatus: true,
					description: true,
					serverId: true,
				},
			},
			postgres: {
				with: {
					mounts: { columns: mountColumns },
					server: {
						columns: {
							name: true,
							serverId: true,
						},
					},
				},
				columns: {
					postgresId: true,
					name: true,
					description: true,
					createdAt: true,
					applicationStatus: true,
					serverId: true,
				},
			},
			redis: {
				with: {
					mounts: { columns: mountColumns },
					server: {
						columns: {
							name: true,
							serverId: true,
						},
					},
				},
				columns: {
					redisId: true,
					name: true,
					createdAt: true,
					applicationStatus: true,
					description: true,
					serverId: true,
				},
			},
			compose: {
				with: {
					mounts: { columns: mountColumns },
					domains: {
						columns: { host: true },
						orderBy: (domain, { asc }) => [asc(domain.createdAt)],
						limit: 1,
					},
					server: {
						columns: {
							name: true,
							serverId: true,
						},
					},
				},
				columns: {
					composeId: true,
					name: true,
					createdAt: true,
					composeStatus: true,
					description: true,
					serverId: true,
					icon: true,
					sourceType: true,
					repository: true,
					gitlabRepository: true,
					bitbucketRepository: true,
					giteaRepository: true,
					azureDevopsRepository: true,
				},
			},
			libsql: {
				with: {
					mounts: { columns: mountColumns },
					server: {
						columns: {
							name: true,
							serverId: true,
						},
					},
				},
				columns: {
					libsqlId: true,
					name: true,
					createdAt: true,
					applicationStatus: true,
					description: true,
					serverId: true,
				},
			},
			project: true,
		},
	});
	if (!environment) {
		throw new TRPCError({
			code: "NOT_FOUND",
			message: "Environment not found",
		});
	}
	return environment;
};

export const findEnvironmentWithLastDeployments = async (
	environmentId: string,
) => {
	const environment = await findEnvironmentById(environmentId);
	const applicationIds = environment.applications.map((a) => a.applicationId);
	const composeIds = environment.compose.map((c) => c.composeId);

	// As a relation with a limit, this would scan the deployment table once per service.
	const lastDeployments =
		applicationIds.length + composeIds.length === 0
			? []
			: await db
					.selectDistinctOn(
						[deployments.applicationId, deployments.composeId],
						{
							applicationId: deployments.applicationId,
							composeId: deployments.composeId,
							startedAt: deployments.startedAt,
							status: deployments.status,
						},
					)
					.from(deployments)
					.where(
						or(
							inArray(deployments.applicationId, applicationIds),
							inArray(deployments.composeId, composeIds),
						),
					)
					.orderBy(
						deployments.applicationId,
						deployments.composeId,
						desc(deployments.createdAt),
					);

	return {
		...environment,
		applications: environment.applications.map((application) => ({
			...application,
			deployments: lastDeployments
				.filter((d) => d.applicationId === application.applicationId)
				.map(({ startedAt, status }) => ({ startedAt, status })),
		})),
		compose: environment.compose.map((compose) => ({
			...compose,
			deployments: lastDeployments
				.filter((d) => d.composeId === compose.composeId)
				.map(({ startedAt, status }) => ({ startedAt, status })),
		})),
	};
};

export const findEnvironmentsByProjectId = async (projectId: string) => {
	const serviceColumns = {
		name: true,
		description: true,
		appName: true,
		createdAt: true,
		serverId: true,
		applicationStatus: true,
	} as const;

	const projectEnvironments = await db.query.environments.findMany({
		where: eq(environments.projectId, projectId),
		orderBy: asc(environments.createdAt),
		with: {
			applications: {
				columns: { ...serviceColumns, applicationId: true, icon: true },
				with: { server: { columns: { name: true } } },
			},
			mariadb: {
				columns: { ...serviceColumns, mariadbId: true },
				with: { server: { columns: { name: true } } },
			},
			mongo: {
				columns: { ...serviceColumns, mongoId: true },
				with: { server: { columns: { name: true } } },
			},
			mysql: {
				columns: { ...serviceColumns, mysqlId: true },
				with: { server: { columns: { name: true } } },
			},
			postgres: {
				columns: { ...serviceColumns, postgresId: true },
				with: { server: { columns: { name: true } } },
			},
			redis: {
				columns: { ...serviceColumns, redisId: true },
				with: { server: { columns: { name: true } } },
			},
			compose: {
				columns: {
					...serviceColumns,
					composeId: true,
					composeStatus: true,
					icon: true,
				},
				with: { server: { columns: { name: true } } },
			},
			libsql: {
				columns: { ...serviceColumns, libsqlId: true },
				with: { server: { columns: { name: true } } },
			},
			project: true,
		},
		columns: {
			name: true,
			description: true,
			environmentId: true,
			isDefault: true,
		},
	});
	return projectEnvironments;
};

export const environmentHasServices = (
	env: Partial<
		Record<
			| "applications"
			| "compose"
			| "libsql"
			| "mariadb"
			| "mongo"
			| "mysql"
			| "postgres"
			| "redis",
			unknown[]
		>
	>,
) => {
	return (
		(env.applications?.length ?? 0) > 0 ||
		(env.compose?.length ?? 0) > 0 ||
		(env.libsql?.length ?? 0) > 0 ||
		(env.mariadb?.length ?? 0) > 0 ||
		(env.mongo?.length ?? 0) > 0 ||
		(env.mysql?.length ?? 0) > 0 ||
		(env.postgres?.length ?? 0) > 0 ||
		(env.redis?.length ?? 0) > 0
	);
};

export const deleteEnvironment = async (environmentId: string) => {
	const currentEnvironment = await findEnvironmentById(environmentId);
	if (currentEnvironment.isDefault) {
		throw new TRPCError({
			code: "BAD_REQUEST",
			message: "You cannot delete the default environment",
		});
	}
	if (environmentHasServices(currentEnvironment)) {
		throw new TRPCError({
			code: "BAD_REQUEST",
			message:
				"Cannot delete environment: it has active services. Delete all services first.",
		});
	}
	const deletedEnvironment = await db
		.delete(environments)
		.where(eq(environments.environmentId, environmentId))
		.returning()
		.then((value) => value[0]);

	return deletedEnvironment;
};

export const updateEnvironmentById = async (
	environmentId: string,
	environmentData: Partial<Environment>,
) => {
	const result = await db
		.update(environments)
		.set({
			...environmentData,
		})
		.where(eq(environments.environmentId, environmentId))
		.returning()
		.then((res) => res[0]);

	return result;
};

export const duplicateEnvironment = async (
	input: z.infer<typeof apiDuplicateEnvironment>,
	assignedTo: string,
) => {
	// Find the original environment
	const originalEnvironment = await findEnvironmentById(input.environmentId);

	// Create a new environment with the provided name and description
	const newEnvironment = await db
		.insert(environments)
		.values({
			name: input.name,
			description: input.description || originalEnvironment.description,
			projectId: originalEnvironment.projectId,
			env: originalEnvironment.env,
			assignedTo,
		})
		.returning()
		.then((value) => value[0]);

	if (!newEnvironment) {
		throw new TRPCError({
			code: "BAD_REQUEST",
			message: "Error duplicating the environment",
		});
	}

	return newEnvironment;
};

interface EnvironmentWithServices {
	applications: { applicationId: string }[];
	compose: { composeId: string }[];
	libsql: { libsqlId: string }[];
	mariadb: { mariadbId: string }[];
	mongo: { mongoId: string }[];
	mysql: { mysqlId: string }[];
	postgres: { postgresId: string }[];
	redis: { redisId: string }[];
}

export const filterEnvironmentServices = <T extends EnvironmentWithServices>(
	environment: T,
	accessedServices: string[],
): T => ({
	...environment,
	applications: environment.applications.filter((app) =>
		accessedServices.includes(app.applicationId),
	),
	compose: environment.compose.filter((comp) =>
		accessedServices.includes(comp.composeId),
	),
	libsql: environment.libsql.filter((db) =>
		accessedServices.includes(db.libsqlId),
	),
	mariadb: environment.mariadb.filter((db) =>
		accessedServices.includes(db.mariadbId),
	),
	mongo: environment.mongo.filter((db) =>
		accessedServices.includes(db.mongoId),
	),
	mysql: environment.mysql.filter((db) =>
		accessedServices.includes(db.mysqlId),
	),
	postgres: environment.postgres.filter((db) =>
		accessedServices.includes(db.postgresId),
	),
	redis: environment.redis.filter((db) =>
		accessedServices.includes(db.redisId),
	),
});

export const createProductionEnvironment = async (
	projectId: string,
	assignedTo: string,
) => {
	const newEnvironment = await db
		.insert(environments)
		.values({
			name: "production",
			description: "Production environment",
			projectId,
			isDefault: true,
			assignedTo,
		})
		.returning()
		.then((value) => value[0]);

	if (!newEnvironment) {
		throw new TRPCError({
			code: "BAD_REQUEST",
			message: "Error creating the production environment",
		});
	}

	return newEnvironment;
};
