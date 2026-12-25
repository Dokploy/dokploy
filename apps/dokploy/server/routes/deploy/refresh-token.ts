import type { IncomingMessage, ServerResponse } from "node:http";
import {
	type Bitbucket,
	getBitbucketHeaders,
	IS_CLOUD,
	shouldDeploy,
} from "@dokploy/server";
import { db } from "@dokploy/server/db";
import { eq } from "drizzle-orm";
import { applications, kubernetes } from "@/server/db/schema";
import type { DeploymentJob } from "@/server/queues/queue-types";
import { myQueue } from "@/server/queues/queueSetup";
import { auditWebhookDeploy } from "@/server/services/webhook-audit";
import { deploy } from "@/server/utils/deploy";
import {
	extractImageName,
	extractImageTag,
} from "@/server/utils/docker-image-reference";
import { readBody, sendJson } from "../../http";

/**
 * Log a webhook handler error server-side without leaking its shape to the HTTP
 * response. Drizzle errors carry the raw SQL query, column list and parameters,
 * so we never forward the error object to the client.
 */
export const logWebhookError = (context: string, error: unknown) => {
	console.error(context, error);
};

/**
 * Helper function to get package_version from registry_package events
 */
const getPackageVersion = (headers: any, body: any) => {
	const event = headers["x-github-event"];
	if (event === "registry_package") {
		return body.registry_package?.package_version;
	}
	return null;
};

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
		const kubernetesService = await db.query.kubernetes.findFirst({
			where: eq(kubernetes.refreshToken, refreshToken),
			with: { bitbucket: true },
		});
		const application =
			kubernetesService ??
			(await db.query.applications.findFirst({
				where: eq(applications.refreshToken, refreshToken),
				with: {
					environment: {
						with: {
							project: true,
						},
					},
					bitbucket: true,
				},
			}));

		if (!application) {
			sendJson(res, 404, { message: "Application Not Found" });
			return;
		}
		if (!application?.autoDeploy) {
			sendJson(res, 400, {
				message: "Automatic deployments are disabled for this application",
			});
			return;
		}

		const deploymentTitle = extractCommitMessage(req.headers, body);

		const deploymentHash = extractHash(req.headers, body);
		const sourceType = application.sourceType;

		if (sourceType === "docker") {
			const applicationImageName = extractImageName(application.dockerImage);
			const applicationDockerTag = extractImageTag(application.dockerImage);

			const webhookImageName = extractImageNameFromRequest(req.headers, body);
			const webhookDockerTag = extractImageTagFromRequest(req.headers, body);

			if (!applicationImageName) {
				sendJson(res, 301, {
					message: "Application Docker Image Name Not Found",
				});
				return;
			}

			// If webhook provides image information, validate it matches the configured image
			// If webhook doesn't provide image information, fall back to using the configured image (backward compatibility)
			if (webhookImageName) {
				// Validate image name matches
				if (webhookImageName !== applicationImageName) {
					sendJson(res, 301, {
						message: `Application Image Name (${applicationImageName}) doesn't match request event payload Image Name (${webhookImageName}).`,
					});
					return;
				}

				if (!applicationDockerTag) {
					sendJson(res, 301, {
						message: "Application Docker Tag Not Found",
					});
					return;
				}

				// GHCR sends registry_package events for every manifest of a push,
				// including untagged per-platform manifests and attestations
				if (!webhookDockerTag) {
					sendJson(res, 200, {
						message: "Untagged image version, skipping deployment",
					});
					return;
				}

				if (webhookDockerTag !== applicationDockerTag) {
					sendJson(res, 301, {
						message: `Application Image Tag (${applicationDockerTag}) doesn't match request event payload Image Tag (${webhookDockerTag}).`,
					});
					return;
				}
			}
			// If webhook doesn't provide image info, we'll use the configured image (old behavior)
		} else if (sourceType === "github") {
			const normalizedCommits = body?.commits?.flatMap((commit: any) => [
				...(commit.added || []),
				...(commit.modified || []),
				...(commit.removed || []),
			]);

			const shouldDeployPaths = shouldDeploy(
				application.watchPaths,
				normalizedCommits,
			);

			if (!shouldDeployPaths) {
				sendJson(res, 301, { message: "Watch Paths Not Match" });
				return;
			}

			const branchName = extractBranchName(req.headers, body);
			if (!branchName || branchName !== application.branch) {
				sendJson(res, 301, { message: "Branch Not Match" });
				return;
			}
		} else if (sourceType === "git") {
			const branchName = extractBranchName(req.headers, body);

			if (!branchName || branchName !== application.customGitBranch) {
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
			} else if (provider === "soft-serve") {
				normalizedCommits = body?.commits?.flatMap((commit: any) => [
					...(commit.added || []),
					...(commit.modified || []),
					...(commit.removed || []),
				]);
			}

			const shouldDeployPaths = shouldDeploy(
				application.watchPaths,
				normalizedCommits,
			);

			if (!shouldDeployPaths) {
				sendJson(res, 301, { message: "Watch Paths Not Match" });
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
				application.watchPaths,
				normalizedCommits,
			);

			if (!shouldDeployPaths) {
				sendJson(res, 301, { message: "Watch Paths Not Match" });
				return;
			}

			if (!branchName || branchName !== application.gitlabBranch) {
				sendJson(res, 301, { message: "Branch Not Match" });
				return;
			}
		} else if (sourceType === "bitbucket") {
			const branchName = extractBranchName(req.headers, body);

			if (!branchName || branchName !== application.bitbucketBranch) {
				sendJson(res, 301, { message: "Branch Not Match" });
				return;
			}

			const committedPaths = await extractCommittedPaths(
				body,
				application.bitbucket,
				application.bitbucketRepositorySlug ||
					application.bitbucketRepository ||
					"",
			);

			const shouldDeployPaths =
				committedPaths === null ||
				shouldDeploy(application.watchPaths, committedPaths);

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
				application.watchPaths,
				normalizedCommits,
			);

			if (!shouldDeployPaths) {
				sendJson(res, 301, { message: "Watch Paths Not Match" });
				return;
			}

			if (!branchName || branchName !== application.giteaBranch) {
				sendJson(res, 301, { message: "Branch Not Match" });
				return;
			}
		} else if (sourceType === "azure-devops") {
			const branchName = extractBranchName(req.headers, body);
			if (!branchName || branchName !== application.azureDevopsBranch) {
				sendJson(res, 301, { message: "Branch Not Match" });
				return;
			}
		}

		try {
			const jobData: DeploymentJob = {
				...("kubernetesId" in application
					? {
							kubernetesId: application.kubernetesId,
							applicationType: "kubernetes",
						}
					: {
							applicationId: application.applicationId,
							applicationType: "application",
						}),
				titleLog: deploymentTitle,
				...(deploymentHash && { descriptionLog: `Hash: ${deploymentHash}` }),
				type: "deploy",
				server: !!application.serverId,
				serverId: application.serverId ?? undefined,
			};

			if (IS_CLOUD && application.serverId) {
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
			logWebhookError("Error deploying Application:", error);
			sendJson(res, 400, { message: "Error deploying Application" });
			return;
		}

		sendJson(res, 200, { message: "Application deployed successfully" });
	} catch (error) {
		logWebhookError("Error deploying Application:", error);
		sendJson(res, 400, { message: "Error deploying Application" });
	}
}

