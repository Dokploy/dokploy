import type { IncomingMessage, ServerResponse } from "node:http";
import {
	checkUserRepositoryPermissions,
	createPreviewDeployment,
	createSecurityBlockedComment,
	findGithubById,
	findPreviewDeploymentByApplicationId,
	findPreviewDeploymentsByPullRequestIdForGithub,
	IS_CLOUD,
	isPullRequestOpen,
	removePreviewDeployment,
	shouldDeploy,
} from "@dokploy/server";
import { db } from "@dokploy/server/db";
import { Webhooks } from "@octokit/webhooks";
import { TRPCError } from "@trpc/server";
import { and, eq } from "drizzle-orm";
import { applications, compose, github, kubernetes } from "@/server/db/schema";
import type { DeploymentJob } from "@/server/queues/queue-types";
import { myQueue } from "@/server/queues/queueSetup";
import { queuePreviewDeployment } from "@/server/services/preview-deployment";
import { auditWebhookDeploy } from "@/server/services/webhook-audit";
import { deploy } from "@/server/utils/deploy";
import { partitionPreviewApps } from "@/utils/preview-deployment";
import { readBody, sendJson } from "../../http";
import {
	extractCommitMessage,
	extractHash,
	logWebhookError,
} from "./refresh-token";

const getGithubRepositoryOwner = (githubBody: any) =>
	githubBody?.repository?.owner?.name ?? githubBody?.repository?.owner?.login;

const MAX_BODY_SIZE = 25 * 1024 * 1024;

const previewLocks = new Map<string, Promise<unknown>>();

const withPreviewLock = async <T>(key: string, task: () => Promise<T>) => {
	const previous = previewLocks.get(key) ?? Promise.resolve();
	const current = previous.catch(() => {}).then(task);
	previewLocks.set(key, current);
	try {
		return await current;
	} finally {
		if (previewLocks.get(key) === current) previewLocks.delete(key);
	}
};

