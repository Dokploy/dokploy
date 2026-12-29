import path from "node:path";
import {
	assertServerAccess,
	CLEANUP_CRON_JOB,
	checkGPUContainerToolkitUpdate,
	checkGPUStatus,
	checkPortInUse,
	checkPostgresHealth,
	checkTraefikHealth,
	cleanupAll,
	cleanupAllBackground,
	cleanupBuilders,
	cleanupContainers,
	cleanupImages,
	cleanupSystem,
	cleanupVolumes,
	DEFAULT_UPDATE_DATA,
	findServerById,
	findShadowedHostsSafely,
	findShadowedLetsEncryptHosts,
	getDockerDiskUsage,
	getDockerResourceType,
	getDokployImageTag,
	getLogCleanupStatus,
	getPostHogKey,
	getTraefikOverview,
	getUpdateData,
	getWebServerSettings,
	type ImagePullProgress,
	IS_CLOUD,
	IS_DEMO,
	installGPUContainerToolkit,
	isAdminPresent,
	isPanelPortPublished,
	isRequestFromPanelHost,
	listGPUConfigBackups,
	PANEL_PORT_RECOVERY_COMMAND,
	POSTHOG_HOST,
	parseRawConfig,
	paths,
	prepareEnvironmentVariables,
	processLogs,
	pullDokployImage,
	pullTraefikImage,
	readConfig,
	readConfigInPath,
	readDirectory,
	readEnvironmentVariableList,
	readEnvironmentVariables,
	readMainConfig,
	readMonitoringConfig,
	readPorts,
	reloadDockerResource,
	removeShadowedLetsEncryptCertificates,
	restoreGPUSupport,
	sendDockerCleanupNotifications,
	setupGPUSupport,
	spawnAsync,
	startLogCleanup,
	stopLogCleanup,
	togglePanelPort,
	updateGPUContainerToolkit,
	updateLetsEncryptEmail,
	updateServerById,
	updateServerTraefik,
	updateWebServerSettings,
	writeConfig,
	writeMainConfig,
	writeTraefikConfigInPath,
	writeTraefikSetup,
} from "@dokploy/server";
import { db } from "@dokploy/server/db";
import { cronExpressionSchema } from "@dokploy/server/db/validations/cron";
import { checkPermission } from "@dokploy/server/services/permission";
import { TRPCError } from "@trpc/server";
import { eq, sql } from "drizzle-orm";
import { scheduledJobs, scheduleJob } from "node-schedule";
import { parse, stringify } from "yaml";
import { z } from "zod";
import { audit } from "@/server/api/utils/audit";
import {
	apiAssignDomain,
	apiEnableDashboard,
	apiModifyTraefikConfig,
	apiReadStatsLogs,
	apiReadTraefikConfig,
	apiSaveSSHKey,
	apiServerSchema,
	apiTraefikConfig,
	apiUpdateDockerCleanup,
	apiUpdateWebServerBuildsConcurrency,
	projects,
	server,
} from "@/server/db/schema";
import { cleanAllDeploymentQueue } from "@/server/queues/queueSetup";
import { removeJob, schedule } from "@/server/utils/backup";
import packageInfo from "../../../package.json";
import { appRouter } from "../root";
import {
	adminProcedure,
	createTRPCRouter,
	enterpriseProcedure,
	instanceOwnerProcedure,
	protectedProcedure,
	publicProcedure,
	requireSensitiveVerification,
	withPermission,
} from "../trpc";

/**
 * Confines a caller-supplied Traefik file path to the Traefik configuration
 * directory (MAIN_TRAEFIK_PATH). The read/write Traefik file endpoints only
 * expose files listed under this directory, but the raw path was passed
 * straight to the filesystem helpers, letting a user with the `traefikFiles`
 * permission read or overwrite arbitrary files on the host (for example
 * `/etc/dokploy/.env` or `~/.ssh/authorized_keys`) via an absolute path or
 * `../` traversal. Reject anything that escapes the directory.
 */
const resolveTraefikFilePath = (
	filePath: string,
	serverId?: string | null,
): string => {
	const { MAIN_TRAEFIK_PATH } = paths(!!serverId);
	const base = path.resolve(MAIN_TRAEFIK_PATH);
	const resolved = path.resolve(base, filePath);
	if (resolved !== base && !resolved.startsWith(`${base}${path.sep}`)) {
		throw new TRPCError({
			code: "BAD_REQUEST",
			message:
				"Invalid path: file must be inside the Traefik configuration directory",
		});
	}
	return resolved;
};

const traefikUpdateLocks = new Map<string, symbol>();
const traefikUpdateErrors = new Map<string, string>();

