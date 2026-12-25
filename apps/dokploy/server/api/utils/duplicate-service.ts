import {
	createApplication,
	createBackup,
	createCompose,
	createDomain,
	createLibsql,
	createMariadb,
	createMongo,
	createMount,
	createMysql,
	createPort,
	createPostgres,
	createRedirect,
	createRedis,
	createSecurity,
	findApplicationById,
	findComposeById,
	findLibsqlById,
	findMariadbById,
	findMongoById,
	findMySqlById,
	findPostgresById,
	findRedisById,
	renameVolumeForDuplicate,
} from "@dokploy/server";
import {
	addNewService,
	getDomainRestriction,
	hasPermission,
	isDomainAllowed,
	type PermissionCtx,
	previewViolation,
	stripTraefikLabels,
} from "@dokploy/server/services/permission";

export type ServiceRef = {
	id: string;
	type:
		| "application"
		| "compose"
		| "libsql"
		| "mariadb"
		| "mongo"
		| "mysql"
		| "postgres"
		| "redis";
};

interface DuplicateOptions {
	environmentId: string;
	renameCopies?: boolean;
	disableDomains?: boolean;
}

export const createServiceDuplicator = async (
	ctx: PermissionCtx,
	{
		environmentId,
		renameCopies = false,
		disableDomains = false,
	}: DuplicateOptions,
) => {
	const restriction = await getDomainRestriction(ctx);
	const copyLabels = (labels: Record<string, string> | null) =>
		restriction ? stripTraefikLabels(labels) : labels;
	const limitsOverrideReset = (await hasPermission(ctx, {
		resourceLimits: ["override"],
	}))
		? {}
		: { resourceLimitsOverride: false };
	const composeLimitsOverrideReset =
		"resourceLimitsOverride" in limitsOverrideReset
			? {
					...limitsOverrideReset,
					overrideMemoryLimit: null,
					overrideCpuLimit: null,
				}
			: {};

	const duplicate = async ({ id, type }: ServiceRef) => {
		switch (type) {
			case "application": {
				const {
					applicationId,
					domains,
					security,
					ports,
					registry,
					redirects,
					previewDeployments,
					mounts,
					appName,
					refreshToken,
					...application
				} = await findApplicationById(id);
				const newAppName = appName.substring(0, appName.lastIndexOf("-"));

				application.labelsSwarm = copyLabels(application.labelsSwarm);
				if (
					restriction &&
					previewViolation(restriction, {
						active: true,
						wildcard: application.previewWildcard,
						https: application.previewHttps,
						path: application.previewPath,
					})
				) {
					application.isPreviewDeploymentsActive = false;
				}
				const newApplication = await createApplication({
					...application,
					...limitsOverrideReset,
					appName: newAppName,
					name: renameCopies ? `${application.name} (copy)` : application.name,
					environmentId,
				});

				for (const domain of domains) {
					if (!isDomainAllowed(restriction, domain)) continue;
					const { domainId, ...rest } = domain;
					await createDomain({
						...rest,
						...(disableDomains ? { enabled: false } : {}),
						applicationId: newApplication.applicationId,
						domainType: "application",
					});
				}

				for (const port of ports) {
					const { portId, ...rest } = port;
					await createPort({
						...rest,
						applicationId: newApplication.applicationId,
					});
				}

				for (const mount of mounts) {
					const { mountId, ...rest } = renameVolumeForDuplicate(
						mount,
						appName,
						newApplication.appName,
					);
					await createMount({
						...rest,
						serviceId: newApplication.applicationId,
						serviceType: "application",
					});
				}

				for (const redirect of redirects) {
					const { redirectId, ...rest } = redirect;
					await createRedirect({
						...rest,
						applicationId: newApplication.applicationId,
					});
				}

				for (const secure of security) {
					const { securityId, ...rest } = secure;
					await createSecurity({
						...rest,
						applicationId: newApplication.applicationId,
					});
				}

				return newApplication.applicationId;
			}
			case "compose": {
				const {
					composeId,
					mounts,
					domains,
					appName,
					refreshToken,
					...compose
				} = await findComposeById(id);

				const newAppName = appName.substring(0, appName.lastIndexOf("-"));

				const newCompose = await createCompose({
					...compose,
					...composeLimitsOverrideReset,
					appName: newAppName,
					name: renameCopies ? `${compose.name} (copy)` : compose.name,
					environmentId,
				});

				for (const mount of mounts) {
					const { mountId, ...rest } = renameVolumeForDuplicate(
						mount,
						appName,
						newCompose.appName,
					);
					await createMount({
						...rest,
						serviceId: newCompose.composeId,
						serviceType: "compose",
					});
				}

				for (const domain of domains) {
					if (!isDomainAllowed(restriction, domain)) continue;
					const { domainId, ...rest } = domain;
					await createDomain({
						...rest,
						...(disableDomains ? { enabled: false } : {}),
						composeId: newCompose.composeId,
						domainType: "compose",
					});
				}

				return newCompose.composeId;
			}
			case "libsql": {
				const { libsqlId, mounts, appName, ...libsql } =
					await findLibsqlById(id);

				const newAppName = appName.substring(0, appName.lastIndexOf("-"));

				libsql.labelsSwarm = copyLabels(libsql.labelsSwarm);
				const newLibsql = await createLibsql({
					...libsql,
					...limitsOverrideReset,
					appName: newAppName,
					name: renameCopies ? `${libsql.name} (copy)` : libsql.name,
					environmentId,
				});

				for (const mount of mounts) {
					const { mountId, ...rest } = renameVolumeForDuplicate(
						mount,
						appName,
						newLibsql.appName,
					);
					await createMount({
						...rest,
						serviceId: newLibsql.libsqlId,
						serviceType: "libsql",
					});
				}

				return newLibsql.libsqlId;
			}
			case "mariadb": {
				const { mariadbId, mounts, backups, appName, ...mariadb } =
					await findMariadbById(id);

				const newAppName = appName.substring(0, appName.lastIndexOf("-"));

				mariadb.labelsSwarm = copyLabels(mariadb.labelsSwarm);
				const newMariadb = await createMariadb({
					...mariadb,
					...limitsOverrideReset,
					appName: newAppName,
					name: renameCopies ? `${mariadb.name} (copy)` : mariadb.name,
					environmentId,
				});

				for (const mount of mounts) {
					const { mountId, ...rest } = renameVolumeForDuplicate(
						mount,
						appName,
						newMariadb.appName,
					);
					await createMount({
						...rest,
						serviceId: newMariadb.mariadbId,
						serviceType: "mariadb",
					});
				}

				for (const backup of backups) {
					const { backupId, appName: _appName, ...rest } = backup;
					await createBackup({
						...rest,
						mariadbId: newMariadb.mariadbId,
					});
				}
				return newMariadb.mariadbId;
			}
			case "mongo": {
				const { mongoId, mounts, backups, appName, ...mongo } =
					await findMongoById(id);

				const newAppName = appName.substring(0, appName.lastIndexOf("-"));

				mongo.labelsSwarm = copyLabels(mongo.labelsSwarm);
				const newMongo = await createMongo({
					...mongo,
					...limitsOverrideReset,
					appName: newAppName,
					name: renameCopies ? `${mongo.name} (copy)` : mongo.name,
					environmentId,
				});

				for (const mount of mounts) {
					const { mountId, ...rest } = renameVolumeForDuplicate(
						mount,
						appName,
						newMongo.appName,
					);
					await createMount({
						...rest,
						serviceId: newMongo.mongoId,
						serviceType: "mongo",
					});
				}

				for (const backup of backups) {
					const { backupId, appName: _appName, ...rest } = backup;
					await createBackup({
						...rest,
						mongoId: newMongo.mongoId,
					});
				}
				return newMongo.mongoId;
			}
			case "mysql": {
				const { mysqlId, mounts, backups, appName, ...mysql } =
					await findMySqlById(id);

				const newAppName = appName.substring(0, appName.lastIndexOf("-"));

				mysql.labelsSwarm = copyLabels(mysql.labelsSwarm);
				const newMysql = await createMysql({
					...mysql,
					...limitsOverrideReset,
					appName: newAppName,
					name: renameCopies ? `${mysql.name} (copy)` : mysql.name,
					environmentId,
				});

				for (const mount of mounts) {
					const { mountId, ...rest } = renameVolumeForDuplicate(
						mount,
						appName,
						newMysql.appName,
					);
					await createMount({
						...rest,
						serviceId: newMysql.mysqlId,
						serviceType: "mysql",
					});
				}

				for (const backup of backups) {
					const { backupId, appName: _appName, ...rest } = backup;
					await createBackup({
						...rest,
						mysqlId: newMysql.mysqlId,
					});
				}
				return newMysql.mysqlId;
			}
			case "postgres": {
				const { postgresId, mounts, backups, appName, ...postgres } =
					await findPostgresById(id);

				const newAppName = appName.substring(0, appName.lastIndexOf("-"));

				postgres.labelsSwarm = copyLabels(postgres.labelsSwarm);
				const newPostgres = await createPostgres({
					...postgres,
					...limitsOverrideReset,
					appName: newAppName,
					name: renameCopies ? `${postgres.name} (copy)` : postgres.name,
					environmentId,
				});

				for (const mount of mounts) {
					const { mountId, ...rest } = renameVolumeForDuplicate(
						mount,
						appName,
						newPostgres.appName,
					);
					await createMount({
						...rest,
						serviceId: newPostgres.postgresId,
						serviceType: "postgres",
					});
				}

				for (const backup of backups) {
					const { backupId, appName: _appName, ...rest } = backup;
					await createBackup({
						...rest,
						postgresId: newPostgres.postgresId,
					});
				}
				return newPostgres.postgresId;
			}
			case "redis": {
				const { redisId, mounts, appName, ...redis } = await findRedisById(id);

				const newAppName = appName.substring(0, appName.lastIndexOf("-"));

				redis.labelsSwarm = copyLabels(redis.labelsSwarm);
				const newRedis = await createRedis({
					...redis,
					...limitsOverrideReset,
					appName: newAppName,
					name: renameCopies ? `${redis.name} (copy)` : redis.name,
					environmentId,
				});

				for (const mount of mounts) {
					const { mountId, ...rest } = renameVolumeForDuplicate(
						mount,
						appName,
						newRedis.appName,
					);
					await createMount({
						...rest,
						serviceId: newRedis.redisId,
						serviceType: "redis",
					});
				}

				return newRedis.redisId;
			}
		}
	};

	return async (service: ServiceRef) => {
		await addNewService(ctx, await duplicate(service));
	};
};