export { extractImageName, extractImageTag };

/**
 * Extract the image name (without tag) from webhook request
 * @link https://docs.docker.com/docker-hub/webhooks/#example-webhook-payload
 * @link https://docs.github.com/en/webhooks/webhook-events-and-payloads#registry_package
 */
export const extractImageNameFromRequest = (
	headers: any,
	body: any,
): string | null => {
	// GitHub Packages: registry_package events (container registry)
	const packageVersion = getPackageVersion(headers, body);
	if (packageVersion?.package_url) {
		return extractImageName(packageVersion.package_url);
	}

	// Docker Hub
	if (headers["user-agent"]?.includes("Go-http-client")) {
		if (body.repository) {
			const repoName = body.repository.repo_name;
			return `${repoName}`;
		}
	}
	return null;
};

/**
 * @link https://docs.docker.com/docker-hub/webhooks/#example-webhook-payload
 * @link https://docs.github.com/en/webhooks/webhook-events-and-payloads#registry_package
 */
export const extractImageTagFromRequest = (
	headers: any,
	body: any,
): string | null => {
	// GitHub Packages: registry_package events (container registry)
	const packageVersion = getPackageVersion(headers, body);
	if (packageVersion) {
		// Try to get tag from container_metadata first (most reliable)
		// Only use it if it's not empty and not the same as the version (digest)
		const tagName = packageVersion.container_metadata?.tag?.name?.trim() || "";
		if (
			tagName &&
			tagName !== packageVersion.version &&
			!tagName.startsWith("sha256:")
		) {
			return tagName;
		}
		// Fallback: extract tag from package_url (e.g., "ghcr.io/owner/repo:tag")
		if (packageVersion.package_url) {
			return extractImageTag(packageVersion.package_url, null)?.trim() || null;
		}
	}

	// Docker Hub
	if (headers["user-agent"]?.includes("Go-http-client")) {
		if (body.push_data && body.repository) {
			return body.push_data.tag;
		}
	}
	return null;
};

