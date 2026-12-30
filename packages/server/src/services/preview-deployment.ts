import { db } from "@dokploy/server/db";
import {
	type apiCreatePreviewDeployment,
	applications,
	deployments,
	organization,
	previewDeployments,
} from "@dokploy/server/db/schema";
import { TRPCError } from "@trpc/server";
import { and, desc, eq, isNull } from "drizzle-orm";
import { quote } from "shell-quote";
import type { z } from "zod";
import { generatePassword } from "../templates";
import { removeDirectoryCode } from "../utils/filesystem/directory";
import { execAsync, execAsyncRemote } from "../utils/process/execAsync";
import { getRemoteDocker } from "../utils/servers/remote-docker";
import { removeTraefikConfig } from "../utils/traefik/application";
import { manageDomain, removeDomain } from "../utils/traefik/domain";
import { removeForwardAuthMiddleware } from "../utils/traefik/forward-auth";
import { findApplicationById } from "./application";
import { removeDeploymentsByPreviewDeploymentId } from "./deployment";
import { createDomain, findDomainById, updateDomainById } from "./domain";
import { commentPreviewStatus } from "./github";
import { getWebServerSettings } from "./web-server-settings";

export type PreviewDeployment = typeof previewDeployments.$inferSelect;

const lookupPreviewDeployment = (previewDeploymentId: string) =>
	db.query.previewDeployments.findFirst({
		where: eq(previewDeployments.previewDeploymentId, previewDeploymentId),
		with: {
			domain: true,
			application: {
				columns: {
					applicationId: true,
					serverId: true,
					buildServerId: true,
				},
			},
		},
	});

export const findPreviewDeploymentById = async (
	previewDeploymentId: string,
) => {
	const application = await lookupPreviewDeployment(previewDeploymentId);
	if (!application) {
		throw new TRPCError({
			code: "NOT_FOUND",
			message: "Preview Deployment not found",
		});
	}
	return application;
};

type PreviewTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

export const withPreviewDeploymentLock = <T>(
	previewDeploymentId: string,
	run: (tx: PreviewTransaction) => Promise<T>,
) =>
	db.transaction(async (tx) => {
		const [preview] = await tx
			.select({ id: previewDeployments.previewDeploymentId })
			.from(previewDeployments)
			.where(eq(previewDeployments.previewDeploymentId, previewDeploymentId))
			.for("no key update");
		if (preview) {
			return run(tx);
		}
	});

const removePreviewVolumes = async (
	appName: string,
	serverId: string | null,
) => {
	// Swarm stops the containers after the service is gone, and a volume can't be removed while one still uses it.
	const command = `
		for i in $(seq 1 20); do
			volumes=$(docker volume ls -q --filter name=${quote([`^${appName}-`])});
			[ -z "$volumes" ] && exit 0;
			docker volume rm $volumes >/dev/null 2>&1 && exit 0;
			sleep 3;
		done;
		echo "Volumes still in use: $volumes" >&2;
		exit 1;
	`;
	await (serverId ? execAsyncRemote(serverId, command) : execAsync(command));
};

export const removePreviewDeployment = async (previewDeploymentId: string) => {
	try {
		const preview = await lookupPreviewDeployment(previewDeploymentId);
		if (!preview) return;

		const application = await findApplicationById(preview.applicationId);
		application.appName = preview.appName;
		const docker = await getRemoteDocker(application.serverId);

		const removed = await withPreviewDeploymentLock(
			previewDeploymentId,
			async (tx) => {
				try {
					await docker.getService(preview.appName).remove();
				} catch (error) {
					if (
						typeof error !== "object" ||
						error === null ||
						!("statusCode" in error) ||
						error.statusCode !== 404
					) {
						throw error;
					}
				}

				await tx
					.delete(previewDeployments)
					.where(
						eq(previewDeployments.previewDeploymentId, previewDeploymentId),
					);
				return true;
			},
		);
		if (!removed) return;

		const cleanupOperations = [
			() =>
				removeDeploymentsByPreviewDeploymentId(preview, application.serverId),
			() => removeDirectoryCode(application.appName, application.serverId),
			async () => {
				if (preview.domain) {
					await removeDomain(application, preview.domain.uniqueConfigKey);
				}
			},
			() => removeTraefikConfig(application.appName, application.serverId),
			async () => {
				if (application.buildServerId) {
					await removeDeploymentsByPreviewDeploymentId(
						preview,
						application.buildServerId,
					);
				}
			},
			async () => {
				if (application.buildServerId) {
					await removeDirectoryCode(
						application.appName,
						application.buildServerId,
					);
				}
			},
		];
		for (const operation of cleanupOperations) {
			try {
				await operation();
			} catch (error) {
				console.error(error);
			}
		}
		removePreviewVolumes(preview.appName, application.serverId).catch(
			console.error,
		);
		return preview;
	} catch (error) {
		const message =
			error instanceof Error
				? error.message
				: "Error deleting this preview deployment";
		throw new TRPCError({
			code: "BAD_REQUEST",
			message,
		});
	}
};
export const updatePreviewDeployment = async (
	previewDeploymentId: string,
	previewDeploymentData: Partial<PreviewDeployment>,
) => {
	const application = await db
		.update(previewDeployments)
		.set({
			...previewDeploymentData,
		})
		.where(eq(previewDeployments.previewDeploymentId, previewDeploymentId))
		.returning();

	return application;
};

