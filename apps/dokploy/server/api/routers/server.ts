import {
	CONNECT_TOKEN_TTL_SECONDS,
	checkAgentMetricsAccess,
	checkServerConnection,
	createConnectToken,
	createSshKey,
	defaultCommand,
	deleteServer,
	deployAgent,
	findAgentSettings,
	findCloudServerByServerId,
	findCloudServerIds,
	findPlanServersByUserId,
	findServerById,
	findUserById,
	generateSSHKey,
	getAccessibleServerIds,
	getAgentContainerMetrics,
	getAgentHostMetrics,
	getAgentLatestContainers,
	getAgentSendError,
	getPostHogSessionId,
	getPublicIpWithFallback,
	getServicesByServerId,
	haveActiveServices,
	IS_CLOUD,
	redactServerSshKey,
	removeDeploymentsByServerId,
	removeServerVectorAgent,
	serverAudit,
	serverSetup,
	serverValidate,
	uninstallServer,
	updateServerById,
	updateUser,
} from "@dokploy/server";
import { db } from "@dokploy/server/db";
import {
	findMemberByUserId,
	hasPermission,
} from "@dokploy/server/services/permission";
import { hasValidLicense } from "@dokploy/server/services/proprietary/license-key";
import { findSSHKeyById } from "@dokploy/server/services/ssh-key";
import { TRPCError } from "@trpc/server";
import { observable } from "@trpc/server/observable";
import { and, desc, eq, getTableColumns, isNotNull, sql } from "drizzle-orm";
import { z } from "zod";
import {
	createTRPCRouter,
	protectedProcedure,
	requireSensitiveVerification,
	withPermission,
} from "@/server/api/trpc";
import { audit } from "@/server/api/utils/audit";
import {
	apiCreateServer,
	apiFindOneServer,
	apiFindServerAgentConfig,
	apiGenerateConnectCommand,
	apiRemoveServer,
	apiUpdateServer,
	apiUpdateServerBuildsConcurrency,
	apiUpdateServerMonitoring,
	applications,
	compose,
	mariadb,
	mongo,
	mysql,
	postgres,
	redis,
	server,
} from "@/server/db/schema";
import { updateServersBasedOnQuantity } from "@/server/routes/stripe/webhook";
import {
	canOwnerCreateMoreServers,
	createServerWithSideEffects,
	readServerSetupLog,
} from "@/server/utils/connect-server";
import { applyDockerCleanupSchedule } from "@/server/utils/docker-cleanup";

// Users without server.read only get what the server pickers render
const toServerOptions = async (
	ctx: Parameters<typeof hasPermission>[0],
	servers: (typeof server.$inferSelect)[],
) => {
	await findMemberByUserId(ctx.user.id, ctx.session.activeOrganizationId);
	if (await hasPermission(ctx, { server: ["read"] })) {
		return servers;
	}
	return servers.map(({ serverId, name, ipAddress }) => ({
		serverId,
		name,
		ipAddress,
	}));
};

const assertSshKeyInOrganization = async (
	sshKeyId: string | null | undefined,
	organizationId: string,
) => {
	if (!sshKeyId) return;
	const sshKey = await findSSHKeyById(sshKeyId);
	if (sshKey.organizationId !== organizationId) {
		throw new TRPCError({
			code: "UNAUTHORIZED",
			message: "You are not authorized to use this SSH key",
		});
	}
};