export default async function handler(
	req: IncomingMessage,
	res: ServerResponse,
) {
	const parsed = await readBody(req, res, MAX_BODY_SIZE);
	if (!parsed) return;
	const { body } = parsed;
	const signature = req.headers["x-hub-signature-256"];
	if (!signature) {
		sendJson(res, 401, { message: "Missing signature header" });
		return;
	}

	const githubBody = body;

	if (!githubBody?.installation?.id) {
		sendJson(res, 400, { message: "Github Installation not found" });
		return;
	}

	const githubResult = await db.query.github.findFirst({
		where: eq(github.githubInstallationId, githubBody.installation.id),
	});

	if (!githubResult) {
		sendJson(res, 400, { message: "Github Installation not found" });
		return;
	}

	if (!githubResult.githubWebhookSecret) {
		sendJson(res, 400, { message: "Github Webhook Secret not set" });
		return;
	}
	const webhooks = new Webhooks({
		secret: githubResult.githubWebhookSecret,
	});

	const verified = await webhooks.verify(
		JSON.stringify(githubBody),
		signature as string,
	);

	if (!verified) {
		sendJson(res, 401, { message: "Unauthorized" });
		return;
	}

	if (req.headers["x-github-event"] === "ping") {
		sendJson(res, 200, { message: "Ping received, webhook is active" });
		return;
	}

	if (
		req.headers["x-github-event"] !== "push" &&
		req.headers["x-github-event"] !== "pull_request"
	) {
		sendJson(res, 400, {
			message: "We only accept push events or pull_request events",
		});
		return;
	}

	// skip workflow runs use keywords
	// @link https://docs.github.com/en/actions/managing-workflow-runs-and-deployments/managing-workflow-runs/skipping-workflow-runs
	if (
		[
			"[skip ci]",
			"[ci skip]",
			"[no ci]",
			"[skip actions]",
			"[actions skip]",
		].find((keyword) =>
			extractCommitMessage(req.headers, body).includes(keyword),
		)
	) {
		sendJson(res, 200, {
			message: "Deployment skipped: commit message contains skip keyword",
		});
		return;
	}

	// Handle tag creation event
	if (
		req.headers["x-github-event"] === "push" &&
		githubBody?.ref?.startsWith("refs/tags/")
	) {
		try {
			const tagName = githubBody?.ref.replace("refs/tags/", "");
			const repository = githubBody?.repository?.name;
			const owner = getGithubRepositoryOwner(githubBody);
			const deploymentTitle = `Tag created: ${tagName}`;
			const deploymentHash = extractHash(req.headers, githubBody);

			// Find applications configured to deploy on tag
			const apps = await db.query.applications.findMany({
				where: and(
					eq(applications.sourceType, "github"),
					eq(applications.autoDeploy, true),
					eq(applications.triggerType, "tag"),
					eq(applications.repository, repository),
					eq(applications.owner, owner),
					eq(applications.githubId, githubResult.githubId),
				),
			});

			const kubernetesServices = await db.query.kubernetes.findMany({
				where: and(
					eq(kubernetes.sourceType, "github"),
					eq(kubernetes.autoDeploy, true),
					eq(kubernetes.triggerType, "tag"),
					eq(kubernetes.repository, repository),
					eq(kubernetes.owner, owner),
					eq(kubernetes.githubId, githubResult.githubId),
				),
			});

			for (const app of [...apps, ...kubernetesServices]) {
				const jobData: DeploymentJob = {
					...("kubernetesId" in app
						? {
								kubernetesId: app.kubernetesId,
								applicationType: "kubernetes",
							}
						: {
								applicationId: app.applicationId,
								applicationType: "application",
							}),
					titleLog: deploymentTitle,
					descriptionLog: `Hash: ${deploymentHash}`,
					type: "deploy",
					server: !!app.serverId,
					serverId: app.serverId ?? undefined,
				};

				await auditWebhookDeploy(req, body, jobData);

				if (IS_CLOUD && app.serverId) {
					deploy(jobData).catch((error) => {
						console.error("Background deployment failed:", error);
					});
					continue;
				}
				await myQueue.add(
					"deployments",
					{ ...jobData },
					{
						removeOnComplete: true,
						removeOnFail: true,
					},
				);
			}

			// Find compose apps configured to deploy on tag
			const composeApps = await db.query.compose.findMany({
				where: and(
					eq(compose.sourceType, "github"),
					eq(compose.autoDeploy, true),
					eq(compose.triggerType, "tag"),
					eq(compose.repository, repository),
					eq(compose.owner, owner),
					eq(compose.githubId, githubResult.githubId),
				),
			});

			for (const composeApp of composeApps) {
				const jobData: DeploymentJob = {
					composeId: composeApp.composeId as string,
					titleLog: deploymentTitle,
					type: "deploy",
					applicationType: "compose",
					descriptionLog: `Hash: ${deploymentHash}`,
					server: !!composeApp.serverId,
					serverId: composeApp.serverId ?? undefined,
				};

				await auditWebhookDeploy(req, body, jobData);

				if (IS_CLOUD && composeApp.serverId) {
					deploy(jobData).catch((error) => {
						console.error("Background deployment failed:", error);
					});
					continue;
				}

				await myQueue.add(
					"deployments",
					{ ...jobData },
					{
						removeOnComplete: true,
						removeOnFail: true,
					},
				);
			}

			const totalApps =
				apps.length + kubernetesServices.length + composeApps.length;

			if (totalApps === 0) {
				sendJson(res, 200, { message: "No apps configured to deploy on tag" });
				return;
			}

			sendJson(res, 200, {
				message: `Deployed ${totalApps} apps based on tag ${tagName}`,
			});
			return;
		} catch (error) {
			logWebhookError("Error deploying applications on tag:", error);
			sendJson(res, 400, { message: "Error deploying applications on tag" });
			return;
		}
	}

	if (req.headers["x-github-event"] === "push") {
		try {
			const branchName = githubBody?.ref?.replace("refs/heads/", "");
			const repository = githubBody?.repository?.name;

			const deploymentTitle = extractCommitMessage(req.headers, body);
			const deploymentHash = extractHash(req.headers, body);
			const owner = getGithubRepositoryOwner(githubBody);
			const normalizedCommits = githubBody?.commits?.flatMap((commit: any) => [
				...(commit.added || []),
				...(commit.modified || []),
				...(commit.removed || []),
			]);

			const apps = await db.query.applications.findMany({
				where: and(
					eq(applications.sourceType, "github"),
					eq(applications.autoDeploy, true),
					eq(applications.triggerType, "push"),
					eq(applications.branch, branchName),
					eq(applications.repository, repository),
					eq(applications.owner, owner),
					eq(applications.githubId, githubResult.githubId),
				),
			});

			const kubernetesServices = await db.query.kubernetes.findMany({
				where: and(
					eq(kubernetes.sourceType, "github"),
					eq(kubernetes.autoDeploy, true),
					eq(kubernetes.triggerType, "push"),
					eq(kubernetes.branch, branchName),
					eq(kubernetes.repository, repository),
					eq(kubernetes.owner, owner),
					eq(kubernetes.githubId, githubResult.githubId),
				),
			});

			for (const app of [...apps, ...kubernetesServices]) {
				const jobData: DeploymentJob = {
					...("kubernetesId" in app
						? {
								kubernetesId: app.kubernetesId,
								applicationType: "kubernetes",
							}
						: {
								applicationId: app.applicationId,
								applicationType: "application",
							}),
					titleLog: deploymentTitle,
					descriptionLog: `Hash: ${deploymentHash}`,
					type: "deploy",
					server: !!app.serverId,
					serverId: app.serverId ?? undefined,
				};

				const shouldDeployPaths = shouldDeploy(
					app.watchPaths,
					normalizedCommits,
				);

				if (!shouldDeployPaths) {
					continue;
				}

				await auditWebhookDeploy(req, body, jobData);

				if (IS_CLOUD && app.serverId) {
					deploy(jobData).catch((error) => {
						console.error("Background deployment failed:", error);
					});
					continue;
				}
				await myQueue.add(
					"deployments",
					{ ...jobData },
					{
						removeOnComplete: true,
						removeOnFail: true,
					},
				);
			}

			const composeApps = await db.query.compose.findMany({
				where: and(
					eq(compose.sourceType, "github"),
					eq(compose.autoDeploy, true),
					eq(compose.triggerType, "push"),
					eq(compose.branch, branchName),
					eq(compose.repository, repository),
					eq(compose.owner, owner),
					eq(compose.githubId, githubResult.githubId),
				),
			});

			for (const composeApp of composeApps) {
				const jobData: DeploymentJob = {
					composeId: composeApp.composeId as string,
					titleLog: deploymentTitle,
					type: "deploy",
					applicationType: "compose",
					descriptionLog: `Hash: ${deploymentHash}`,
					server: !!composeApp.serverId,
					serverId: composeApp.serverId ?? undefined,
				};

				const shouldDeployPaths = shouldDeploy(
					composeApp.watchPaths,
					normalizedCommits,
				);

				if (!shouldDeployPaths) {
					continue;
				}
				await auditWebhookDeploy(req, body, jobData);

				if (IS_CLOUD && composeApp.serverId) {
					deploy(jobData).catch((error) => {
						console.error("Background deployment failed:", error);
					});
					continue;
				}

				await myQueue.add(
					"deployments",
					{ ...jobData },
					{
						removeOnComplete: true,
						removeOnFail: true,
					},
				);
			}

			const totalApps =
				apps.length + kubernetesServices.length + composeApps.length;
			const emptyApps = totalApps === 0;

			if (emptyApps) {
				sendJson(res, 200, { message: "No apps to deploy" });
				return;
			}
			sendJson(res, 200, { message: `Deployed ${totalApps} apps` });
		} catch (error) {
			logWebhookError("Error deploying Application:", error);
			sendJson(res, 400, { message: "Error deploying Application" });
		}
		return;
	}
	if (req.headers["x-github-event"] === "pull_request") {
		const prId = githubBody?.pull_request?.id;
		const action = githubBody?.action;

		if (action === "closed") {
			const previewDeploymentResult =
				await findPreviewDeploymentsByPullRequestIdForGithub(
					prId,
					githubResult.githubId,
				);

			let cleanupFailed = false;
			for (const previewDeployment of previewDeploymentResult) {
				try {
					await withPreviewLock(
						`${previewDeployment.applicationId}:${prId}`,
						() =>
							removePreviewDeployment(previewDeployment.previewDeploymentId),
					);
				} catch (error) {
					cleanupFailed = true;
					console.error("Error removing preview deployment:", error);
				}
			}
			if (cleanupFailed) {
				sendJson(res, 500, { message: "Error removing preview deployments" });
				return;
			}
			sendJson(res, 200, { message: "Preview Deployment Closed" });
			return;
		}

		// GitHub also sends label changes of closed pull requests.
		if (githubBody?.pull_request?.state === "closed") {
			sendJson(res, 200, { message: "Pull request is closed" });
			return;
		}

		// opened or synchronize or reopened
		if (
			action === "opened" ||
			action === "synchronize" ||
			action === "reopened" ||
			action === "labeled" ||
			action === "unlabeled"
		) {
			const shouldCreateDeployment =
				action === "opened" ||
				action === "synchronize" ||
				action === "reopened" ||
				action === "labeled";

			const repository = githubBody?.repository?.name;
			const deploymentHash = githubBody?.pull_request?.head?.sha;
			const branch = githubBody?.pull_request?.base?.ref;
			const owner = getGithubRepositoryOwner(githubBody);
			const prAuthor = githubBody?.pull_request?.user?.login;

			const prNumber = githubBody?.pull_request?.number;
			const prTitle = githubBody?.pull_request?.title;
			const prURL = githubBody?.pull_request?.html_url;
			const prBranch = githubBody?.pull_request?.head?.ref;

			// Validate PR author information is present
			if (!prAuthor) {
				console.warn(
					"⚠️ SECURITY: PR author information missing in webhook payload",
				);
				sendJson(res, 400, {
					message: "PR author information missing",
				});
				return;
			}

			const apps = await db.query.applications.findMany({
				where: and(
					eq(applications.sourceType, "github"),
					eq(applications.repository, repository),
					eq(applications.branch, branch),
					eq(applications.isPreviewDeploymentsActive, true),
					eq(applications.owner, owner),
					eq(applications.githubId, githubResult.githubId),
				),
			});

			const { authorizedApps, blockedAppNames, authorPermission } =
				await partitionPreviewApps({
					apps,
					pullRequestLabels: githubBody?.pull_request?.labels,
					owner,
					repository,
					prAuthor,
					prNumber,
					action,
					resolveAuthorPermission: async () => {
						const githubProvider = await findGithubById(githubResult.githubId);
						return checkUserRepositoryPermissions(
							githubProvider,
							owner,
							repository,
							prAuthor,
						);
					},
				});

			// Create security notification comment if any apps were blocked
			if (blockedAppNames.length > 0) {
				await createSecurityBlockedComment({
					owner,
					repository,
					prNumber: Number.parseInt(prNumber),
					prAuthor,
					permission: authorPermission,
					githubId: githubResult.githubId,
				});
			}

			const previewErrors: unknown[] = [];
			for (const app of authorizedApps) {
				// GitHub sends one delivery per label on top of `opened`, all within
				// the same second; serializing per (app, PR) keeps the find-then-create
				// below from creating one preview per delivery.
				await withPreviewLock(`${app.applicationId}:${prId}`, async () => {
					const previewDeploymentResult =
						await findPreviewDeploymentByApplicationId(app.applicationId, prId);

					// Only a new head rebuilds; a late `opened` lost the race to a `labeled`.
					if (
						previewDeploymentResult &&
						action !== "synchronize" &&
						action !== "reopened"
					) {
						return;
					}

					let previewDeploymentId =
						previewDeploymentResult?.previewDeploymentId || "";

					if (!previewDeploymentResult && shouldCreateDeployment) {
						const previewDeployment = await createPreviewDeployment({
							applicationId: app.applicationId as string,
							branch: prBranch,
							pullRequestId: prId,
							pullRequestNumber: prNumber,
							pullRequestTitle: prTitle,
							pullRequestURL: prURL,
						});
						previewDeploymentId = previewDeployment.previewDeploymentId;

						// If it was closed meanwhile, that delivery had no preview to remove yet.
						if (!(await isPullRequestOpen(app, prNumber))) {
							await removePreviewDeployment(previewDeploymentId);
							return;
						}
					}

					if (!previewDeploymentId) return;

					await queuePreviewDeployment(previewDeploymentId, {
						type: "deploy",
						titleLog: "Preview Deployment",
						descriptionLog: `Hash: ${deploymentHash}`,
					});
				}).catch((error) => {
					// Over the limit there is nothing for GitHub to retry.
					if (
						error instanceof TRPCError &&
						error.code === "PRECONDITION_FAILED"
					) {
						console.warn(
							`⚠️ Skipping preview for pull request #${prNumber} in ${app.name}: ${error.message}`,
						);
						return;
					}
					console.error(
						`Error creating preview deployment for ${app.name}:`,
						error,
					);
					previewErrors.push(error);
				});
			}
			if (previewErrors.length > 0) {
				throw previewErrors[0];
			}
			return sendJson(res, 200, { message: "Apps Deployed" });
		}
	}

	return sendJson(res, 400, { message: "No Actions matched" });
}
