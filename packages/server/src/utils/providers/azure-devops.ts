import { join } from "node:path";
import { paths } from "@dokploy/server/constants";
import type { apiFindAzureDevopsBranches } from "@dokploy/server/db/schema";
import {
	type AzureDevops,
	findAzureDevopsById,
} from "@dokploy/server/services/azure-devops";
import { TRPCError } from "@trpc/server";
import { quote } from "shell-quote";
import type { z } from "zod";
import { getGitTokenAuthConfig } from "./git-auth";

// 5.0 is the newest version Azure DevOps Server 2019 understands.
const API_VERSION = "5.0";

const azureFetch = async (
	provider: Pick<AzureDevops, "organizationUrl" | "personalAccessToken">,
	path: string,
) => {
	const response = await fetch(
		`${provider.organizationUrl}${path}${path.includes("?") ? "&" : "?"}api-version=${API_VERSION}`,
		{
			headers: {
				Accept: "application/json",
				Authorization: `Basic ${Buffer.from(`:${provider.personalAccessToken}`).toString("base64")}`,
			},
		},
	);
	// Azure answers an invalid PAT with a 203 sign-in HTML page instead of 401.
	if (response.status === 203) {
		throw new TRPCError({
			code: "BAD_REQUEST",
			message: "Azure DevOps rejected the Personal Access Token",
		});
	}
	if (!response.ok) {
		throw new TRPCError({
			code: "BAD_REQUEST",
			message: `Azure DevOps request failed: ${response.status} ${response.statusText}`,
		});
	}
	return response.json();
};

const getCloneUrl = (
	provider: AzureDevops,
	project: string,
	repository: string,
) =>
	`${provider.organizationUrl}/${encodeURIComponent(project)}/_git/${encodeURIComponent(repository)}`;

export const getAzureDevopsRepositories = async (azureDevopsId?: string) => {
	if (!azureDevopsId) {
		return [];
	}
	const provider = await findAzureDevopsById(azureDevopsId);
	const data = await azureFetch(provider, "/_apis/git/repositories");

	return data.value.map((repo: any) => ({
		id: repo.id as string,
		name: repo.name as string,
		project: repo.project.name as string,
	})) as { id: string; name: string; project: string }[];
};

export const getAzureDevopsBranches = async (
	input: z.infer<typeof apiFindAzureDevopsBranches>,
) => {
	if (!input.azureDevopsId) {
		return [];
	}
	const provider = await findAzureDevopsById(input.azureDevopsId);
	const data = await azureFetch(
		provider,
		`/${encodeURIComponent(input.project)}/_apis/git/repositories/${encodeURIComponent(input.repository)}/refs?filter=heads/`,
	);

	return data.value.map((ref: any) => ({
		name: (ref.name as string).replace("refs/heads/", ""),
		commit: { id: ref.objectId as string },
	})) as { name: string; commit: { id: string } }[];
};

export const testAzureDevopsConnection = async (
	provider: Pick<AzureDevops, "organizationUrl" | "personalAccessToken">,
) => {
	const data = await azureFetch(provider, "/_apis/git/repositories");
	return data.value.length as number;
};

interface CloneAzureDevopsRepository {
	appName: string;
	azureDevopsId: string | null;
	azureDevopsProject: string | null;
	azureDevopsRepository: string | null;
	azureDevopsBranch: string | null;
	enableSubmodules: boolean;
	serverId: string | null;
	type?: "application" | "compose";
	outputPathOverride?: string;
}

export const cloneAzureDevopsRepository = async ({
	type = "application",
	...entity
}: CloneAzureDevopsRepository) => {
	let command = "set -e;";
	const {
		appName,
		azureDevopsId,
		azureDevopsProject,
		azureDevopsRepository,
		azureDevopsBranch,
		enableSubmodules,
		serverId,
		outputPathOverride,
	} = entity;
	const { APPLICATIONS_PATH, COMPOSE_PATH } = paths(!!serverId);

	if (!azureDevopsId || !azureDevopsProject || !azureDevopsRepository) {
		command += `echo "Error: ❌ Azure DevOps repository not configured"; exit 1;`;
		return command;
	}

	const provider = await findAzureDevopsById(azureDevopsId);
	const basePath = type === "compose" ? COMPOSE_PATH : APPLICATIONS_PATH;
	const outputPath = outputPathOverride ?? join(basePath, appName, "code");
	const cloneUrl = getCloneUrl(
		provider,
		azureDevopsProject,
		azureDevopsRepository,
	);

	command += `rm -rf ${outputPath};`;
	command += `mkdir -p ${outputPath};`;
	command += `echo ${quote([`Cloning Repo ${cloneUrl} to ${outputPath}: ✅`])};`;
	command += `git ${getGitTokenAuthConfig(cloneUrl, provider.personalAccessToken)} clone --branch ${quote([String(azureDevopsBranch ?? "")])} --depth 1 ${enableSubmodules ? "--recurse-submodules" : ""} ${quote([cloneUrl])} ${quote([outputPath])} --progress;`;
	return command;
};