export const serverRouter = createTRPCRouter({
	create: withPermission("server", "create")
		.input(apiCreateServer)
		.mutation(async ({ ctx, input }) => {
			try {
				if (!(await canOwnerCreateMoreServers(ctx.user.ownerId))) {
					throw new TRPCError({
						code: "BAD_REQUEST",
						message: "You cannot create more servers",
					});
				}
				await assertSshKeyInOrganization(
					input.sshKeyId,
					ctx.session.activeOrganizationId,
				);
				const project = await createServerWithSideEffects({
					input,
					organizationId: ctx.session.activeOrganizationId,
					actor: ctx.user,
					ownerId: ctx.user.ownerId,
					sessionId: getPostHogSessionId(ctx.req.headers),
					auditCtx: ctx,
				});
				return project;
			} catch (error) {
				if (error instanceof TRPCError) {
					throw error;
				}
				throw new TRPCError({
					code: "BAD_REQUEST",
					message: "Error creating the server",
					cause: error,
				});
			}
		}),

	generateConnectCommand: withPermission("server", "create")
		.input(apiGenerateConnectCommand)
		.mutation(async ({ ctx, input }) => {
			const onboarding = IS_CLOUD && input.onboarding;
			if (!(await canOwnerCreateMoreServers(ctx.user.ownerId))) {
				throw new TRPCError({
					code: "BAD_REQUEST",
					message: "You cannot create more servers",
				});
			}
			if (onboarding) {
				await updateUser(ctx.user.id, { serverConnectFailure: null });
			}
			const organizationId = ctx.session.activeOrganizationId;
			const keys = await generateSSHKey("ed25519");
			const sshKey = await createSshKey({
				name: input.name,
				privateKey: keys.privateKey,
				publicKey: keys.publicKey,
				organizationId,
			});
			await audit(ctx, {
				action: "create",
				resourceType: "sshKey",
				resourceId: sshKey.sshKeyId,
				resourceName: sshKey.name,
			});
			const expiresAt =
				Math.floor(Date.now() / 1000) + CONNECT_TOKEN_TTL_SECONDS;
			const token = createConnectToken(
				{
					sshKeyId: sshKey.sshKeyId,
					userId: ctx.user.id,
					expiresAt,
					serverType: input.serverType,
					enableDockerCleanup: input.enableDockerCleanup,
					onboarding,
				},
				keys.privateKey,
			);
			return { token, sshKeyId: sshKey.sshKeyId, expiresAt };
		}),
	connectStatus: withPermission("server", "create")
		.input(z.object({ sshKeyId: z.string().min(1) }))
		.query(async ({ ctx, input }) => {
			await assertSshKeyInOrganization(
				input.sshKeyId,
				ctx.session.activeOrganizationId,
			);
			const connected = await db.query.server.findFirst({
				where: eq(server.sshKeyId, input.sshKeyId),
				columns: { serverId: true, name: true, ipAddress: true },
			});
			return connected ?? null;
		}),

	connectFailure: withPermission("server", "create").query(async ({ ctx }) => {
		const currentUser = await findUserById(ctx.user.id);
		return currentUser.serverConnectFailure;
	}),

	setupLog: withPermission("server", "read")
		.input(apiFindOneServer)
		.query(async ({ ctx, input }) => {
			const target = await findServerById(input.serverId);
			if (target.organizationId !== ctx.session.activeOrganizationId) {
				throw new TRPCError({
					code: "UNAUTHORIZED",
					message: "You are not authorized to access this server",
				});
			}
			const accessibleIds = await getAccessibleServerIds(ctx.session);
			if (!accessibleIds.has(input.serverId)) {
				throw new TRPCError({
					code: "UNAUTHORIZED",
					message: "You are not authorized to access this server",
				});
			}
			return readServerSetupLog(input.serverId);
		}),

	one: withPermission("server", "read")
		.input(apiFindOneServer)
		.query(async ({ input, ctx }) => {
			const server = await findServerById(input.serverId);
			if (server.organizationId !== ctx.session.activeOrganizationId) {
				throw new TRPCError({
					code: "UNAUTHORIZED",
					message: "You are not authorized to access this server",
				});
			}

			const accessibleIds = await getAccessibleServerIds(ctx.session);
			if (!accessibleIds.has(input.serverId)) {
				throw new TRPCError({
					code: "UNAUTHORIZED",
					message: "You are not authorized to access this server",
				});
			}

			const { agentConfig: _, ...rest } = redactServerSshKey(server);
			return {
				...rest,
				isCloudServer: !!(await findCloudServerByServerId(server.serverId)),
			};
		}),
	getDefaultCommand: withPermission("server", "read")
		.input(apiFindOneServer)
		.query(async ({ input }) => {
			const server = await findServerById(input.serverId);
			const isBuildServer = server.serverType === "build";
			return defaultCommand(isBuildServer);
		}),
	getServices: withPermission("server", "read")
		.input(apiFindOneServer)
		.query(async ({ input, ctx }) => {
			const currentServer = await findServerById(input.serverId);
			if (currentServer.organizationId !== ctx.session.activeOrganizationId) {
				throw new TRPCError({
					code: "UNAUTHORIZED",
					message: "You are not authorized to access this server",
				});
			}

			const accessibleIds = await getAccessibleServerIds(ctx.session);
			if (!accessibleIds.has(input.serverId)) {
				throw new TRPCError({
					code: "UNAUTHORIZED",
					message: "You are not authorized to access this server",
				});
			}

			const services = await getServicesByServerId(input.serverId);

			const isPrivileged =
				ctx.user.role === "owner" || ctx.user.role === "admin";
			if (isPrivileged) {
				return services;
			}

			const { accessedServices } = await findMemberByUserId(
				ctx.user.id,
				ctx.session.activeOrganizationId,
			);
			return services.filter((service) =>
				accessedServices.includes(service.id),
			);
		}),
	all: withPermission("server", "read").query(async ({ ctx }) => {
		const accessibleIds = await getAccessibleServerIds(ctx.session);
		const { agentConfig: _, ...serverColumns } = getTableColumns(server);

		const result = await db
			.select({
				...serverColumns,
				totalSum: sql<number>`cast(count(${applications.applicationId}) + count(${compose.composeId}) + count(${redis.redisId}) + count(${mariadb.mariadbId}) + count(${mongo.mongoId}) + count(${mysql.mysqlId}) + count(${postgres.postgresId}) as integer)`,
			})
			.from(server)
			.leftJoin(applications, eq(applications.serverId, server.serverId))
			.leftJoin(compose, eq(compose.serverId, server.serverId))
			.leftJoin(redis, eq(redis.serverId, server.serverId))
			.leftJoin(mariadb, eq(mariadb.serverId, server.serverId))
			.leftJoin(mongo, eq(mongo.serverId, server.serverId))
			.leftJoin(mysql, eq(mysql.serverId, server.serverId))
			.leftJoin(postgres, eq(postgres.serverId, server.serverId))
			.where(eq(server.organizationId, ctx.session.activeOrganizationId))
			.orderBy(desc(server.createdAt))
			.groupBy(server.serverId);

		const cloudServerIds = await findCloudServerIds(
			ctx.session.activeOrganizationId,
		);
		return result
			.filter((s) => accessibleIds.has(s.serverId))
			.map((s) => ({ ...s, isCloudServer: cloudServerIds.has(s.serverId) }));
	}),
	allForPermissions: withPermission("member", "update")
		.use(async ({ ctx, next }) => {
			const licensed = await hasValidLicense(ctx.session.activeOrganizationId);
			if (!licensed) {
				throw new TRPCError({
					code: "FORBIDDEN",
					message: "Valid enterprise license required",
				});
			}
			return next();
		})
		.query(async ({ ctx }) => {
			return await db.query.server.findMany({
				columns: {
					serverId: true,
					name: true,
					ipAddress: true,
					serverType: true,
				},
				orderBy: desc(server.createdAt),
				where: eq(server.organizationId, ctx.session.activeOrganizationId),
			});
		}),
	checkConnection: withPermission("server", "read")
		.input(apiFindOneServer)
		.query(async ({ input, ctx }) => {
			const server = await findServerById(input.serverId);
			if (server.organizationId !== ctx.session.activeOrganizationId) {
				throw new TRPCError({ code: "UNAUTHORIZED" });
			}
			return checkServerConnection(input.serverId);
		}),
	count: protectedProcedure.query(async ({ ctx }) => {
		const servers = await findPlanServersByUserId(ctx.user.id);
		return servers.length;
	}),
	withSSHKey: protectedProcedure.query(async ({ ctx }) => {
		const accessibleIds = await getAccessibleServerIds(ctx.session);

		const result = await db.query.server.findMany({
			orderBy: desc(server.createdAt),
			where: IS_CLOUD
				? and(
						isNotNull(server.sshKeyId),
						eq(server.organizationId, ctx.session.activeOrganizationId),
						eq(server.serverStatus, "active"),
						eq(server.serverType, "deploy"),
					)
				: and(
						isNotNull(server.sshKeyId),
						eq(server.organizationId, ctx.session.activeOrganizationId),
						eq(server.serverType, "deploy"),
					),
		});
		return toServerOptions(
			ctx,
			result.filter((s) => accessibleIds.has(s.serverId)),
		);
	}),
	buildServers: protectedProcedure.query(async ({ ctx }) => {
		const accessibleIds = await getAccessibleServerIds(ctx.session);

		const result = await db.query.server.findMany({
			orderBy: desc(server.createdAt),
			where: IS_CLOUD
				? and(
						isNotNull(server.sshKeyId),
						eq(server.organizationId, ctx.session.activeOrganizationId),
						eq(server.serverStatus, "active"),
						eq(server.serverType, "build"),
					)
				: and(
						isNotNull(server.sshKeyId),
						eq(server.organizationId, ctx.session.activeOrganizationId),
						eq(server.serverType, "build"),
					),
		});
		return toServerOptions(
			ctx,
			result.filter((s) => accessibleIds.has(s.serverId)),
		);
	}),
	setup: withPermission("server", "create")
		.input(apiFindOneServer)
		.mutation(async ({ input, ctx }) => {
			try {
				const server = await findServerById(input.serverId);
				if (server.organizationId !== ctx.session.activeOrganizationId) {
					throw new TRPCError({
						code: "UNAUTHORIZED",
						message: "You are not authorized to setup this server",
					});
				}
				const currentServer = await serverSetup(input.serverId);
				await audit(ctx, {
					action: "update",
					resourceType: "server",
					resourceId: input.serverId,
					resourceName: server.name,
				});
				return currentServer;
			} catch (error) {
				throw error;
			}
		}),
	setupWithLogs: withPermission("server", "create")
		.meta({
			openapi: {
				path: "/deploy/server-with-logs",
				method: "POST",
				override: true,
				enabled: false,
			},
		})
		.input(apiFindOneServer)
		.subscription(async ({ input, ctx }) => {
			try {
				const server = await findServerById(input.serverId);
				if (server.organizationId !== ctx.session.activeOrganizationId) {
					throw new TRPCError({
						code: "UNAUTHORIZED",
						message: "You are not authorized to setup this server",
					});
				}
				return observable<string>((emit) => {
					// The setup keeps running after the client leaves; emitting then throws.
					let closed = false;
					serverSetup(input.serverId, (log) => {
						if (!closed) emit.next(log);
					});
					return () => {
						closed = true;
					};
				});
			} catch (error) {
				throw error;
			}
		}),
	validate: withPermission("server", "read")
		.input(apiFindOneServer)
		.query(async ({ input, ctx }) => {
			try {
				const server = await findServerById(input.serverId);
				if (server.organizationId !== ctx.session.activeOrganizationId) {
					throw new TRPCError({
						code: "UNAUTHORIZED",
						message: "You are not authorized to validate this server",
					});
				}
				const response = await serverValidate(input.serverId);
				return response as unknown as {
					docker: {
						enabled: boolean;
						version: string;
					};
					rclone: {
						enabled: boolean;
						version: string;
					};
					nixpacks: {
						enabled: boolean;
						version: string;
					};
					buildpacks: {
						enabled: boolean;
						version: string;
					};
					railpack: {
						enabled: boolean;
						version: string;
					};
					traefik: {
						enabled: boolean;
						version: string;
					};
					isDokployNetworkInstalled: boolean;
					isSwarmInstalled: boolean;
					isMainDirectoryInstalled: boolean;
					privilegeMode: string;
					dockerGroupMember: boolean;
				};
			} catch (error) {
				throw new TRPCError({
					code: "BAD_REQUEST",
					message: error instanceof Error ? error?.message : `Error: ${error}`,
					cause: error as Error,
				});
			}
		}),

	security: withPermission("server", "read")
		.input(apiFindOneServer)
		.query(async ({ input, ctx }) => {
			try {
				const server = await findServerById(input.serverId);
				if (server.organizationId !== ctx.session.activeOrganizationId) {
					throw new TRPCError({
						code: "UNAUTHORIZED",
						message: "You are not authorized to validate this server",
					});
				}
				const response = await serverAudit(input.serverId);
				return response as unknown as {
					ufw: {
						installed: boolean;
						active: boolean;
						defaultIncoming: string;
					};
					ssh: {
						enabled: boolean;
						keyAuth: boolean;
						permitRootLogin: string;
						passwordAuth: string;
						usePam: string;
					};
					nonRootUser: {
						hasValidSudoUser: boolean;
					};
					unattendedUpgrades: {
						installed: boolean;
						active: boolean;
						updateEnabled: number;
						upgradeEnabled: number;
					};
					fail2ban: {
						installed: boolean;
						enabled: boolean;
						active: boolean;
						sshEnabled: string;
						sshMode: string;
					};
				};
			} catch (error) {
				throw new TRPCError({
					code: "BAD_REQUEST",
					message: error instanceof Error ? error?.message : `Error: ${error}`,
					cause: error as Error,
				});
			}
		}),
	setupMonitoring: withPermission("server", "create")
		.input(apiUpdateServerMonitoring)
		.mutation(async ({ input, ctx }) => {
			try {
				const server = await findServerById(input.serverId);
				if (server.organizationId !== ctx.session.activeOrganizationId) {
					throw new TRPCError({
						code: "UNAUTHORIZED",
						message: "You are not authorized to setup this server",
					});
				}

				await deployAgent(input.serverId, input.agentConfig);
				await audit(ctx, {
					action: "update",
					resourceType: "server",
					resourceId: input.serverId,
					resourceName: server.name,
				});
				return true;
			} catch (error) {
				throw error;
			}
		}),
	getAgentSettings: withPermission("server", "create")
		.input(apiFindServerAgentConfig)
		.query(async ({ input, ctx }) => {
			const server = await findServerById(input.serverId);
			if (server.organizationId !== ctx.session.activeOrganizationId) {
				throw new TRPCError({
					code: "UNAUTHORIZED",
					message: "You are not authorized to access this server",
				});
			}
			return findAgentSettings(input.serverId);
		}),
	remove: withPermission("server", "delete")
		.use(requireSensitiveVerification)
		.input(apiRemoveServer)
		.mutation(async ({ input, ctx }) => {
			try {
				const currentServer = await findServerById(input.serverId);
				if (currentServer.organizationId !== ctx.session.activeOrganizationId) {
					throw new TRPCError({
						code: "UNAUTHORIZED",
						message: "You are not authorized to delete this server",
					});
				}

				if (await findCloudServerByServerId(input.serverId)) {
					throw new TRPCError({
						code: "BAD_REQUEST",
						message:
							"This server is a Cloud Server. Terminate it from Billing → Cloud Servers.",
					});
				}

				const activeServers = await haveActiveServices(input.serverId);

				if (activeServers) {
					throw new TRPCError({
						code: "BAD_REQUEST",
						message: "Server has active services, please delete them first",
					});
				}
				if (input.uninstall) {
					await uninstallServer(currentServer);
				}
				const vectorAgentRemovalWarning = input.uninstall
					? undefined
					: await removeServerVectorAgent(currentServer);
				await audit(ctx, {
					action: "delete",
					resourceType: "server",
					resourceId: currentServer.serverId,
					resourceName: currentServer.name,
					metadata: {
						uninstalled: input.uninstall,
						...(vectorAgentRemovalWarning && { vectorAgentRemovalWarning }),
					},
				});
				await removeDeploymentsByServerId(currentServer);
				await deleteServer(input.serverId);

				if (IS_CLOUD) {
					const admin = await findUserById(ctx.user.ownerId);

					await updateServersBasedOnQuantity(admin.id, admin.serversQuantity);
				}

				const { agentConfig: _, ...rest } = redactServerSshKey(currentServer);
				return {
					...rest,
					vectorAgentRemovalWarning,
				};
			} catch (error) {
				throw error;
			}
		}),
	update: withPermission("server", "create")
		.input(apiUpdateServer)
		.mutation(async ({ input, ctx }) => {
			try {
				const server = await findServerById(input.serverId);
				if (server.organizationId !== ctx.session.activeOrganizationId) {
					throw new TRPCError({
						code: "UNAUTHORIZED",
						message: "You are not authorized to update this server",
					});
				}

				if (server.serverStatus === "inactive") {
					throw new TRPCError({
						code: "NOT_FOUND",
						message: "Server is inactive",
					});
				}

				// Connection settings belong to the droplet; changing them would orphan the server the customer pays for.
				if (
					(await findCloudServerByServerId(input.serverId)) &&
					(input.ipAddress !== server.ipAddress ||
						input.port !== server.port ||
						input.username !== server.username ||
						input.sshKeyId !== server.sshKeyId)
				) {
					throw new TRPCError({
						code: "BAD_REQUEST",
						message:
							"The IP, port, username and SSH key of a Cloud Server can't be changed.",
					});
				}

				await assertSshKeyInOrganization(
					input.sshKeyId,
					ctx.session.activeOrganizationId,
				);
				const currentServer = await updateServerById(input.serverId, {
					...input,
				});

				await applyDockerCleanupSchedule(
					input.serverId,
					ctx.session.activeOrganizationId,
					input.enableDockerCleanup,
				);

				await audit(ctx, {
					action: "update",
					resourceType: "server",
					resourceId: input.serverId,
					resourceName: server.name,
				});
				return currentServer;
			} catch (error) {
				throw error;
			}
		}),
	updateBuildsConcurrency: withPermission("server", "create")
		.input(apiUpdateServerBuildsConcurrency)
		.mutation(async ({ input, ctx }) => {
			const currentServer = await findServerById(input.serverId);
			if (currentServer.organizationId !== ctx.session.activeOrganizationId) {
				throw new TRPCError({
					code: "UNAUTHORIZED",
					message: "You are not authorized to update this server",
				});
			}
			const updated = await updateServerById(input.serverId, {
				buildsConcurrency: input.buildsConcurrency,
			});
			await audit(ctx, {
				action: "update",
				resourceType: "server",
				resourceId: currentServer.serverId,
				resourceName: currentServer.name,
				metadata: { buildsConcurrency: input.buildsConcurrency },
			});
			return updated;
		}),
	publicIp: protectedProcedure.query(async () => {
		if (IS_CLOUD) {
			return "";
		}
		const ip = await getPublicIpWithFallback();
		return ip;
	}),
	getServerTime: protectedProcedure.query(() => {
		if (IS_CLOUD) {
			return null;
		}
		return {
			time: new Date(),
			timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
		};
	}),
	getAgentMetrics: withPermission("monitoring", "read")
		.input(
			z.object({
				serverId: z.string().optional(),
				range: z.enum(["1h", "12h", "24h", "7d", "30d"]),
			}),
		)
		.query(async ({ input, ctx }) => {
			const { serverId } = await checkAgentMetricsAccess(ctx, input);
			return getAgentHostMetrics(serverId, input.range);
		}),
	getAgentLatestContainers: withPermission("monitoring", "read")
		.input(z.object({ serverId: z.string().optional() }))
		.query(async ({ input, ctx }) => {
			const { serverId } = await checkAgentMetricsAccess(ctx, input);
			return getAgentLatestContainers(serverId);
		}),
	getAgentSendError: withPermission("monitoring", "read")
		.input(z.object({ serverId: z.string().optional() }))
		.query(async ({ input, ctx }) => {
			const { serverId } = await checkAgentMetricsAccess(ctx, input);
			return getAgentSendError(serverId);
		}),
	getAgentContainerMetrics: withPermission("monitoring", "read")
		.input(
			z
				.object({
					serverId: z.string().optional(),
					serviceId: z.string().optional(),
					appName: z.string().min(1).optional(),
					range: z.enum(["1h", "12h", "24h", "7d", "30d"]),
				})
				.refine(({ appName, serviceId }) => appName || serviceId, {
					message: "appName or serviceId is required",
				}),
		)
		.query(async ({ input, ctx }) => {
			const { serverId, serviceAppName } = await checkAgentMetricsAccess(
				ctx,
				input,
			);
			return getAgentContainerMetrics(
				serverId,
				input.appName,
				input.range,
				serviceAppName,
			);
		}),
});
