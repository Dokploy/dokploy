import type { IncomingMessage, ServerResponse } from "node:http";
import { IS_CLOUD, shouldDeploy } from "@dokploy/server";
import { db } from "@dokploy/server/db";
import { eq } from "drizzle-orm";
import { compose } from "@/server/db/schema";
import type { DeploymentJob } from "@/server/queues/queue-types";
import { myQueue } from "@/server/queues/queueSetup";
import { auditWebhookDeploy } from "@/server/services/webhook-audit";
import { deploy } from "@/server/utils/deploy";
import { readBody, sendJson } from "../../http";
import {
	extractBranchName,
	extractCommitMessage,
	extractCommittedPaths,
	extractHash,
	getProviderByHeader,
	logWebhookError,
} from "./refresh-token";

const MAX_BODY_SIZE = 25 * 1024 * 1024;

export default async function handler(
	req: IncomingMessage,
	res: ServerResponse,
	refreshToken: string,
) {
	const parsed = await readBody(req, res, MAX_BODY_SIZE);
	if (!parsed) return;
	const { body } = parsed;
	try {
		if (req.headers["x-github-event"] === "ping") {
			sendJson(res, 200, { message: "Ping received, webhook is active" });
			return;
		}
		const composeResult = await db.query.compose.findFirst({
			where: eq(compose.refreshToken, refreshToken),
			with: {
				environment: {
					with: {
						project: true,
					},
				},
				bitbucket: true,
			},
		});

		if (!composeResult) {
			sendJson(res, 404, { message: "Compose Not Found" });
			return;
		}
		if (!composeResult?.autoDeploy) {
			sendJson(res, 400, {
				message: "Automatic deployments are disabled for this compose",
			});
			return;
		}

		const deploymentTitle = extractCommitMessage(req.headers, body);
		const deploymentHash = extractHash(req.headers, body);
		const sourceType = composeResult.sourceType;

		if (sourceType === "github") {
			const branchName = extractBranchName(req.headers, body);
			const normalizedCommits = body?.commits?.flatMap((commit: any) => [
				...(commit.added || []),
				...(commit.modified || []),
				...(commit.removed || []),
			]);

			const shouldDeployPaths = shouldDeploy(
				composeResult.watchPaths,
				normalizedCommits,
			);

			if (!shouldDeployPaths) {
				sendJson(res, 301, { message: "Watch Paths Not Match" });
				return;
			}

			if (!branchName || branchName !== composeResult.branch) {
				sendJson(res, 301, { message: "Branch Not Match" });
				return;
			}
		} else if (sourceType === "gitlab") {
			const branchName = extractBranchName(req.headers, body);
			const normalizedCommits = body?.commits?.flatMap((commit: any) => [
				...(commit.added || []),
				...(commit.modified || []),
				...(commit.removed || []),
			]);

			const shouldDeployPaths = shouldDeploy(
				composeResult.watchPaths,
				normalizedCommits,
			);

			if (!shouldDeployPaths) {
				sendJson(res, 301, { message: "Watch Paths Not Match" });
				return;
			}
			if (!branchName || branchName !== composeResult.gitlabBranch) {
				sendJson(res, 301, { message: "Branch Not Match" });
				return;
			}
		} else if (sourceType === "bitbucket") {
			const branchName = extractBranchName(req.headers, body);
			if (!branchName || branchName !== composeResult.bitbucketBranch) {
				sendJson(res, 301, { message: "Branch Not Match" });
				return;
			}

			const committedPaths = await extractCommittedPaths(
				body,
				composeResult.bitbucket,
				composeResult.bitbucketRepositorySlug ||
					composeResult.bitbucketRepository ||
					"",
			);

			const shouldDeployPaths =
				committedPaths === null ||
				shouldDeploy(composeResult.watchPaths, committedPaths);

			if (!shouldDeployPaths) {
				sendJson(res, 301, { message: "Watch Paths Not Match" });
				return;
			}
		} else if (sourceType === "git") {
			const branchName = extractBranchName(req.headers, body);
			if (!branchName || branchName !== composeResult.customGitBranch) {
				sendJson(res, 301, { message: "Branch Not Match" });
				return;
			}
			const provider = getProviderByHeader(req.headers);
			let normalizedCommits: string[] = [];

			if (provider === "github") {
				normalizedCommits = body?.commits?.flatMap((commit: any) => [
					...(commit.added || []),
					...(commit.modified || []),
					...(commit.removed || []),
				]);
			} else if (provider === "gitlab") {
				normalizedCommits = body?.commits?.flatMap((commit: any) => [
					...(commit.added || []),
					...(commit.modified || []),
					...(commit.removed || []),
				]);
			} else if (provider === "gitea") {
				normalizedCommits = body?.commits?.flatMap((commit: any) => [
					...(commit.added || []),
					...(commit.modified || []),
					...(commit.removed || []),
				]);
			}

			const shouldDeployPaths = shouldDeploy(
				composeResult.watchPaths,
				normalizedCommits,
			);

			if (!shouldDeployPaths) {
				sendJson(res, 301, { message: "Watch Paths Not Match" });
				return;
			}
		} else if (sourceType === "gitea") {
			const branchName = extractBranchName(req.headers, body);

			const normalizedCommits = body?.commits?.flatMap((commit: any) => [
				...(commit.added || []),
				...(commit.modified || []),
				...(commit.removed || []),
			]);

			const shouldDeployPaths = shouldDeploy(
				composeResult.watchPaths,
				normalizedCommits,
			);

			if (!shouldDeployPaths) {
				sendJson(res, 301, { message: "Watch Paths Not Match" });
				return;
			}

			if (!branchName || branchName !== composeResult.giteaBranch) {
				sendJson(res, 301, { message: "Branch Not Match" });
				return;
			}
		} else if (sourceType === "azure-devops") {
			const branchName = extractBranchName(req.headers, body);
			if (!branchName || branchName !== composeResult.azureDevopsBranch) {
				sendJson(res, 301, { message: "Branch Not Match" });
				return;
			}
		}

		try {
			const jobData: DeploymentJob = {
				composeId: composeResult.composeId as string,
				titleLog: deploymentTitle,
				type: "deploy",
				applicationType: "compose",
				descriptionLog: `Hash: ${deploymentHash}`,
				server: !!composeResult.serverId,
				serverId: composeResult.serverId ?? undefined,
			};

			if (IS_CLOUD && composeResult.serverId) {
				deploy(jobData).catch((error) => {
					console.error("Background deployment failed:", error);
				});
			} else {
				await myQueue.add(
					"deployments",
					{ ...jobData },
					{
						removeOnComplete: true,
						removeOnFail: true,
					},
				);
			}
			await auditWebhookDeploy(req, body, jobData);
		} catch (error) {
			logWebhookError("Error deploying Compose:", error);
			sendJson(res, 400, { message: "Error deploying Compose" });
			return;
		}

		sendJson(res, 200, { message: "Compose deployed successfully" });
	} catch (error) {
		logWebhookError("Error deploying Compose:", error);
		sendJson(res, 400, { message: "Error deploying Compose" });
	}
}
