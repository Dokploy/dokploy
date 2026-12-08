import { createSelectSchema } from "drizzle-zod";
import { z } from "zod";
import {
	applications,
	backups,
	bitbucket,
	compose,
	deployments,
	destinations,
	domains,
	environments,
	gitea,
	github,
	gitlab,
	gitProvider,
	libsql,
	mariadb,
	mongo,
	mounts,
	mysql,
	notifications,
	organization,
	ports,
	postgres,
	previewDeployments,
	projects,
	projectTags,
	redirects,
	redis,
	registry,
	schedules,
	security,
	server,
	sshKeys,
	tags,
	volumeBackups,
} from "@/server/db/schema";

// tRPC validates outputs at runtime, so every object keeps unknown keys instead
// of stripping them (the UI may read fields a schema doesn't list). The static
// type stays strict so clients don't get an index signature.
const loose = <T extends z.ZodObject>(schema: T): T =>
	schema.loose() as unknown as T;

// A schema that drifts from what a procedure returns must not break the UI: the
// mismatch is logged and the value goes out untouched. The JSON Schema generator
// calls the catch handler without a context, hence the optional chaining.
const tolerant = <T extends z.ZodType>(schema: T) =>
	schema.catch((ctx) => {
		if (ctx) {
			console.error(
				`Procedure output does not match its schema:\n${z.prettifyError(ctx.error)}`,
			);
		}
		return ctx?.input as z.output<T>;
	});

const encrypted = z.string();
const encryptedNullable = z.string().nullable();

const projectSchema = loose(createSelectSchema(projects, { env: encrypted }));

const environmentSchema = loose(
	createSelectSchema(environments, { env: encrypted }),
);

const organizationSchema = loose(createSelectSchema(organization));

const serverSchema = loose(createSelectSchema(server));

const sshKeySchema = loose(
	createSelectSchema(sshKeys, { privateKey: encrypted }),
);

const sshKeyPublicSchema = sshKeySchema.omit({ privateKey: true });

const applicationSchema = loose(
	createSelectSchema(applications, {
		env: encryptedNullable,
		previewEnv: encryptedNullable,
		previewBuildArgs: encryptedNullable,
		previewBuildSecrets: encryptedNullable,
		buildArgs: encryptedNullable,
		buildSecrets: encryptedNullable,
	}),
);

const composeSchema = loose(
	createSelectSchema(compose, { env: encryptedNullable }),
);

const postgresSchema = loose(
	createSelectSchema(postgres, { env: encryptedNullable }),
);
const mysqlSchema = loose(
	createSelectSchema(mysql, { env: encryptedNullable }),
);
const mariadbSchema = loose(
	createSelectSchema(mariadb, { env: encryptedNullable }),
);
const mongoSchema = loose(
	createSelectSchema(mongo, { env: encryptedNullable }),
);
const redisSchema = loose(
	createSelectSchema(redis, { env: encryptedNullable }),
);
const libsqlSchema = loose(
	createSelectSchema(libsql, { env: encryptedNullable }),
);

const domainSchema = loose(createSelectSchema(domains));
const mountSchema = loose(createSelectSchema(mounts));
const portSchema = loose(createSelectSchema(ports));
const deploymentSchema = loose(createSelectSchema(deployments));
const redirectSchema = loose(createSelectSchema(redirects));
const securitySchema = loose(createSelectSchema(security));
const previewDeploymentSchema = loose(createSelectSchema(previewDeployments));
const registrySchema = loose(createSelectSchema(registry)).omit({
	password: true,
});
const destinationSchema = loose(
	createSelectSchema(destinations, { encryptionKey: encryptedNullable }),
);
const destinationWithoutKeys = destinationSchema.omit({
	accessKey: true,
	secretAccessKey: true,
	encryptionKey: true,
});
const databaseUser = loose(z.object({ databaseUser: z.string() }));
const databaseCredentials = databaseUser.extend({
	databasePassword: z.string(),
});

const backupSchema = loose(
	createSelectSchema(backups, {
		metadata: loose(
			z.object({
				postgres: databaseUser.optional(),
				mariadb: databaseCredentials.optional(),
				mongo: databaseCredentials.optional(),
				mysql: loose(z.object({ databaseRootPassword: z.string() })).optional(),
			}),
		).nullish(),
	}),
);
const volumeBackupSchema = loose(createSelectSchema(volumeBackups));
const scheduleSchema = loose(createSelectSchema(schedules));
const notificationSchema = loose(createSelectSchema(notifications));
const gitProviderSchema = loose(createSelectSchema(gitProvider));

