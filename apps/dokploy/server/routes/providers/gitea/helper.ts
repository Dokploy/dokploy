import type { ServerResponse } from "node:http";
import { findGiteaById } from "@dokploy/server";
import { redirect } from "../../../http";

export interface Gitea {
	giteaId: string;
	gitProviderId: string;
	redirectUri: string | null;
	accessToken: string | null;
	refreshToken: string | null;
	expiresAt: number | null;
	giteaUrl: string;
	giteaInternalUrl: string | null;
	clientId: string | null;
	clientSecret: string | null;
	organizationName?: string;
	gitProvider: {
		name: string;
		gitProviderId: string;
		providerType: "github" | "gitlab" | "bitbucket" | "gitea" | "azure-devops";
		createdAt: string;
		organizationId: string;
		userId: string;
	};
}

export const findGitea = async (giteaId: string): Promise<Gitea | null> => {
	try {
		const gitea = await findGiteaById(giteaId);
		return gitea;
	} catch (findError) {
		console.error("Error finding Gitea provider:", findError);
		return null;
	}
};

export const redirectWithError = (res: ServerResponse, error: string) =>
	redirect(
		res,
		307,
		`/dashboard/settings/git-providers?error=${encodeURIComponent(error)}`,
	);