export const settingsRouter = createTRPCRouter({
	getWebServerSettings: protectedProcedure.query(async () => {
		if (IS_CLOUD) {
			return null;
		}
		const current = await getWebServerSettings();
		if (!current) {
			return current;
		}
		const { sshPrivateKey: _, agentConfig: __, ...settings } = current;
		return settings;
	}),
	reloadServer: adminProcedure.mutation(async ({ ctx }) => {
		if (IS_CLOUD) {
			return true;
		}
		await reloadDockerResource("dokploy", undefined, packageInfo.version);
		await audit(ctx, {
			action: "reload",
			resourceType: "settings",
			resourceName: "dokploy",
		});
		return true;
	}),
	cleanAllDeploymentQueue: adminProcedure.mutation(async ({ ctx }) => {
		if (IS_CLOUD) {
			return true;
		}
		const result = cleanAllDeploymentQueue();
		await audit(ctx, {
			action: "update",
			resourceType: "settings",
			resourceName: "clean-deployment-queue",
		});
		return result;
	}),
	reloadTraefik: adminProcedure
		.input(apiServerSchema)
		.mutation(async ({ input, ctx }) => {
			await assertServerAccess(ctx.session, input?.serverId);
			// Run in background so the request returns immediately; avoids proxy timeouts.
			void reloadDockerResource("dokploy-traefik", input?.serverId).catch(
				(err) => {
					console.error("reloadTraefik background:", err);
				},
			);
			await audit(ctx, {
				action: "reload",
				resourceType: "settings",
				resourceName: "dokploy-traefik",
			});
			return true;
		}),
	certificateConflicts: adminProcedure
		.input(apiServerSchema)
		.query(async ({ input, ctx }) => {
			await assertServerAccess(ctx.session, input?.serverId);
			return findShadowedLetsEncryptHosts(
				input?.serverId ?? null,
				ctx.session.activeOrganizationId,
			);
		}),
	fixCertificateConflicts: adminProcedure
		.input(
			z.object({
				serverId: z.string().optional(),
				hosts: z.array(z.string().min(1)).min(1),
			}),
		)
		.mutation(async ({ input, ctx }) => {
			await assertServerAccess(ctx.session, input.serverId);
			const removed = await removeShadowedLetsEncryptCertificates(
				input.serverId ?? null,
				ctx.session.activeOrganizationId,
				input.hosts,
			);
			if (removed.length > 0) {
				await audit(ctx, {
					action: "update",
					resourceType: "settings",
					resourceName: "dokploy-traefik",
				});
			}
			return removed;
		}),
	toggleDashboard: adminProcedure
		.input(apiEnableDashboard)
		.mutation(async ({ input, ctx }) => {
			await assertServerAccess(ctx.session, input?.serverId);
			const ports = await readPorts("dokploy-traefik", input.serverId);
			const env = await readEnvironmentVariables(
				"dokploy-traefik",
				input.serverId,
			);
			const preparedEnv = prepareEnvironmentVariables(env);
			let newPorts = ports;
			// If receive true, add 8080 to ports
			if (input.enableDashboard) {
				// Check if port 8080 is already in use before enabling dashboard
				const portCheck = await checkPortInUse(8080, input.serverId);
				if (portCheck.isInUse) {
					const conflictInfo = portCheck.conflictingContainer
						? ` by ${portCheck.conflictingContainer}`
						: "";
					throw new TRPCError({
						code: "CONFLICT",
						message: `Port 8080 is already in use${conflictInfo}. Please stop the conflicting service or use a different port for the Traefik dashboard.`,
					});
				}
				newPorts.push({
					targetPort: 8080,
					publishedPort: 8080,
					protocol: "tcp",
				});
			} else {
				newPorts = ports.filter((port) => port.targetPort !== 8080);
			}

			// Run in background so the request returns immediately; client polls /api/health.
			// Avoids proxy timeouts (520) while Traefik is recreated.
			void writeTraefikSetup({
				env: preparedEnv,
				additionalPorts: newPorts,
				serverId: input.serverId,
			}).catch((err) => {
				console.error("toggleDashboard background writeTraefikSetup:", err);
			});
			await audit(ctx, {
				action: "update",
				resourceType: "settings",
				resourceName: "toggle-dashboard",
			});
			return true;
		}),
	cleanUnusedImages: adminProcedure
		.input(apiServerSchema)
		.mutation(async ({ input, ctx }) => {
			await assertServerAccess(ctx.session, input?.serverId);
			await cleanupImages(input?.serverId);
			await audit(ctx, {
				action: "delete",
				resourceType: "settings",
				resourceName: "clean-unused-images",
			});
			return true;
		}),
	cleanUnusedVolumes: adminProcedure
		.use(requireSensitiveVerification)
		.input(apiServerSchema)
		.mutation(async ({ input, ctx }) => {
			await assertServerAccess(ctx.session, input?.serverId);
			await cleanupVolumes(input?.serverId);
			await audit(ctx, {
				action: "delete",
				resourceType: "settings",
				resourceName: "clean-unused-volumes",
			});
			return true;
		}),
	cleanStoppedContainers: adminProcedure
		.input(apiServerSchema)
		.mutation(async ({ input, ctx }) => {
			await assertServerAccess(ctx.session, input?.serverId);
			await cleanupContainers(input?.serverId);
			await audit(ctx, {
				action: "delete",
				resourceType: "settings",
				resourceName: "clean-stopped-containers",
			});
			return true;
		}),
	cleanDockerBuilder: adminProcedure
		.input(apiServerSchema)
		.mutation(async ({ input, ctx }) => {
			await assertServerAccess(ctx.session, input?.serverId);
			await cleanupBuilders(input?.serverId);
			await audit(ctx, {
				action: "delete",
				resourceType: "settings",
				resourceName: "clean-docker-builder",
			});
		}),
	cleanDockerPrune: adminProcedure
		.use(requireSensitiveVerification)
		.input(apiServerSchema)
		.mutation(async ({ input, ctx }) => {
			await assertServerAccess(ctx.session, input?.serverId);
			await cleanupSystem(input?.serverId);
			await cleanupBuilders(input?.serverId);
			await audit(ctx, {
				action: "delete",
				resourceType: "settings",
				resourceName: "clean-docker-prune",
			});
			return true;
		}),
	cleanAll: adminProcedure
		.use(requireSensitiveVerification)
		.input(apiServerSchema)
		.mutation(async ({ input, ctx }) => {
			await assertServerAccess(ctx.session, input?.serverId);
			// Execute cleanup in background and return immediately to avoid gateway timeouts
			const result = await cleanupAllBackground(input?.serverId);
			await audit(ctx, {
				action: "delete",
				resourceType: "settings",
				resourceName: "clean-all",
			});
			return result;
		}),
	getDockerDiskUsage: withPermission("docker", "read").query(async () => {
		if (IS_CLOUD) {
			return [];
		}
		return getDockerDiskUsage();
	}),
	saveSSHPrivateKey: adminProcedure
		.use(requireSensitiveVerification)
		.input(apiSaveSSHKey)
		.mutation(async ({ input, ctx }) => {
			if (IS_CLOUD) {
				return true;
			}
			await updateWebServerSettings({
				sshPrivateKey: input.sshPrivateKey,
			});
			await audit(ctx, {
				action: "update",
				resourceType: "settings",
				resourceName: "ssh-private-key",
			});
			return true;
		}),
	assignDomainServer: adminProcedure
		.input(apiAssignDomain)
		.mutation(async ({ input, ctx }) => {
			if (IS_CLOUD) {
				return true;
			}
			const currentSettings = await getWebServerSettings();
			const hostChanged =
				input.host.trim().toLowerCase() !==
				(currentSettings?.host ?? "").trim().toLowerCase();
			if (hostChanged && !(await isPanelPortPublished())) {
				throw new TRPCError({
					code: "PRECONDITION_FAILED",
					message:
						"Port 3000 is disabled, enable it before changing or removing the panel domain",
				});
			}
			const settings = await updateWebServerSettings({
				host: input.host,
				letsEncryptEmail: input.letsEncryptEmail,
				certificateType: input.certificateType,
				https: input.https,
			});

			if (!settings) {
				throw new TRPCError({
					code: "NOT_FOUND",
					message: "Web server settings not found",
				});
			}

			updateServerTraefik(settings, input.host);
			if (input.letsEncryptEmail) {
				updateLetsEncryptEmail(input.letsEncryptEmail);
			}

			await audit(ctx, {
				action: "update",
				resourceType: "settings",
				resourceName: "assign-domain-server",
			});
			return {
				...settings,
				certificateConflicts: await findShadowedHostsSafely(null, {
					host: input.host,
				}),
			};
		}),
	cleanSSHPrivateKey: adminProcedure
		.use(requireSensitiveVerification)
		.mutation(async ({ ctx }) => {
			if (IS_CLOUD) {
				return true;
			}
			await updateWebServerSettings({
				sshPrivateKey: null,
			});
			await audit(ctx, {
				action: "delete",
				resourceType: "settings",
				resourceName: "ssh-private-key",
			});
			return true;
		}),
	updateDockerCleanup: adminProcedure
		.input(apiUpdateDockerCleanup)
		.mutation(async ({ input, ctx }) => {
			if (input.serverId) {
				await updateServerById(input.serverId, {
					enableDockerCleanup: input.enableDockerCleanup,
				});

				const server = await findServerById(input.serverId);

				if (server.organizationId !== ctx.session?.activeOrganizationId) {
					throw new TRPCError({
						code: "UNAUTHORIZED",
						message: "You are not authorized to access this server",
					});
				}

				if (server.enableDockerCleanup) {
					const server = await findServerById(input.serverId);
					if (server.serverStatus === "inactive") {
						throw new TRPCError({
							code: "NOT_FOUND",
							message: "Server is inactive",
						});
					}
					if (IS_CLOUD) {
						await schedule({
							cronSchedule: CLEANUP_CRON_JOB,
							serverId: input.serverId,
							type: "server",
						});
					} else {
						scheduleJob(server.serverId, CLEANUP_CRON_JOB, async () => {
							console.log(
								`Docker Cleanup ${new Date().toLocaleString()}] Running...`,
							);

							await cleanupAll(server.serverId);

							await sendDockerCleanupNotifications(server.organizationId);
						});
					}
				} else {
					if (IS_CLOUD) {
						await removeJob({
							cronSchedule: CLEANUP_CRON_JOB,
							serverId: input.serverId,
							type: "server",
						});
					} else {
						const currentJob = scheduledJobs[server.serverId];
						currentJob?.cancel();
					}
				}
			} else if (!IS_CLOUD) {
				const settingsUpdated = await updateWebServerSettings({
					enableDockerCleanup: input.enableDockerCleanup,
				});

				if (settingsUpdated?.enableDockerCleanup) {
					scheduleJob("docker-cleanup", CLEANUP_CRON_JOB, async () => {
						console.log(
							`Docker Cleanup ${new Date().toLocaleString()}] Running...`,
						);

						await cleanupAll();

						await sendDockerCleanupNotifications(
							ctx.session.activeOrganizationId,
						);
					});
				} else {
					const currentJob = scheduledJobs["docker-cleanup"];
					currentJob?.cancel();
				}
			}

			await audit(ctx, {
				action: "update",
				resourceType: "settings",
				resourceName: "docker-cleanup",
			});
			return true;
		}),

	updateRemoteServersOnly: enterpriseProcedure
		.input(z.object({ remoteServersOnly: z.boolean() }))
		.mutation(async ({ input, ctx }) => {
			if (IS_CLOUD) {
				throw new TRPCError({
					code: "BAD_REQUEST",
					message: "This feature is only available for self-hosted instances",
				});
			}

			await updateWebServerSettings({
				remoteServersOnly: input.remoteServersOnly,
			});

			await audit(ctx, {
				action: "update",
				resourceType: "settings",
				resourceName: "remote-servers-only",
			});
			return true;
		}),

	updateS3EnvAuth: instanceOwnerProcedure
		.use(requireSensitiveVerification)
		.input(z.object({ enabled: z.boolean() }))
		.mutation(async ({ input, ctx }) => {
			if (input.enabled && ctx.user.role !== "owner") {
				throw new TRPCError({
					code: "FORBIDDEN",
					message: "You must be the owner of the active organization",
				});
			}
			await updateWebServerSettings({
				s3EnvAuthOrganizationId: input.enabled
					? ctx.session.activeOrganizationId
					: null,
			});

			await audit(ctx, {
				action: "update",
				resourceType: "settings",
				resourceName: "s3-env-auth",
			});
			return true;
		}),

	updateBuildsConcurrency: adminProcedure
		.input(apiUpdateWebServerBuildsConcurrency)
		.mutation(async ({ input, ctx }) => {
			if (IS_CLOUD) {
				throw new TRPCError({
					code: "BAD_REQUEST",
					message: "This feature is only available for self-hosted instances",
				});
			}

			await updateWebServerSettings({
				buildsConcurrency: input.buildsConcurrency,
			});

			await audit(ctx, {
				action: "update",
				resourceType: "settings",
				resourceName: "builds-concurrency",
			});
			return true;
		}),

	updateEnforceSSO: enterpriseProcedure
		.use(requireSensitiveVerification)
		.input(z.object({ enforceSSO: z.boolean() }))
		.mutation(async ({ input, ctx }) => {
			if (IS_CLOUD) {
				throw new TRPCError({
					code: "BAD_REQUEST",
					message: "This feature is only available for self-hosted instances",
				});
			}

			await updateWebServerSettings({
				enforceSSO: input.enforceSSO,
			});

			await audit(ctx, {
				action: "update",
				resourceType: "settings",
				resourceName: "enforce-sso",
			});
			return true;
		}),

	readTraefikConfig: adminProcedure.query(() => {
		if (IS_CLOUD) {
			return true;
		}
		const traefikConfig = readMainConfig();
		return traefikConfig;
	}),

	updateTraefikConfig: adminProcedure
		.input(apiTraefikConfig)
		.mutation(async ({ input, ctx }) => {
			if (IS_CLOUD) {
				return true;
			}
			writeMainConfig(input.traefikConfig);
			await audit(ctx, {
				action: "update",
				resourceType: "settings",
				resourceName: "traefik-config",
			});
			return true;
		}),

	readWebServerTraefikConfig: adminProcedure.query(() => {
		if (IS_CLOUD) {
			return true;
		}
		const traefikConfig = readConfig("dokploy");
		return traefikConfig;
	}),
	updateWebServerTraefikConfig: adminProcedure
		.input(apiTraefikConfig)
		.mutation(async ({ input, ctx }) => {
			if (IS_CLOUD) {
				return true;
			}
			writeConfig("dokploy", input.traefikConfig);
			await audit(ctx, {
				action: "update",
				resourceType: "settings",
				resourceName: "web-server-traefik-config",
			});
			return true;
		}),

	readMiddlewareTraefikConfig: adminProcedure.query(() => {
		if (IS_CLOUD) {
			return true;
		}
		const traefikConfig = readConfig("middlewares");
		return traefikConfig;
	}),

	updateMiddlewareTraefikConfig: adminProcedure
		.input(apiTraefikConfig)
		.mutation(async ({ input, ctx }) => {
			if (IS_CLOUD) {
				return true;
			}
			writeConfig("middlewares", input.traefikConfig);
			await audit(ctx, {
				action: "update",
				resourceType: "settings",
				resourceName: "middleware-traefik-config",
			});
			return true;
		}),
	getUpdateData: protectedProcedure.mutation(async () => {
		if (IS_CLOUD || IS_DEMO) {
			return DEFAULT_UPDATE_DATA;
		}

		return await getUpdateData(packageInfo.version);
	}),
	pullUpdateImage: adminProcedure
		.meta({
			openapi: {
				path: "/settings/pull-update-image",
				method: "POST",
				override: true,
				enabled: false,
			},
		})
		.subscription(async function* ({ signal }) {
			if (IS_CLOUD) {
				yield { type: "done" as const };
				return;
			}

			const resourceType = await getDockerResourceType("dokploy");
			if (resourceType !== "service") {
				yield {
					type: "error" as const,
					message:
						"Dokploy is not running as a Docker service, so in-panel updates are unavailable here. Update manually instead.",
				};
				return;
			}

			const data = await getUpdateData(packageInfo.version);
			if (!data.updateAvailable || !data.latestVersion) {
				yield {
					type: "error" as const,
					message: "No update available.",
				};
				return;
			}

			let latest = null as ImagePullProgress | null;
			let finished = false;
			let failure = null as string | null;

			pullDokployImage(data.latestVersion, (progress) => {
				latest = progress;
			})
				.catch((error) => {
					failure = error instanceof Error ? error.message : String(error);
				})
				.finally(() => {
					finished = true;
				});

			while (!finished) {
				if (signal?.aborted) return;
				if (latest) {
					yield { type: "progress" as const, progress: latest };
					latest = null;
				}
				await new Promise((r) => setTimeout(r, 300));
			}

			if (failure) {
				yield { type: "error" as const, message: failure };
				return;
			}
			yield { type: "done" as const, version: data.latestVersion };
		}),
	updateServer: adminProcedure.mutation(async ({ ctx }) => {
		if (IS_CLOUD) {
			return true;
		}

		const resourceType = await getDockerResourceType("dokploy");
		if (resourceType !== "service") {
			throw new TRPCError({
				code: "BAD_REQUEST",
				message:
					"Dokploy is not running as a Docker service, so in-panel updates are unavailable here. Update manually instead.",
			});
		}

		const data = await getUpdateData(packageInfo.version);
		if (data.updateAvailable) {
			void spawnAsync("docker", [
				"service",
				"update",
				"--force",
				"--image",
				`dokploy/dokploy:${data.latestVersion}`,
				"dokploy",
			]);
			await audit(ctx, {
				action: "update",
				resourceType: "settings",
				resourceName: "dokploy-version",
			});
		}

		return true;
	}),

	getDokployVersion: protectedProcedure.query(() => {
		return packageInfo.version;
	}),
	getReleaseTag: protectedProcedure.query(() => {
		return getDokployImageTag();
	}),
	readDirectories: protectedProcedure
		.input(apiServerSchema)
		.query(async ({ ctx, input }) => {
			await assertServerAccess(ctx.session, input?.serverId);
			try {
				await checkPermission(ctx, { traefikFiles: ["read"] });
				if (input?.serverId) {
					const server = await findServerById(input.serverId);
					if (server.organizationId !== ctx.session?.activeOrganizationId) {
						throw new TRPCError({ code: "UNAUTHORIZED" });
					}
				}
				const { MAIN_TRAEFIK_PATH } = paths(!!input?.serverId);
				const result = await readDirectory(MAIN_TRAEFIK_PATH, input?.serverId);
				return result || [];
			} catch (error) {
				throw error;
			}
		}),

	updateTraefikFile: protectedProcedure
		.input(apiModifyTraefikConfig)
		.mutation(async ({ input, ctx }) => {
			await assertServerAccess(ctx.session, input?.serverId);
			await checkPermission(ctx, { traefikFiles: ["write"] });
			if (input.serverId) {
				const server = await findServerById(input.serverId);
				if (server.organizationId !== ctx.session?.activeOrganizationId) {
					throw new TRPCError({ code: "UNAUTHORIZED" });
				}
			}
			const safePath = resolveTraefikFilePath(input.path, input?.serverId);
			await writeTraefikConfigInPath(
				safePath,
				input.traefikConfig,
				input?.serverId,
			);
			await audit(ctx, {
				action: "update",
				resourceType: "settings",
				resourceName: "traefik-file",
			});
			return true;
		}),

	readTraefikFile: protectedProcedure
		.input(apiReadTraefikConfig)
		.query(async ({ input, ctx }) => {
			await assertServerAccess(ctx.session, input?.serverId);
			await checkPermission(ctx, { traefikFiles: ["read"] });

			if (input.serverId) {
				const server = await findServerById(input.serverId);

				if (server.organizationId !== ctx.session?.activeOrganizationId) {
					throw new TRPCError({ code: "UNAUTHORIZED" });
				}
			}

			const safePath = resolveTraefikFilePath(input.path, input.serverId);
			return readConfigInPath(safePath, input.serverId);
		}),
	getIp: protectedProcedure.query(async () => {
		if (IS_CLOUD) {
			return "";
		}
		const settings = await getWebServerSettings();
		return settings?.serverIp || "";
	}),
	updateServerIp: adminProcedure
		.input(
			z.object({
				serverIp: z.string(),
			}),
		)
		.mutation(async ({ input, ctx }) => {
			if (IS_CLOUD) {
				return true;
			}
			const settings = await updateWebServerSettings({
				serverIp: input.serverIp,
			});
			await audit(ctx, {
				action: "update",
				resourceType: "settings",
				resourceName: "server-ip",
			});
			return settings;
		}),

	getOpenApiDocument: protectedProcedure.query(
		async ({ ctx }): Promise<unknown> => {
			const protocol = ctx.req.headers["x-forwarded-proto"];
			const url = `${protocol}://${ctx.req.headers.host}/api`;
			const { generateOpenApiDocument } = await import("@dokploy/trpc-openapi");
			const openApiDocument = generateOpenApiDocument(appRouter, {
				title: "tRPC OpenAPI",
				version: packageInfo.version,
				baseUrl: url,
				docsUrl: `${url}/settings.getOpenApiDocument`,
				tags: [
					"admin",
					"docker",
					"compose",
					"registry",
					"cluster",
					"user",
					"domain",
					"destination",
					"backup",
					"deployment",
					"mounts",
					"certificates",
					"settings",
					"security",
					"redirects",
					"port",
					"project",
					"application",
					"mysql",
					"postgres",
					"redis",
					"mongo",
					"libsql",
					"mariadb",
					"sshRouter",
					"gitProvider",
					"bitbucket",
					"ai",
					"github",
					"gitlab",
					"gitea",
					"azureDevops",
					"tag",
					"patch",
					"server",
					"volumeBackups",
					"environment",
					"auditLog",
					"customRole",
					"whitelabeling",
					"sso",
					"licenseKey",
					"organization",
					"previewDeployment",
					"sandbox",
				],
			});

			openApiDocument.info = {
				title: "Dokploy API",
				description: "Endpoints for dokploy",
				version: packageInfo.version,
			};

			// Add security schemes configuration
			openApiDocument.components = {
				...openApiDocument.components,
				securitySchemes: {
					apiKey: {
						type: "apiKey",
						in: "header",
						name: "x-api-key",
						description: "API key authentication",
					},
				},
			};

			// Apply security globally to all endpoints
			openApiDocument.security = [
				{
					apiKey: [],
				},
			];
			return openApiDocument;
		},
	),
	readTraefikEnv: adminProcedure
		.input(apiServerSchema)
		.query(async ({ input, ctx }) => {
			await assertServerAccess(ctx.session, input?.serverId);
			const envVars = await readEnvironmentVariables(
				"dokploy-traefik",
				input?.serverId,
			);
			return envVars;
		}),

	writeTraefikEnv: adminProcedure
		.input(z.object({ env: z.string(), serverId: z.string().optional() }))
		.mutation(async ({ input, ctx }) => {
			await assertServerAccess(ctx.session, input?.serverId);
			const envs = prepareEnvironmentVariables(input.env);
			const ports = await readPorts("dokploy-traefik", input?.serverId);

			// Run in background so the request returns immediately; client polls /api/health.
			void writeTraefikSetup({
				env: envs,
				additionalPorts: ports,
				serverId: input.serverId,
			}).catch((err) => {
				console.error("writeTraefikEnv background writeTraefikSetup:", err);
			});
			await audit(ctx, {
				action: "update",
				resourceType: "settings",
				resourceName: "traefik-env",
			});
			return true;
		}),
	getPanelPortStatus: adminProcedure.query(async ({ ctx }) => {
		if (IS_CLOUD) {
			return null;
		}
		const settings = await getWebServerSettings();
		return {
			enabled: await isPanelPortPublished(),
			panelHost: settings?.host ?? null,
			accessedViaPanelHost: isRequestFromPanelHost(
				ctx.req.headers.host,
				settings?.host,
			),
			recoveryCommand: PANEL_PORT_RECOVERY_COMMAND,
		};
	}),
	togglePanelPort: adminProcedure
		.input(z.object({ enable: z.boolean() }))
		.mutation(async ({ input, ctx }) => {
			if (IS_CLOUD) {
				throw new TRPCError({ code: "UNAUTHORIZED" });
			}
			if (!input.enable) {
				const settings = await getWebServerSettings();
				if (!settings?.host) {
					throw new TRPCError({
						code: "PRECONDITION_FAILED",
						message:
							"Configure a domain for the Dokploy panel before disabling port 3000",
					});
				}
				if (!isRequestFromPanelHost(ctx.req.headers.host, settings.host)) {
					throw new TRPCError({
						code: "PRECONDITION_FAILED",
						message: `Access the panel through ${settings.host} to disable port 3000`,
					});
				}
			}
			await togglePanelPort(input.enable);
			await audit(ctx, {
				action: "update",
				resourceType: "settings",
				resourceName: input.enable ? "enable-panel-port" : "disable-panel-port",
			});
			return true;
		}),
	haveTraefikDashboardPortEnabled: adminProcedure
		.input(apiServerSchema)
		.query(async ({ input, ctx }) => {
			await assertServerAccess(ctx.session, input?.serverId);
			const ports = await readPorts("dokploy-traefik", input?.serverId);
			return ports.some((port) => port.targetPort === 8080);
		}),

	readStatsLogs: adminProcedure
		.meta({
			openapi: {
				path: "/read-stats-logs",
				method: "POST",
				override: true,
				enabled: false,
			},
		})
		.input(apiReadStatsLogs)
		.query(async ({ input }) => {
			if (IS_CLOUD) {
				return {
					data: [],
					totalCount: 0,
				};
			}
			const rawConfig = await readMonitoringConfig(input.dateRange);

			const parsedConfig = parseRawConfig(
				rawConfig as string,
				input.page,
				input.sort,
				input.search,
				input.status,
				input.dateRange,
			);

			return parsedConfig;
		}),
	readStats: adminProcedure
		.meta({
			openapi: {
				path: "/read-stats",
				method: "POST",
				override: true,
				enabled: false,
			},
		})
		.input(
			z
				.object({
					dateRange: z
						.object({
							start: z.string().optional(),
							end: z.string().optional(),
						})
						.optional(),
				})
				.optional(),
		)
		.query(async ({ input }) => {
			if (IS_CLOUD) {
				return [];
			}
			const rawConfig = await readMonitoringConfig(input?.dateRange);
			const processedLogs = processLogs(rawConfig as string, input?.dateRange);
			return processedLogs || [];
		}),
	haveActivateRequests: protectedProcedure.query(async () => {
		if (IS_CLOUD) {
			return true;
		}
		const config = readMainConfig();

		if (!config) return false;
		const parsedConfig = parse(config) as {
			accessLog?: {
				filePath: string;
			};
		};

		return !!parsedConfig?.accessLog?.filePath;
	}),
	toggleRequests: adminProcedure
		.input(
			z.object({
				enable: z.boolean(),
			}),
		)
		.mutation(async ({ input, ctx }) => {
			if (IS_CLOUD) {
				return true;
			}
			const mainConfig = readMainConfig();
			if (!mainConfig) return false;

			const currentConfig = parse(mainConfig) as {
				accessLog?: {
					filePath: string;
				};
			};

			if (input.enable) {
				const config = {
					accessLog: {
						filePath: "/etc/dokploy/traefik/dynamic/access.log",
						format: "json",
						bufferingSize: 100,
					},
				};
				currentConfig.accessLog = config.accessLog;
			} else {
				currentConfig.accessLog = undefined;
			}

			writeMainConfig(stringify(currentConfig));
			await audit(ctx, {
				action: "update",
				resourceType: "settings",
				resourceName: "toggle-requests",
			});
			return true;
		}),
	isCloud: publicProcedure.query(async () => {
		return IS_CLOUD;
	}),
	demo: publicProcedure.query(() => {
		if (!IS_DEMO) return null;
		return {
			email: process.env.DEMO_EMAIL ?? "",
			password: process.env.DEMO_PASSWORD ?? "",
		};
	}),
	isAdminPresent: publicProcedure.query(async () => {
		return await isAdminPresent();
	}),
	getPostHogConfig: publicProcedure.query(() => {
		const key = getPostHogKey();
		return key ? { key, host: POSTHOG_HOST } : null;
	}),
	isUserSubscribed: protectedProcedure.query(async ({ ctx }) => {
		const haveServers = await db.query.server.findMany({
			where: eq(server.organizationId, ctx.session?.activeOrganizationId || ""),
		});
		const haveProjects = await db.query.projects.findMany({
			where: eq(
				projects.organizationId,
				ctx.session?.activeOrganizationId || "",
			),
		});
		return haveServers.length > 0 || haveProjects.length > 0;
	}),
	health: publicProcedure.query(async () => {
		try {
			await db.execute(sql`SELECT 1`);
			return { status: "ok" };
		} catch (error) {
			console.error("Database connection error:", error);
			throw error;
		}
	}),
	checkInfrastructureHealth: adminProcedure.query(async () => {
		if (IS_CLOUD) {
			return {
				postgres: { status: "healthy" as const },
				traefik: { status: "healthy" as const },
			};
		}

		const [postgres, traefik] = await Promise.all([
			checkPostgresHealth(),
			checkTraefikHealth(),
		]);

		return { postgres, traefik };
	}),
	setupGPU: adminProcedure
		.input(
			z.object({
				serverId: z.string().optional(),
			}),
		)
		.mutation(async ({ input, ctx }) => {
			if (IS_CLOUD && !input?.serverId) {
				throw new Error("Select a server to enable the GPU Setup");
			}
			await assertServerAccess(ctx.session, input?.serverId);

			try {
				const result = await setupGPUSupport(input.serverId);
				await audit(ctx, {
					action: "update",
					resourceType: "settings",
					resourceName: "setup-gpu",
				});
				return { success: true, ...result };
			} catch (error) {
				console.error("GPU Setup Error:", error);
				throw error;
			}
		}),
	installGPUContainerToolkit: adminProcedure
		.input(
			z.object({
				serverId: z.string().optional(),
			}),
		)
		.mutation(async ({ input, ctx }) => {
			if (IS_CLOUD && !input?.serverId) {
				throw new Error(
					"Select a server to install the NVIDIA Container Toolkit",
				);
			}
			await assertServerAccess(ctx.session, input?.serverId);

			try {
				const result = await installGPUContainerToolkit(input.serverId);
				await audit(ctx, {
					action: "update",
					resourceType: "settings",
					resourceName: "install-gpu-container-toolkit",
				});
				return result;
			} catch (error) {
				console.error("GPU Container Toolkit Install Error:", error);
				throw error;
			}
		}),
	checkGPUContainerToolkitUpdate: adminProcedure
		.input(
			z.object({
				serverId: z.string().optional(),
			}),
		)
		.query(async ({ input, ctx }) => {
			if (IS_CLOUD && !input?.serverId) {
				return {
					supported: false,
					updateAvailable: false,
					reason:
						"Select a server to check for NVIDIA Container Toolkit updates.",
				};
			}
			await assertServerAccess(ctx.session, input?.serverId);
			return checkGPUContainerToolkitUpdate(input?.serverId);
		}),
	updateGPUContainerToolkit: adminProcedure
		.input(
			z.object({
				serverId: z.string().optional(),
			}),
		)
		.mutation(async ({ input, ctx }) => {
			if (IS_CLOUD && !input?.serverId) {
				throw new Error(
					"Select a server to update the NVIDIA Container Toolkit",
				);
			}
			await assertServerAccess(ctx.session, input?.serverId);
			try {
				const result = await updateGPUContainerToolkit(input?.serverId);
				await audit(ctx, {
					action: "update",
					resourceType: "settings",
					resourceName: "update-gpu-container-toolkit",
				});
				return result;
			} catch (error) {
				console.error("GPU Container Toolkit Update Error:", error);
				throw error;
			}
		}),
	checkGPUStatus: adminProcedure
		.input(
			z.object({
				serverId: z.string().optional(),
			}),
		)
		.query(async ({ input, ctx }) => {
			if (IS_CLOUD && !input?.serverId) {
				return {
					driverInstalled: false,
					driverVersion: undefined,
					gpuModel: undefined,
					runtimeInstalled: false,
					runtimeConfigured: false,
					toolkitInstall: {
						supported: false,
						reason: "Select a server to install the NVIDIA Container Toolkit.",
					},
					cudaSupport: undefined,
					cudaVersion: undefined,
					memoryInfo: undefined,
					availableGPUs: 0,
					gpus: [],
					swarmEnabled: false,
					gpuResources: 0,
					gpuSchedulingMode: "none" as const,
					errors: [],
				};
			}
			await assertServerAccess(ctx.session, input?.serverId);

			try {
				return await checkGPUStatus(input.serverId || "");
			} catch (error) {
				const message =
					error instanceof Error ? error.message : "Failed to check GPU status";
				throw new TRPCError({
					code: "BAD_REQUEST",
					message,
				});
			}
		}),
	listGPUConfigBackups: adminProcedure
		.input(
			z.object({
				serverId: z.string().optional(),
			}),
		)
		.query(async ({ input, ctx }) => {
			if (IS_CLOUD && !input?.serverId) {
				return [];
			}
			await assertServerAccess(ctx.session, input?.serverId);
			return listGPUConfigBackups(input?.serverId);
		}),
	restoreGPUConfig: adminProcedure
		.input(
			z.object({
				serverId: z.string().optional(),
				backupDirectory: z.string().min(1),
			}),
		)
		.mutation(async ({ input, ctx }) => {
			if (IS_CLOUD && !input.serverId) {
				throw new Error("Select a server to restore the GPU configuration");
			}
			await assertServerAccess(ctx.session, input.serverId);
			const result = await restoreGPUSupport(
				input.serverId,
				input.backupDirectory,
			);
			await audit(ctx, {
				action: "update",
				resourceType: "settings",
				resourceName: "restore-gpu-config",
			});
			return result;
		}),
	updateTraefikPorts: adminProcedure
		.input(
			z.object({
				serverId: z.string().optional(),
				additionalPorts: z.array(
					z.object({
						targetPort: z.number(),
						publishedPort: z.number(),
						protocol: z.enum(["tcp", "udp", "sctp"]),
					}),
				),
			}),
		)
		.mutation(async ({ input, ctx }) => {
			await assertServerAccess(ctx.session, input?.serverId);
			try {
				if (IS_CLOUD && !input.serverId) {
					throw new TRPCError({
						code: "UNAUTHORIZED",
						message: "Please set a serverId to update Traefik ports",
					});
				}
				const env = await readEnvironmentVariables(
					"dokploy-traefik",
					input?.serverId,
				);

				for (const port of input.additionalPorts) {
					const portCheck = await checkPortInUse(
						port.publishedPort,
						input.serverId,
					);
					if (portCheck.isInUse) {
						throw new TRPCError({
							code: "CONFLICT",
							message: `Port ${port.targetPort} is already in use by ${portCheck.conflictingContainer}`,
						});
					}
				}
				const preparedEnv = prepareEnvironmentVariables(env);

				// Run in background so the request returns immediately; client polls /api/health.
				void writeTraefikSetup({
					env: preparedEnv,
					additionalPorts: input.additionalPorts,
					serverId: input.serverId,
				}).catch((err) => {
					console.error(
						"updateTraefikPorts background writeTraefikSetup:",
						err,
					);
				});
				await audit(ctx, {
					action: "update",
					resourceType: "settings",
					resourceName: "traefik-ports",
				});
				return true;
			} catch (error) {
				throw new TRPCError({
					code: "BAD_REQUEST",
					message:
						error instanceof Error
							? error.message
							: "Error updating Traefik ports",
					cause: error,
				});
			}
		}),
	getTraefikPorts: adminProcedure
		.input(apiServerSchema)
		.query(async ({ input, ctx }) => {
			await assertServerAccess(ctx.session, input?.serverId);
			const ports = await readPorts("dokploy-traefik", input?.serverId);
			return ports;
		}),
	getTraefikOverview: adminProcedure
		.input(apiServerSchema)
		.query(async ({ input, ctx }) => {
			await assertServerAccess(ctx.session, input?.serverId);
			const key = input?.serverId ?? "local";
			const overview = await getTraefikOverview(input?.serverId);
			return {
				...overview,
				isUpdating: traefikUpdateLocks.has(key),
				lastUpdateError: traefikUpdateErrors.get(key) ?? null,
			};
		}),
	updateTraefik: adminProcedure
		.input(apiServerSchema)
		.mutation(async ({ input, ctx }) => {
			const serverId = input?.serverId;
			await assertServerAccess(ctx.session, serverId);

			const lockKey = serverId ?? "local";
			if (traefikUpdateLocks.has(lockKey)) {
				throw new TRPCError({
					code: "CONFLICT",
					message: "A Traefik update is already running on this server",
				});
			}
			const lock = Symbol(lockKey);
			traefikUpdateLocks.set(lockKey, lock);
			traefikUpdateErrors.delete(lockKey);
			// The lock can expire mid-update; never touch a newer update's lock.
			const ownsKey = () => {
				const holder = traefikUpdateLocks.get(lockKey);
				return holder === undefined || holder === lock;
			};
			const release = () => {
				if (traefikUpdateLocks.get(lockKey) === lock) {
					traefikUpdateLocks.delete(lockKey);
				}
			};

			let recreate: Promise<void>;
			try {
				const overview = await getTraefikOverview(serverId);
				if (overview.versionStatus !== "outdated") {
					throw new TRPCError({
						code: "BAD_REQUEST",
						message: `Traefik is not older than the recommended version v${overview.recommendedVersion}`,
					});
				}
				// A stopped container reports no published ports, so they would be lost.
				if (overview.state !== "running") {
					throw new TRPCError({
						code: "BAD_REQUEST",
						message:
							"Traefik is not running. Start it with Reload, then update it.",
					});
				}
				// Not re-parsed as dotenv, which would cut values at "#".
				const env = await readEnvironmentVariableList(
					"dokploy-traefik",
					serverId,
				);
				const ports = await readPorts("dokploy-traefik", serverId);

				try {
					await pullTraefikImage(serverId);
				} catch (error) {
					throw new TRPCError({
						code: "BAD_REQUEST",
						message: `Failed to pull Traefik v${overview.recommendedVersion}: ${error instanceof Error ? error.message : error}`,
						cause: error,
					});
				}

				recreate = writeTraefikSetup({
					env,
					additionalPorts: ports,
					serverId,
				});
			} catch (error) {
				release();
				throw error;
			}

			// Expires in case a Docker call hangs.
			const lockTimer = setTimeout(release, 5 * 60_000);
			void recreate
				.catch((err) => {
					if (ownsKey()) {
						traefikUpdateErrors.set(
							lockKey,
							err instanceof Error ? err.message : String(err),
						);
					}
					console.error("updateTraefik background recreate:", err);
				})
				.finally(() => {
					clearTimeout(lockTimer);
					release();
				});
			await audit(ctx, {
				action: "update",
				resourceType: "settings",
				resourceName: "traefik-version",
			});
			return true;
		}),
	updateLogCleanup: adminProcedure
		.input(
			z.object({
				cronExpression: cronExpressionSchema.or(z.literal("")).nullable(),
			}),
		)
		.mutation(async ({ input, ctx }) => {
			if (IS_CLOUD) {
				return true;
			}
			let result: boolean;
			if (input.cronExpression) {
				result = await startLogCleanup(input.cronExpression);
			} else {
				result = await stopLogCleanup();
			}
			await audit(ctx, {
				action: "update",
				resourceType: "settings",
				resourceName: "log-cleanup",
			});
			return result;
		}),

	getLogCleanupStatus: protectedProcedure.query(async () => {
		return getLogCleanupStatus();
	}),

	getDokployCloudIps: adminProcedure.query(async () => {
		if (!IS_CLOUD) {
			return [];
		}
		const ips = process.env.DOKPLOY_CLOUD_IPS?.split(",");
		return ips;
	}),
});