const githubWithoutSecrets = loose(createSelectSchema(github)).omit({
	githubClientSecret: true,
	githubPrivateKey: true,
	githubWebhookSecret: true,
});
const gitlabWithoutSecrets = loose(createSelectSchema(gitlab)).omit({
	secret: true,
	accessToken: true,
	refreshToken: true,
});
const bitbucketWithoutSecrets = loose(createSelectSchema(bitbucket)).omit({
	appPassword: true,
	apiToken: true,
});
const giteaWithoutSecrets = loose(createSelectSchema(gitea)).omit({
	clientSecret: true,
	accessToken: true,
	refreshToken: true,
});

const environmentWithProject = environmentSchema.extend({
	project: projectSchema,
});

const gitSourceProviders = {
	github: githubWithoutSecrets.nullable(),
	gitlab: gitlabWithoutSecrets.nullable(),
	bitbucket: bitbucketWithoutSecrets.nullable(),
	gitea: giteaWithoutSecrets.nullable(),
	hasGitProviderAccess: z.boolean(),
	unauthorizedProvider: z.string().nullable(),
};

const databaseBackups = z.array(
	backupSchema.extend({
		destination: destinationWithoutKeys,
		deployments: z.array(deploymentSchema),
	}),
);

const applicationOneSchema = applicationSchema.extend({
	...gitSourceProviders,
	environment: environmentWithProject,
	domains: z.array(domainSchema),
	deployments: z.array(deploymentSchema),
	mounts: z.array(mountSchema),
	redirects: z.array(redirectSchema),
	security: z.array(securitySchema),
	ports: z.array(portSchema),
	server: serverSchema.nullable(),
	previewDeployments: z.array(previewDeploymentSchema),
	registry: registrySchema.nullable(),
	buildRegistry: registrySchema.nullable(),
	rollbackRegistry: registrySchema.nullable(),
});

const composeOneSchema = composeSchema.extend({
	...gitSourceProviders,
	environment: environmentWithProject,
	deployments: z.array(deploymentSchema),
	mounts: z.array(mountSchema),
	domains: z.array(domainSchema),
	server: serverSchema.nullable(),
	backups: databaseBackups,
});

const databaseRelations = {
	environment: environmentWithProject,
	mounts: z.array(mountSchema),
	server: serverSchema.nullable(),
};

const postgresOneSchema = postgresSchema.extend({
	...databaseRelations,
	backups: databaseBackups,
});
const mysqlOneSchema = mysqlSchema.extend({
	...databaseRelations,
	backups: databaseBackups,
});
const mariadbOneSchema = mariadbSchema.extend({
	...databaseRelations,
	backups: databaseBackups,
});
const mongoOneSchema = mongoSchema.extend({
	...databaseRelations,
	backups: databaseBackups,
});
const redisOneSchema = redisSchema.extend(databaseRelations);

const serviceRef = loose(
	z.object({ appName: z.string(), serverId: z.string().nullable() }),
);

const domainOneSchema = domainSchema.extend({
	application: loose(
		z.object({
			applicationId: z.string(),
			appName: z.string(),
			name: z.string(),
		}),
	).nullable(),
});

const domainsByComposeSchema = z.array(
	domainSchema.extend({
		compose: loose(
			z.object({
				composeId: z.string(),
				appName: z.string(),
				name: z.string(),
			}),
		).nullable(),
	}),
);

const serviceRefs = {
	application: serviceRef.nullable(),
	compose: serviceRef.nullable(),
	libsql: serviceRef.nullable(),
	mariadb: serviceRef.nullable(),
	mongo: serviceRef.nullable(),
	mysql: serviceRef.nullable(),
	postgres: serviceRef.nullable(),
	redis: serviceRef.nullable(),
};

const mountOneSchema = mountSchema.extend(serviceRefs);

const portOneSchema = portSchema.extend({
	application: loose(z.object({ applicationId: z.string() })),
});

const backupOneSchema = backupSchema.extend({
	postgres: serviceRef.nullable(),
	mysql: serviceRef.nullable(),
	mariadb: serviceRef.nullable(),
	mongo: serviceRef.nullable(),
	libsql: serviceRef.nullable(),
	compose: serviceRef.nullable(),
	destination: destinationWithoutKeys,
});

