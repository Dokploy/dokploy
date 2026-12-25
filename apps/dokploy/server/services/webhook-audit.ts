import type { IncomingMessage } from "node:http";
import { db } from "@dokploy/server/db";
import { requestNetworkFields } from "@dokploy/server/lib/audit-stream";
import { createAuditLog } from "@dokploy/server/services/proprietary/audit-log";
import { eq } from "drizzle-orm";
import { applications, compose, kubernetes } from "@/server/db/schema";
import type { DeploymentJob } from "@/server/queues/queue-types";

// Gitea also sends the GitHub header, so it has to be checked first.
const PROVIDER_HEADERS = [
	["x-gitea-event", "Gitea"],
	["x-gitlab-event", "GitLab"],
	["x-event-key", "Bitbucket"],
	["x-softserve-event", "Soft Serve"],
	["x-github-event", "GitHub"],
] as const;

const describePush = (headers: IncomingMessage["headers"], body: any) => {
	const provider =
		PROVIDER_HEADERS.find(([header]) => headers[header])?.[1] ??
		(body?.eventType === "git.push" ? "Azure DevOps" : undefined);
	const ref =
		body?.ref ??
		body?.push?.changes?.[0]?.new?.name ??
		body?.resource?.refUpdates?.[0]?.name;
	const isTag = typeof ref === "string" && ref.startsWith("refs/tags/");
	const name =
		typeof ref === "string" ? ref.replace(/^refs\/(heads|tags)\//, "") : null;

	return {
		provider,
		pushedBy:
			body?.pusher?.name ??
			body?.pusher?.login ??
			body?.sender?.login ??
			body?.user_username ??
			body?.actor?.display_name ??
			body?.resource?.pushedBy?.displayName ??
			body?.push_data?.pusher,
		branch: isTag ? undefined : (name ?? undefined),
		tag: isTag ? name : undefined,
	};
};

const findDeployTarget = async (job: DeploymentJob) => {
	const withOrganization = {
		environment: {
			columns: {},
			with: { project: { columns: { organizationId: true } } },
		},
	} as const;

	if (job.applicationType === "compose") {
		const target = await db.query.compose.findFirst({
			where: eq(compose.composeId, job.composeId),
			columns: { appName: true },
			with: withOrganization,
		});
		return target && { ...target, id: job.composeId };
	}
	if (job.applicationType === "kubernetes") {
		const target = await db.query.kubernetes.findFirst({
			where: eq(kubernetes.kubernetesId, job.kubernetesId),
			columns: { appName: true },
			with: withOrganization,
		});
		return target && { ...target, id: job.kubernetesId };
	}
	const target = await db.query.applications.findFirst({
		where: eq(applications.applicationId, job.applicationId),
		columns: { appName: true },
		with: withOrganization,
	});
	return target && { ...target, id: job.applicationId };
};

export const auditWebhookDeploy = async (
	req: IncomingMessage,
	body: unknown,
	job: DeploymentJob,
) => {
	try {
		const target = await findDeployTarget(job);
		if (!target) return;

		const { provider, ...push } = describePush(req.headers, body);
		await createAuditLog({
			organizationId: target.environment.project.organizationId,
			userId: null,
			userEmail: provider ? `${provider} webhook` : "Deploy webhook",
			userRole: "webhook",
			action: "deploy",
			resourceType:
				job.applicationType === "application-preview"
					? "application"
					: job.applicationType,
			resourceId: target.id,
			resourceName: target.appName,
			metadata: {
				...push,
				commit: job.descriptionLog?.replace("Hash: ", "") || undefined,
				// Typed as a string, but it comes from the payload and can be missing.
				message: job.titleLog?.split("\n")[0],
			},
			request: {
				...requestNetworkFields(req.headers, req.socket?.remoteAddress),
				authMethod: "webhook",
			},
		});
	} catch (error) {
		console.error("[audit-log] Failed to audit a webhook deploy:", error);
	}
};