export const extractCommitMessage = (headers: any, body: any) => {
	// GitHub Packages: registry_package events (container tags)
	const githubEvent = headers["x-github-event"];
	if (githubEvent === "registry_package") {
		const packageVersion = getPackageVersion(headers, body);
		if (packageVersion) {
			if (packageVersion.package_url) {
				return `Docker GHCR image pushed: ${packageVersion.package_url}`;
			}
			return "Docker GHCR image pushed";
		}
		// If package_version is missing, fall through to default behavior
	}
	// GitHub
	if (headers["x-github-event"]) {
		return body.head_commit ? body.head_commit.message : "NEW COMMIT";
	}

	// GitLab
	if (headers["x-gitlab-event"]) {
		return body.commits && body.commits.length > 0
			? body.commits[0].message
			: "NEW COMMIT";
	}

	// Bitbucket
	if (headers["x-event-key"]?.includes("repo:push")) {
		return body.push.changes && body.push.changes.length > 0
			? body.push.changes[0].new.target.message
			: "NEW COMMIT";
	}

	// Gitea
	if (headers["x-gitea-event"]) {
		return body.commits && body.commits.length > 0
			? body.commits[0].message
			: "NEW COMMIT";
	}

	// Soft Serve
	if (headers["x-softserve-event"]) {
		return body.commits && body.commits.length > 0
			? body.commits[0].message
			: "NEW COMMIT";
	}

	if (body?.eventType === "git.push") {
		return body.resource?.commits?.[0]?.comment || "NEW COMMIT";
	}

	if (headers["user-agent"]?.includes("Go-http-client")) {
		if (body.push_data && body.repository) {
			return `DockerHub image pushed: ${body.repository.repo_name}:${body.push_data.tag} by ${body.push_data.pusher}`;
		}
	}

	return "NEW CHANGES";
};

export const extractHash = (headers: any, body: any) => {
	// GitHub
	if (headers["x-github-event"]) {
		return body.head_commit ? body.head_commit.id : "";
	}

	// GitLab
	if (headers["x-gitlab-event"]) {
		return (
			body.checkout_sha ||
			(body.commits && body.commits.length > 0
				? body.commits[0].id
				: "NEW COMMIT")
		);
	}

	// Bitbucket
	if (headers["x-event-key"]?.includes("repo:push")) {
		return body.push.changes && body.push.changes.length > 0
			? body.push.changes[0].new.target.hash
			: "NEW COMMIT";
	}

	// Gitea
	if (headers["x-gitea-event"]) {
		return body.after || "NEW COMMIT";
	}

	// Soft Serve
	if (headers["x-softserve-event"]) {
		return body.after || "NEW COMMIT";
	}

	if (body?.eventType === "git.push") {
		return body.resource?.refUpdates?.[0]?.newObjectId || "NEW COMMIT";
	}

	return "";
};

export const extractBranchName = (headers: any, body: any) => {
	if (headers["x-github-event"] || headers["x-gitea-event"]) {
		return body?.ref?.replace("refs/heads/", "");
	}

	if (
		headers["x-gitlab-event"] ||
		headers["x-softserve-event"]?.includes("push")
	) {
		return body?.ref ? body?.ref.replace("refs/heads/", "") : null;
	}

	if (headers["x-event-key"]?.includes("repo:push")) {
		return body?.push?.changes[0]?.new?.name;
	}

	if (body?.eventType === "git.push") {
		return body.resource?.refUpdates?.[0]?.name?.replace("refs/heads/", "");
	}

	return null;
};

export const getProviderByHeader = (headers: any) => {
	if (headers["x-github-event"]) {
		return "github";
	}

	if (headers["x-gitea-event"]) {
		return "gitea";
	}

	if (headers["x-gitlab-event"]) {
		return "gitlab";
	}

	if (headers["x-event-key"]?.includes("repo:push")) {
		return "bitbucket";
	}

	if (headers["x-softserve-event"]) {
		return "soft-serve";
	}

	return null;
};

const DIFFSTAT_PAGE_LIMIT = 10;
const DIFFSTAT_TIMEOUT_MS = 10_000;

export const extractCommittedPaths = async (
	body: any,
	bitbucket: Bitbucket | null,
	repository: string,
) => {
	const changes = body.push?.changes || [];

	const committedPaths: string[] = [];
	const username =
		bitbucket?.bitbucketWorkspaceName || bitbucket?.bitbucketUsername || "";
	const signal = AbortSignal.timeout(DIFFSTAT_TIMEOUT_MS);
	let pages = 0;
	for (const change of changes) {
		const newHash = change.new?.target?.hash;
		if (!newHash) continue;
		const oldHash = change.old?.target?.hash;
		// Bitbucket range specs are "new..old", the reverse of git diff
		const spec = oldHash ? `${newHash}..${oldHash}` : newHash;
		let url: string | undefined =
			`https://api.bitbucket.org/2.0/repositories/${username}/${repository}/diffstat/${spec}`;
		try {
			while (url) {
				if (++pages > DIFFSTAT_PAGE_LIMIT) {
					throw new Error(`more than ${DIFFSTAT_PAGE_LIMIT} diffstat pages`);
				}
				const response = await fetch(url, {
					headers: getBitbucketHeaders(bitbucket!),
					signal,
				});
				if (!response.ok) {
					throw new Error(`HTTP ${response.status}`);
				}
				const data: { values?: any[]; next?: string } = await response.json();
				for (const value of data.values ?? []) {
					if (value?.new?.path) committedPaths.push(value.new.path);
					if (value?.old?.path) committedPaths.push(value.old.path);
				}
				url = data.next;
			}
		} catch (error) {
			console.error(
				`Error fetching Bitbucket diffstat for ${spec}:`,
				error instanceof Error ? error.message : "Unknown error",
			);

			// Unknown paths: deploy instead of silently skipping
			return null;
		}
	}

	return committedPaths;
};