const volumeBackupOneSchema = volumeBackupSchema.extend({
	...serviceRefs,
	destination: destinationWithoutKeys,
});

const volumeBackupListSchema = z.array(volumeBackupSchema.extend(serviceRefs));

const scheduleOneSchema = scheduleSchema.extend({
	application: serviceRef.nullable(),
	compose: serviceRef.nullable(),
	server: serverSchema.nullable(),
});

const scheduleListSchema = z.array(
	scheduleSchema.extend({
		application: serviceRef.extend({ name: z.string() }).nullable(),
		compose: serviceRef.extend({ name: z.string() }).nullable(),
		server: serverSchema.nullable(),
		deployments: z.array(deploymentSchema),
	}),
);

const serverOneSchema = serverSchema.extend({
	deployments: z.array(deploymentSchema),
	sshKey: sshKeySchema.nullable(),
	isCloudServer: z.boolean(),
});

const serverAllSchema = z.array(
	serverSchema.extend({ totalSum: z.number(), isCloudServer: z.boolean() }),
);

const githubProvidersSchema = z.array(
	loose(
		z.object({
			githubId: z.string(),
			githubUrl: z.string(),
			gitProvider: gitProviderSchema,
		}),
	),
);

const nameOnlyServer = {
	server: loose(z.object({ name: z.string() })).nullable(),
};

const listedService = {
	name: true,
	description: true,
	appName: true,
	createdAt: true,
	serverId: true,
} as const;

const listedDatabase = { ...listedService, applicationStatus: true } as const;

const listedCompose = composeSchema
	.pick({ ...listedService, composeId: true, composeStatus: true, icon: true })
	.extend(nameOnlyServer);

const listedServices = {
	applications: z.array(
		applicationSchema
			.pick({ ...listedDatabase, applicationId: true, icon: true })
			.extend(nameOnlyServer),
	),
	compose: z.array(listedCompose),
	libsql: z.array(
		libsqlSchema
			.pick({ ...listedDatabase, libsqlId: true })
			.extend(nameOnlyServer),
	),
	mariadb: z.array(
		mariadbSchema
			.pick({ ...listedDatabase, mariadbId: true })
			.extend(nameOnlyServer),
	),
	mongo: z.array(
		mongoSchema
			.pick({ ...listedDatabase, mongoId: true })
			.extend(nameOnlyServer),
	),
	mysql: z.array(
		mysqlSchema
			.pick({ ...listedDatabase, mysqlId: true })
			.extend(nameOnlyServer),
	),
	postgres: z.array(
		postgresSchema
			.pick({ ...listedDatabase, postgresId: true })
			.extend(nameOnlyServer),
	),
	redis: z.array(
		redisSchema
			.pick({ ...listedDatabase, redisId: true })
			.extend(nameOnlyServer),
	),
};

const environmentService = {
	name: true,
	description: true,
	createdAt: true,
	serverId: true,
} as const;

const environmentDatabase = {
	...environmentService,
	applicationStatus: true,
} as const;

const environmentServer = {
	server: loose(
		z.object({ name: z.string(), serverId: z.string() }),
	).nullable(),
};

const environmentServices = {
	applications: z.array(
		applicationSchema
			.pick({ ...environmentDatabase, applicationId: true, icon: true })
			.extend(environmentServer),
	),
	compose: z.array(
		composeSchema
			.pick({
				...environmentService,
				composeId: true,
				composeStatus: true,
				icon: true,
			})
			.extend(environmentServer),
	),
	libsql: z.array(
		libsqlSchema
			.pick({ ...environmentDatabase, libsqlId: true })
			.extend(environmentServer),
	),
	mariadb: z.array(
		mariadbSchema
			.pick({ ...environmentDatabase, mariadbId: true })
			.extend(environmentServer),
	),
	mongo: z.array(
		mongoSchema
			.pick({ ...environmentDatabase, mongoId: true })
			.extend(environmentServer),
	),
	mysql: z.array(
		mysqlSchema
			.pick({ ...environmentDatabase, mysqlId: true })
			.extend(environmentServer),
	),
	postgres: z.array(
		postgresSchema
			.pick({ ...environmentDatabase, postgresId: true })
			.extend(environmentServer),
	),
	redis: z.array(
		redisSchema
			.pick({ ...environmentDatabase, redisId: true })
			.extend(environmentServer),
	),
};

