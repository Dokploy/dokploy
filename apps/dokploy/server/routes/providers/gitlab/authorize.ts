import { randomBytes } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import {
	canViewGitProviderSecrets,
	findGitlabById,
	validateRequest,
} from "@dokploy/server";
import { getQueryParam, redirect, sendJson } from "../../../http";

export default async function handler(
	req: IncomingMessage,
	res: ServerResponse,
) {
	const gitlabId = getQueryParam(req, "gitlabId");
	if (!gitlabId) {
		return sendJson(res, 400, { error: "Invalid GitLab provider ID" });
	}

	const { user, session } = await validateRequest(req);
	if (!user || !session?.activeOrganizationId) {
		return sendJson(res, 401, { error: "Unauthorized" });
	}
	if (session.signInBlock) {
		return sendJson(res, 403, { error: session.signInBlock });
	}

	const gitlab = await findGitlabById(gitlabId);
	if (gitlab.gitProvider.organizationId !== session.activeOrganizationId) {
		return sendJson(res, 404, { error: "Gitlab provider not found" });
	}
	if (
		!(await canViewGitProviderSecrets(
			{
				userId: user.id,
				activeOrganizationId: session.activeOrganizationId,
			},
			gitlab.gitProvider,
		))
	) {
		return sendJson(res, 403, { error: "Forbidden" });
	}

	const state = `${gitlabId}:${randomBytes(16).toString("hex")}`;
	res.setHeader(
		"Set-Cookie",
		`gitlab_oauth_state=${state}; Path=/; HttpOnly; SameSite=Lax; Max-Age=600`,
	);

	const authorizationUrl = new URL(`${gitlab.gitlabUrl}/oauth/authorize`);
	authorizationUrl.searchParams.append("client_id", gitlab.applicationId || "");
	authorizationUrl.searchParams.append(
		"redirect_uri",
		`${gitlab.redirectUri}?gitlabId=${gitlabId}`,
	);
	authorizationUrl.searchParams.append("response_type", "code");
	authorizationUrl.searchParams.append(
		"scopes",
		"api read_user read_repository",
	);
	authorizationUrl.searchParams.append("state", state);

	return redirect(res, 307, authorizationUrl.toString());
}
