import type { IncomingMessage, ServerResponse } from "node:http";
import {
	canViewGitProviderSecrets,
	updateGitea,
	validateRequest,
} from "@dokploy/server";
import { getCookie, getQueryParam, redirect } from "../../../http";
import { findGitea, type Gitea, redirectWithError } from "./helper";

const fetchAccessToken = async (gitea: Gitea, code: string) => {
	// Use internal URL for token exchange when Gitea is on same instance as Dokploy
	const baseUrl = gitea.giteaInternalUrl || gitea.giteaUrl;
	const response = await fetch(`${baseUrl}/login/oauth/access_token`, {
		method: "POST",
		headers: {
			"Content-Type": "application/x-www-form-urlencoded",
			Accept: "application/json",
		},
		body: new URLSearchParams({
			client_id: gitea.clientId as string,
			client_secret: gitea.clientSecret as string,
			code,
			grant_type: "authorization_code",
			redirect_uri: gitea.redirectUri || "",
		}),
	});

	const responseText = await response.text();
	return response.ok
		? JSON.parse(responseText)
		: { error: "Token exchange failed", responseText };
};

export default async function handler(
	req: IncomingMessage,
	res: ServerResponse,
) {
	const code = getQueryParam(req, "code");
	const state = getQueryParam(req, "state");

	if (!code || !state) {
		return redirectWithError(
			res,
			"Invalid authorization code or state parameter",
		);
	}

	const { user, session } = await validateRequest(req);
	if (!user || !session?.activeOrganizationId) {
		return redirectWithError(res, "Unauthorized");
	}
	if (session.signInBlock) {
		return redirectWithError(res, session.signInBlock);
	}

	const giteaId = state.split(":")[0];
	if (!giteaId || state !== getCookie(req, "gitea_oauth_state")) {
		return redirectWithError(res, "Invalid state");
	}

	const gitea = await findGitea(giteaId);
	if (!gitea) return redirectWithError(res, "Failed to find Gitea provider");

	if (gitea.gitProvider.organizationId !== session.activeOrganizationId) {
		return redirectWithError(res, "Failed to find Gitea provider");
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

	const result = await fetchAccessToken(gitea, code);

	if (result.error) {
		console.error("Token exchange failed:", result);
		return redirectWithError(res, result.error);
	}

	if (!result.access_token) {
		console.error("Missing access token:", result);
		return redirectWithError(res, "No access token received");
	}

	const expiresAt = result.expires_in
		? Math.floor(Date.now() / 1000) + result.expires_in
		: null;

	try {
		await updateGitea(gitea.giteaId, {
			accessToken: result.access_token,
			refreshToken: result.refresh_token,
			expiresAt,
			...(result.organizationName
				? { organizationName: result.organizationName }
				: {}),
		});

		return redirect(
			res,
			307,
			"/dashboard/settings/git-providers?connected=true",
		);
	} catch (updateError) {
		console.error("Failed to update Gitea provider:", updateError);
		return redirectWithError(res, "Failed to store access token");
	}
}