const projectOneSchema = projectSchema.extend({
	environments: z.array(
		environmentSchema.extend({
			...listedServices,
			compose: z.array(listedCompose.partial({ icon: true })),
		}),
	),
	projectTags: z.array(
		loose(createSelectSchema(projectTags)).extend({
			tag: loose(createSelectSchema(tags)),
		}),
	),
});

const projectCreateSchema = loose(
	z.object({ project: projectSchema, environment: environmentSchema }),
);

const environmentOneSchema = environmentSchema
	.pick({
		environmentId: true,
		name: true,
		description: true,
		isDefault: true,
		projectId: true,
		env: true,
	})
	.extend({ ...environmentServices, project: projectSchema });

const environmentByProjectIdSchema = z.array(
	environmentSchema
		.pick({
			environmentId: true,
			name: true,
			description: true,
			isDefault: true,
		})
		.extend({ ...listedServices, project: projectSchema }),
);

export const projectOutput = tolerant(projectSchema);
export const projectOneOutput = tolerant(projectOneSchema);
export const projectCreateOutput = tolerant(projectCreateSchema);
export const environmentOutput = tolerant(environmentSchema);
export const environmentOneOutput = tolerant(environmentOneSchema);
export const environmentByProjectIdOutput = tolerant(
	environmentByProjectIdSchema,
);
export const activeOrganizationOutput = tolerant(organizationSchema.nullable());
export const applicationOutput = tolerant(applicationSchema);
export const applicationOneOutput = tolerant(applicationOneSchema);
export const composeOutput = tolerant(composeSchema);
export const composeOneOutput = tolerant(composeOneSchema);
export const postgresOutput = tolerant(postgresSchema);
export const postgresOneOutput = tolerant(postgresOneSchema);
export const mysqlOutput = tolerant(mysqlSchema);
export const mysqlOneOutput = tolerant(mysqlOneSchema);
export const mariadbOutput = tolerant(mariadbSchema);
export const mariadbOneOutput = tolerant(mariadbOneSchema);
export const mongoOutput = tolerant(mongoSchema);
export const mongoOneOutput = tolerant(mongoOneSchema);
export const redisOutput = tolerant(redisSchema);
export const redisOneOutput = tolerant(redisOneSchema);
export const domainOutput = tolerant(domainSchema);
export const domainOneOutput = tolerant(domainOneSchema);
const certificateConflicts = { certificateConflicts: z.array(z.string()) };
export const domainCreateOutput = tolerant(
	domainSchema.extend(certificateConflicts),
);
export const domainUpdateOutput = tolerant(
	domainOneSchema.extend(certificateConflicts),
);
export const domainListOutput = tolerant(z.array(domainOneSchema));
export const domainsByComposeOutput = tolerant(domainsByComposeSchema);
export const mountOutput = tolerant(mountSchema);
export const mountOneOutput = tolerant(mountOneSchema);
export const mountListOutput = tolerant(z.array(mountSchema));
export const portOutput = tolerant(portSchema);
export const portOneOutput = tolerant(portOneSchema);
export const registryOutput = tolerant(registrySchema);
export const registryListOutput = tolerant(z.array(registrySchema));
export const destinationOutput = tolerant(destinationSchema);
export const destinationListOutput = tolerant(z.array(destinationSchema));
export const backupOneOutput = tolerant(backupOneSchema);
export const volumeBackupOutput = tolerant(volumeBackupSchema);
export const volumeBackupOneOutput = tolerant(volumeBackupOneSchema);
export const volumeBackupListOutput = tolerant(volumeBackupListSchema);
export const scheduleOutput = tolerant(scheduleSchema);
export const scheduleOneOutput = tolerant(scheduleOneSchema);
export const scheduleListOutput = tolerant(scheduleListSchema);
export const serverOutput = tolerant(serverSchema);
export const serverOneOutput = tolerant(serverOneSchema);
export const serverAllOutput = tolerant(serverAllSchema);
export const sshKeyOutput = tolerant(sshKeySchema);
export const sshKeyPublicOutput = tolerant(sshKeyPublicSchema);
export const sshKeyListOutput = tolerant(z.array(sshKeyPublicSchema));
export const githubProvidersOutput = tolerant(githubProvidersSchema);
export const deploymentListOutput = tolerant(z.array(deploymentSchema));
export const deploymentOutput = tolerant(deploymentSchema);
export const notificationOutput = tolerant(notificationSchema);
export const redirectOutput = tolerant(redirectSchema);
export const securityOutput = tolerant(securitySchema);
