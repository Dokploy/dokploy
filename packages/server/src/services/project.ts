import { db } from "@dokploy/server/db";
import {
	type apiCreateProject,
	applications,
	compose,
	environments,
	libsql,
	mariadb,
	mongo,
	mysql,
	postgres,
	projects,
	redis,
} from "@dokploy/server/db/schema";
import { TRPCError } from "@trpc/server";
import { desc, eq, inArray } from "drizzle-orm";
import type { z } from "zod";
import { createProductionEnvironment } from "./environment";

export type Project = typeof projects.$inferSelect;

export const createProject = async (
	input: z.infer<typeof apiCreateProject>,
	organizationId: string,
	assignedTo: string,
) => {
	const newProject = await db
		.insert(projects)
		.values({
			...input,
			organizationId: organizationId,
			assignedTo,
		})
		.returning()
		.then((value) => value[0]);

	if (!newProject) {
		throw new TRPCError({
			code: "BAD_REQUEST",
			message: "Error creating the project",
		});
	}

	// Automatically create a production environment
	const newEnvironment = await createProductionEnvironment(
		newProject.projectId,
		assignedTo,
	);
	return {
		project: newProject,
		environment: newEnvironment,
	};
};

export const serviceColumns = {
	name: true,
	description: true,
	appName: true,
	createdAt: true,
	serverId: true,
	applicationStatus: true,
} as const;

const projectTreeServiceColumns = {
	appName: true,
	name: true,
	createdAt: true,
	description: true,
	serverId: true,
	assignedTo: true,
} as const;

/** Every project in the organization with its environments and services, and who each is assigned to. */
export const findOrganizationProjectTree = (organizationId: string) =>
	db.query.projects.findMany({
		where: eq(projects.organizationId, organizationId),
		orderBy: desc(projects.createdAt),
		columns: { projectId: true, name: true, assignedTo: true },
		with: {
			environments: {
				columns: {
					environmentId: true,
					name: true,
					isDefault: true,
					assignedTo: true,
				},
				with: {
					applications: {
						columns: {
							...projectTreeServiceColumns,
							applicationId: true,
							applicationStatus: true,
						},
					},
					mariadb: {
						columns: {
							...projectTreeServiceColumns,
							mariadbId: true,
							applicationStatus: true,
						},
					},
					postgres: {
						columns: {
							...projectTreeServiceColumns,
							postgresId: true,
							applicationStatus: true,
						},
					},
					mysql: {
						columns: {
							...projectTreeServiceColumns,
							mysqlId: true,
							applicationStatus: true,
						},
					},
					mongo: {
						columns: {
							...projectTreeServiceColumns,
							mongoId: true,
							applicationStatus: true,
						},
					},
					redis: {
						columns: {
							...projectTreeServiceColumns,
							redisId: true,
							applicationStatus: true,
						},
					},
					compose: {
						columns: {
							...projectTreeServiceColumns,
							composeId: true,
							composeStatus: true,
						},
					},
					libsql: {
						columns: {
							...projectTreeServiceColumns,
							libsqlId: true,
							applicationStatus: true,
						},
					},
				},
			},
		},
	});

export const findProjectById = async (projectId: string) => {
	const project = await db.query.projects.findFirst({
		where: eq(projects.projectId, projectId),
		with: {
			environments: {
				with: {
					applications: {
						columns: {
							...serviceColumns,
							applicationId: true,
							icon: true,
						},
						with: { server: { columns: { name: true } } },
					},
					compose: {
						columns: {
							...serviceColumns,
							composeId: true,
							composeStatus: true,
						},
						with: { server: { columns: { name: true } } },
					},
					libsql: {
						columns: { ...serviceColumns, libsqlId: true },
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
				},
			},
			projectTags: {
				with: {
					tag: true,
				},
			},
		},
	});
	if (!project) {
		throw new TRPCError({
			code: "NOT_FOUND",
			message: "Project not found",
		});
	}
	return project;
};

const serviceTables = [
	applications,
	compose,
	libsql,
	mariadb,
	mongo,
	mysql,
	postgres,
	redis,
];

export const deleteProject = async (projectId: string) => {
	return db.transaction(async (tx) => {
		// Foreign key checks take a key-share lock on the parent row, so these
		// row locks make a concurrent environment insert, or a service insert or
		// move into one of these environments, wait until this transaction ends.
		// The service checks below run after the locks, so they see every such
		// write that already committed.
		await tx
			.select({ projectId: projects.projectId })
			.from(projects)
			.where(eq(projects.projectId, projectId))
			.for("update");
		const projectEnvironments = await tx
			.select({ environmentId: environments.environmentId })
			.from(environments)
			.where(eq(environments.projectId, projectId))
			.for("update");
		const environmentIds = projectEnvironments.map(
			(environment) => environment.environmentId,
		);

		if (environmentIds.length > 0) {
			for (const table of serviceTables) {
				const [service] = await tx
					.select({ environmentId: table.environmentId })
					.from(table)
					.where(inArray(table.environmentId, environmentIds))
					.limit(1);
				if (service) {
					throw new TRPCError({
						code: "BAD_REQUEST",
						message:
							"Cannot delete project: it has active services. Delete all services first.",
					});
				}
			}
		}

		return tx
			.delete(projects)
			.where(eq(projects.projectId, projectId))
			.returning()
			.then((value) => value[0]);
	});
};

export const updateProjectById = async (
	projectId: string,
	projectData: Partial<Project>,
) => {
	const result = await db
		.update(projects)
		.set({
			...projectData,
		})
		.where(eq(projects.projectId, projectId))
		.returning()
		.then((res) => res[0]);

	return result;
};

export const validUniqueServerAppName = async (appName: string) => {
	const query = await db.query.environments.findMany({
		columns: { environmentId: true },
		with: {
			applications: {
				where: eq(applications.appName, appName),
				columns: {
					appName: true,
				},
			},
			libsql: {
				where: eq(libsql.appName, appName),
				columns: {
					appName: true,
				},
			},
			mariadb: {
				where: eq(mariadb.appName, appName),
				columns: {
					appName: true,
				},
			},
			mongo: {
				where: eq(mongo.appName, appName),
				columns: {
					appName: true,
				},
			},
			mysql: {
				where: eq(mysql.appName, appName),
				columns: {
					appName: true,
				},
			},
			postgres: {
				where: eq(postgres.appName, appName),
				columns: {
					appName: true,
				},
			},
			redis: {
				where: eq(redis.appName, appName),
				columns: {
					appName: true,
				},
			},
		},
	});

	// Filter out items with non-empty fields
	const nonEmptyProjects = query.filter(
		(project) =>
			project.applications.length > 0 ||
			project.libsql.length > 0 ||
			project.mariadb.length > 0 ||
			project.mongo.length > 0 ||
			project.mysql.length > 0 ||
			project.postgres.length > 0 ||
			project.redis.length > 0,
	);

	return nonEmptyProjects.length === 0;
};
