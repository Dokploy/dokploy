import type { IncomingMessage, ServerResponse } from "node:http";
import {
	createGithub,
	deriveGithubApiUrl,
	parseGithubBaseUrl,
	validateRequest,
} from "@dokploy/server";
import { db } from "@dokploy/server/db";
import { hasPermission } from "@dokploy/server/services/permission";
import { eq } from "drizzle-orm";
import { Octokit } from "octokit";
import { github } from "@/server/db/schema";
import { getSearchParams, redirect, sendJson } from "../../../http";

export default async function handler(
	req: IncomingMessage,
	res: ServerResponse,
) {
	const query = getSearchParams(req);
	const code = query.get("code");
	const state = query.get("state");
	const installationId = query.get("installation_id") ?? undefined;
	const githubUrl = query.get("githubUrl") ?? undefined;

	if (!code) {
		return sendJson(res, 400, { error: "Missing code parameter" });
	}

	const { user, session } = await validateRequest(req);
	if (!user || !session?.activeOrganizationId) {
		return sendJson(res, 401, { error: "Unauthorized" });
	}
	if (session.signInBlock) {
		return sendJson(res, 403, { error: session.signInBlock });
	}
	const ctx = {
		user: { id: user.id },
		session: { activeOrganizationId: session.activeOrganizationId },
	};

	const [action] = state?.split(":") ?? [];
	if (!(await hasPermission(ctx, { gitProviders: ["create"] }))) {
		return sendJson(res, 403, { error: "Forbidden" });
	}

	if (action === "gh_init") {
		// Reject before any outbound request: this runs on a GET the user can be
		// linked into, so the host is not trusted.
		const parsed = parseGithubBaseUrl(githubUrl);
		if ("error" in parsed) {
			return sendJson(res, 400, { error: parsed.error });
		}

		const baseUrl = parsed.url;
		const octokit = new Octokit({ baseUrl: deriveGithubApiUrl(baseUrl) });
		const { data } = await octokit.request(
			"POST /app-manifests/{code}/conversions",
			{ code },
		);

		await createGithub(
			{
				name: data.name,
				githubAppName: data.html_url,
				githubAppId: data.id,
				githubClientId: data.client_id,
				githubClientSecret: data.client_secret,
				githubWebhookSecret: data.webhook_secret,
				githubPrivateKey: data.pem,
				githubUrl: baseUrl,
			},
			session.activeOrganizationId,
			user.id,
		);
	} else if (action === "gh_setup") {
		const githubId = state?.split(":")[1];
		if (!githubId) {
			return sendJson(res, 400, { error: "Missing github provider id" });
		}

		const provider = await db.query.github.findFirst({
			where: eq(github.githubId, githubId),
			with: { gitProvider: true },
		});
		if (
			!provider ||
			provider.gitProvider.organizationId !== session.activeOrganizationId
		) {
			return sendJson(res, 404, { error: "Github provider not found" });
		}

		await db
			.update(github)
			.set({
				githubInstallationId: installationId,
			})
			.where(eq(github.githubId, githubId))
			.returning();
	}

	redirect(res, 307, "/dashboard/settings/git-providers");
}
