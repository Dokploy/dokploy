import { randomBytes } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { canViewGitProviderSecrets, validateRequest } from "@dokploy/server";
import { getQueryParam, redirect, sendJson } from "../../../http";
import { findGitea, redirectWithError } from "./helper";

export default async function handler(
	req: IncomingMessage,
	res: ServerResponse,
) {
	try {
		if (req.method !== "GET") {
			return sendJson(res, 405, { error: "Method not allowed" });
		}

		const giteaId = getQueryParam(req, "giteaId");

		if (!giteaId) {
			return sendJson(res, 400, { error: "Invalid Gitea provider ID" });
		}

		const { user, session } = await validateRequest(req);
		if (!user || !session?.activeOrganizationId) {
			return sendJson(res, 401, { error: "Unauthorized" });
		}
		if (session.signInBlock) {
			return sendJson(res, 403, { error: session.signInBlock });
		}

		const gitea = await findGitea(giteaId);
		if (!gitea || !gitea.clientId || !gitea.redirectUri) {
			return redirectWithError(res, "Incomplete OAuth configuration");
		}

		if (gitea.gitProvider.organizationId !== session.activeOrganizationId) {
			return redirectWithError(res, "Incomplete OAuth configuration");
		}

		if (
			!(await canViewGitProviderSecrets(
				{
					userId: user.id,
					activeOrganizationId: session.activeOrganizationId,
				},
				gitea.gitProvider,
			))
		) {
			return redirectWithError(res, "Unauthorized");
		}

		const nonce = randomBytes(16).toString("hex");
		res.setHeader(
			"Set-Cookie",
			`gitea_oauth_state=${giteaId}:${nonce}; Path=/; HttpOnly; SameSite=Lax; Max-Age=600`,
		);

		const authorizationUrl = new URL(`${gitea.giteaUrl}/login/oauth/authorize`);
		authorizationUrl.searchParams.append("client_id", gitea.clientId as string);
		authorizationUrl.searchParams.append("response_type", "code");
		authorizationUrl.searchParams.append(
			"redirect_uri",
			gitea.redirectUri as string,
		);
		authorizationUrl.searchParams.append(
			"scope",
			"read:repository read:user read:organization",
		);
		authorizationUrl.searchParams.append("state", `${giteaId}:${nonce}`);

		return redirect(res, 307, authorizationUrl.toString());
	} catch (error) {
		console.error("Error initiating Gitea OAuth flow:", error);
		return sendJson(res, 500, { error: "Internal server error" });
	}
}
