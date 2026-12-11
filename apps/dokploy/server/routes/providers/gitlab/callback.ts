import type { IncomingMessage, ServerResponse } from "node:http";
import {
	canViewGitProviderSecrets,
	findGitlabById,
	updateGitlab,
	validateRequest,
} from "@dokploy/server";
import { getCookie, getQueryParam, redirect, sendJson } from "../../../http";

export default async function handler(
	req: IncomingMessage,
	res: ServerResponse,
) {
	const code = getQueryParam(req, "code");
	const gitlabId = getQueryParam(req, "gitlabId");
	const state = getQueryParam(req, "state");

	if (!code) {
		return sendJson(res, 400, { error: "Missing or invalid code" });
	}

	const { user, session } = await validateRequest(req);
	if (!user || !session?.activeOrganizationId) {
		return sendJson(res, 401, { error: "Unauthorized" });
	}
	if (session.signInBlock) {
		return sendJson(res, 403, { error: session.signInBlock });
	}

	const gitlab = await findGitlabById(gitlabId as string);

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
	if (
		typeof state !== "string" ||
		state !== getCookie(req, "gitlab_oauth_state") ||
		!state.startsWith(`${gitlabId}:`)
	) {
		return sendJson(res, 400, { error: "Invalid state" });
	}
	// Use internal URL for token exchange when GitLab is on same instance as Dokploy
	const baseUrl = gitlab.gitlabInternalUrl || gitlab.gitlabUrl;
	const gitlabUrl = new URL(baseUrl);

	const headers: HeadersInit = {
		"Content-Type": "application/x-www-form-urlencoded",
	};

	// In case of basic auth being present in the URL, we need to remove it from the URL
	// and add it to the Authorization header.
	if (gitlabUrl.username && gitlabUrl.password) {
		headers.Authorization = `Basic ${Buffer.from(`${gitlabUrl.username}:${gitlabUrl.password}`).toString("base64")}`;
	}

	const url =
		gitlabUrl.username && gitlabUrl.password
			? new URL(gitlabUrl, {
					...gitlabUrl,
					username: "",
					password: "",
				}).toString()
			: gitlabUrl.toString();

	const response = await fetch(`${url}/oauth/token`, {
		method: "POST",
		headers,
		body: new URLSearchParams({
			client_id: gitlab.applicationId as string,
			client_secret: gitlab.secret as string,
			code,
			grant_type: "authorization_code",
			redirect_uri: `${gitlab.redirectUri}?gitlabId=${gitlabId}`,
		}),
	});

	const result = await response.json();

	if (!result.access_token || !result.refresh_token) {
		return sendJson(res, 400, { error: "Missing or invalid code" });
	}

	const expiresAt = result.expires_in
		? Math.floor(Date.now() / 1000) + result.expires_in
		: null;
	await updateGitlab(gitlab.gitlabId, {
		accessToken: result.access_token,
		refreshToken: result.refresh_token,
		expiresAt,
	});

	return redirect(res, 307, "/dashboard/settings/git-providers");
}