export const findPreviewDeploymentsByApplicationId = async (
	applicationId: string,
) => {
	const deploymentsList = await db.query.previewDeployments.findMany({
		where: eq(previewDeployments.applicationId, applicationId),
		orderBy: desc(previewDeployments.createdAt),
		with: {
			deployments: {
				orderBy: desc(deployments.createdAt),
			},
			domain: true,
		},
	});
	return deploymentsList;
};

const previewBeingCreated = () =>
	new TRPCError({
		code: "CONFLICT",
		message: "This preview is already being created",
	});

export const createPreviewDeployment = async (
	input: Pick<
		typeof previewDeployments.$inferInsert,
		| "applicationId"
		| "branch"
		| "imageTag"
		| "pullRequestId"
		| "pullRequestNumber"
		| "pullRequestTitle"
		| "pullRequestURL"
	>,
) => {
	const application = await findApplicationById(input.applicationId);
	// Swarm service names and DNS labels stop at 63 characters, and sslip.io domains append the server IP.
	const appName = `preview-${application.appName.slice(0, 32)}-${generatePassword(6)}`;

	const org = await db.query.organization.findFirst({
		where: eq(organization.id, application.environment.project.organizationId),
	});
	const generateDomain = await generateWildcardDomain(
		application.previewWildcard || "*.sslip.io",
		appName,
		application.server?.ipAddress || "",
		org?.ownerId || "",
	);

	const previewDeployment = await db.transaction(async (tx) => {
		// Locking the application keeps simultaneous requests from all passing the limit check.
		await tx
			.select({ id: applications.applicationId })
			.from(applications)
			.where(eq(applications.applicationId, input.applicationId))
			.for("no key update");
		const limit = application.previewLimit ?? 3;
		const total = await tx.$count(
			previewDeployments,
			eq(previewDeployments.applicationId, input.applicationId),
		);
		if (total >= limit) {
			throw new TRPCError({
				code: "PRECONDITION_FAILED",
				message: `This application reached its limit of ${limit} previews`,
			});
		}
		const [created] = await tx
			.insert(previewDeployments)
			.values({ ...input, appName })
			.onConflictDoNothing()
			.returning();
		return created;
	});

	if (!previewDeployment) throw previewBeingCreated();

	try {
		const newDomain = await createDomain({
			host: generateDomain,
			path: application.previewPath,
			port: application.previewPort,
			https: application.previewHttps,
			certificateType: application.previewCertificateType,
			customCertResolver: application.previewCustomCertResolver,
			domainType: "preview",
			previewDeploymentId: previewDeployment.previewDeploymentId,
			forwardAuthEnabled: application.previewForwardAuthEnabled,
		});

		const sourceAppName = application.appName;
		application.appName = appName;

		await manageDomain(application, newDomain, sourceAppName);

		await db
			.update(previewDeployments)
			.set({
				domainId: newDomain.domainId,
			})
			.where(
				eq(
					previewDeployments.previewDeploymentId,
					previewDeployment.previewDeploymentId,
				),
			);

		// The SSO toggle and allowlist skip previews without a linked domain, so catch a change made while this one was being created.
		const current = await db.query.applications.findFirst({
			where: eq(applications.applicationId, input.applicationId),
			columns: {
				previewForwardAuthEnabled: true,
				ssoAllowedEmails: true,
				ssoAllowedGroups: true,
				ssoAllowedEmailDomains: true,
			},
		});
		if (current) {
			const allowlistChanged = (
				[
					"ssoAllowedEmails",
					"ssoAllowedGroups",
					"ssoAllowedEmailDomains",
				] as const
			).some(
				(key) =>
					JSON.stringify(current[key]) !== JSON.stringify(application[key]),
			);
			Object.assign(application, current);
			if (current.previewForwardAuthEnabled !== newDomain.forwardAuthEnabled) {
				await applyPreviewForwardAuth(
					application,
					newDomain.domainId,
					current.previewForwardAuthEnabled,
					sourceAppName,
				);
			} else if (allowlistChanged && newDomain.forwardAuthEnabled) {
				await manageDomain(application, newDomain, sourceAppName);
			}
		}

		const preview = { ...previewDeployment, domain: newDomain };
		await commentPreviewStatus(application, preview, "initializing");
		return preview;
	} catch (error) {
		await removePreviewDeployment(previewDeployment.previewDeploymentId).catch(
			(cleanupError) =>
				console.error(
					"Failed to clean up partial preview deployment:",
					cleanupError,
				),
		);
		throw error;
	}
};

