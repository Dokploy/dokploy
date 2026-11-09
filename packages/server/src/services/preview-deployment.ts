import { db } from "@dokploy/server/db";
import {
	type apiCreatePreviewDeployment,
	applications,
	deployments,
	organization,
	previewDeployments,
} from "@dokploy/server/db/schema";
import { TRPCError } from "@trpc/server";
import { and, desc, eq } from "drizzle-orm";
import type { z } from "zod";
import { generatePassword } from "../templates";
import type { PreviewDeployUrlTarget } from "../utils/docker/utils";
import { removeDirectoryCode } from "../utils/filesystem/directory";
import { authGithub } from "../utils/providers/github";
import { getRemoteDocker } from "../utils/servers/remote-docker";
import { removeTraefikConfig } from "../utils/traefik/application";
import { manageDomain, removeDomain } from "../utils/traefik/domain";
import { removeForwardAuthMiddleware } from "../utils/traefik/forward-auth";
import { findApplicationById } from "./application";
import { removeDeploymentsByPreviewDeploymentId } from "./deployment";
import { createDomain, findDomainById, updateDomainById } from "./domain";
import { findGithubById, getIssueComment } from "./github";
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
// testing-tesoitnmg-ddq0ul-preview-ihl44o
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

export const createPreviewDeployment = async (
	schema: z.infer<typeof apiCreatePreviewDeployment>,
) => {
	const application = await findApplicationById(schema.applicationId);
	const appName = `preview-${application.appName}-${generatePassword(6)}`;

	const org = await db.query.organization.findFirst({
		where: eq(organization.id, application.environment.project.organizationId),
	});
	const generateDomain = await generateWildcardDomain(
		application.previewWildcard || "*.sslip.io",
		appName,
		application.server?.ipAddress || "",
		org?.ownerId || "",
	);

	if (!application.githubId) {
		throw new TRPCError({
			code: "NOT_FOUND",
			message: "Github Account not configured correctly",
		});
	}

	// `findApplicationById` redacts `githubPrivateKey` from the `github`
	// relation, so the provider must be refetched to authenticate.
	const githubProvider = await findGithubById(application.githubId);
	const octokit = authGithub(githubProvider);

	const previewUrl = `${application.previewHttps ? "https" : "http"}://${generateDomain}`;
	const runningComment = getIssueComment(
		application.name,
		"initializing",
		previewUrl,
	);

	const issue = await octokit.rest.issues.createComment({
		owner: application?.owner || "",
		repo: application?.repository || "",
		issue_number: Number.parseInt(schema.pullRequestNumber),
		body: `### Dokploy Preview Deployment\n\n${runningComment}`,
	});

	try {
		const previewDeployment = await db
			.insert(previewDeployments)
			.values({
				...schema,
				appName: appName,
				pullRequestCommentId: `${issue.data.id}`,
			})
			.returning()
			.then((value) => value[0]);

		if (!previewDeployment) {
			throw new TRPCError({
				code: "BAD_REQUEST",
				message: "Error creating the preview deployment",
			});
		}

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

		application.appName = appName;

		await manageDomain(application, newDomain);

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
			where: eq(applications.applicationId, schema.applicationId),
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
				);
			} else if (allowlistChanged && newDomain.forwardAuthEnabled) {
				await manageDomain(application, newDomain);
			}
		}

		return previewDeployment;
	} catch (error) {
		const errorComment = getIssueComment(application.name, "error", previewUrl);
		await octokit.rest.issues
			.updateComment({
				owner: application?.owner || "",
				repo: application?.repository || "",
				comment_id: issue.data.id,
				body: `### Dokploy Preview Deployment\n\n${errorComment}`,
			})
			.catch((commentError) =>
				console.error("Failed to update preview comment:", commentError),
			);
		throw error;
	}
};

export const applyPreviewForwardAuth = async (
	previewApp: Awaited<ReturnType<typeof findApplicationById>>,
	domainId: string,
	enabled: boolean,
) => {
	await updateDomainById(domainId, { forwardAuthEnabled: enabled });
	const domain = await findDomainById(domainId);
	await manageDomain(previewApp, domain);
	if (!enabled) {
		await removeForwardAuthMiddleware(previewApp, domain.uniqueConfigKey);
	}
};

export const findPreviewDeploymentsByPullRequestId = async (
	pullRequestId: string,
) => {
	const previewDeploymentResult = await db.query.previewDeployments.findMany({
		where: eq(previewDeployments.pullRequestId, pullRequestId),
	});

	return previewDeploymentResult;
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

export const findPreviewDeployUrlTargets = async (
	pullRequestId: string,
	environmentId: string,
): Promise<PreviewDeployUrlTarget[]> => {
	const rows = await db.query.previewDeployments.findMany({
		where: eq(previewDeployments.pullRequestId, pullRequestId),
		with: {
			domain: { columns: { host: true } },
			application: {
				columns: { appName: true, name: true, environmentId: true },
			},
		},
	});

	return rows
		.filter((row) => row.application?.environmentId === environmentId)
		.map((row) => ({
			appName: row.application.appName,
			name: row.application.name,
			host: row.domain?.host,
		}));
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
		throw new Error('The base domain must start with "*."');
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