export const assertPreviewSource = (
	sourceType: typeof applications.$inferSelect.sourceType,
	{ branch, imageTag }: Partial<Pick<PreviewDeployment, "branch" | "imageTag">>,
) => {
	const isDocker = sourceType === "docker";
	if (sourceType === "drop") {
		throw new TRPCError({
			code: "BAD_REQUEST",
			message: "Previews need a Git repository or a Docker image",
		});
	}
	if (isDocker ? !imageTag || branch : !branch || imageTag) {
		throw new TRPCError({
			code: "BAD_REQUEST",
			message: isDocker
				? "This application uses a Docker image, its previews need a tag instead of a branch"
				: "This application uses a Git repository, its previews need a branch instead of a tag",
		});
	}
};

export const upsertPreviewDeployment = async ({
	applicationId,
	branch,
	tag: imageTag,
}: z.infer<typeof apiCreatePreviewDeployment>) => {
	const application = await findApplicationById(applicationId);
	assertPreviewSource(application.sourceType, { branch, imageTag });

	// A pull request from a fork can use the same branch name, so those never match.
	const existing = await db.query.previewDeployments.findFirst({
		where: and(
			eq(previewDeployments.applicationId, applicationId),
			branch ? eq(previewDeployments.branch, branch) : undefined,
			imageTag ? eq(previewDeployments.imageTag, imageTag) : undefined,
			isNull(previewDeployments.pullRequestId),
		),
		with: { domain: true },
	});
	if (existing) {
		// The row exists before its domain does, so until then the first request is still creating it.
		if (!existing.domain) throw previewBeingCreated();
		return existing;
	}

	return createPreviewDeployment({ applicationId, branch, imageTag });
};

export const applyPreviewForwardAuth = async (
	previewApp: Awaited<ReturnType<typeof findApplicationById>>,
	domainId: string,
	enabled: boolean,
	sourceAppName?: string,
) => {
	await updateDomainById(domainId, { forwardAuthEnabled: enabled });
	const domain = await findDomainById(domainId);
	await manageDomain(previewApp, domain, sourceAppName);
	if (!enabled) {
		await removeForwardAuthMiddleware(previewApp, domain.uniqueConfigKey);
	}
};

export const findPreviewDeploymentsByPullRequestIdForGithub = async (
	pullRequestId: string,
	githubId: string,
) => {
	const rows = await db.query.previewDeployments.findMany({
		where: eq(previewDeployments.pullRequestId, pullRequestId),
		with: { application: { columns: { githubId: true } } },
	});
	return rows.filter((row) => row.application?.githubId === githubId);
};

export const findPreviewDeploymentByApplicationId = async (
	applicationId: string,
	pullRequestId: string,
) => {
	const previewDeploymentResult = await db.query.previewDeployments.findFirst({
		where: and(
			eq(previewDeployments.applicationId, applicationId),
			eq(previewDeployments.pullRequestId, pullRequestId),
		),
	});

	return previewDeploymentResult;
};

const generateWildcardDomain = async (
	baseDomain: string,
	appName: string,
	serverIp: string,
	_userId: string,
): Promise<string> => {
	if (!baseDomain.startsWith("*.")) {
		throw new TRPCError({
			code: "BAD_REQUEST",
			message: 'The preview wildcard domain must start with "*."',
		});
	}
	const hash = `${appName}`;
	if (baseDomain.includes("sslip.io")) {
		let ip = "";

		if (process.env.NODE_ENV === "development") {
			ip = "127.0.0.1";
		}

		if (serverIp) {
			ip = serverIp;
		}

		if (!ip) {
			const settings = await getWebServerSettings();
			ip = settings?.serverIp || "";
		}

		const slugIp = ip.replaceAll(".", "-");
		return baseDomain.replace(
			"*",
			`${hash}${slugIp === "" ? "" : `-${slugIp}`}`,
		);
	}

	return baseDomain.replace("*", hash);
};
