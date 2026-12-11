import { db } from "@dokploy/server/db";
import {
	type ExcludedRepository,
	gitProvider,
} from "@dokploy/server/db/schema";
import { findBitbucketById } from "@dokploy/server/services/bitbucket";
import { findGiteaById } from "@dokploy/server/services/gitea";
import { findGithubById } from "@dokploy/server/services/github";
import { findGitlabById } from "@dokploy/server/services/gitlab";
import { hasValidLicense } from "@dokploy/server/services/proprietary/license-key";
import {
	getBitbucketHeaders,
	getBitbucketRepositories,
} from "@dokploy/server/utils/providers/bitbucket";
import {
	getGiteaRepositories,
	refreshGiteaToken,
} from "@dokploy/server/utils/providers/gitea";
import {
	authGithub,
	getGithubRepositories,
} from "@dokploy/server/utils/providers/github";
import {
	getGitlabRepositories,
	refreshGitlabToken,
} from "@dokploy/server/utils/providers/gitlab";
import { TRPCError } from "@trpc/server";
import { eq } from "drizzle-orm";

type ExclusionScope = {
	organizationId: string;
	excludedRepositories: ExcludedRepository[];
};

export const getActiveRepositoryExclusions = async (
	provider: ExclusionScope,
): Promise<Set<string>> => {
	if (provider.excludedRepositories.length === 0) return new Set();
	if (!(await hasValidLicense(provider.organizationId))) return new Set();
	return new Set(provider.excludedRepositories.map((repo) => repo.id));
};

export const filterExcludedRepositories = async <T>(
	provider: ExclusionScope,
	repositories: T[],
	getId: (repository: T) => string | number,
) => {
	const excluded = await getActiveRepositoryExclusions(provider);
	if (excluded.size === 0) return repositories;
	return repositories.filter((repo) => !excluded.has(String(getId(repo))));
};

class RepositoryLookupError extends TRPCError {
	constructor(cause: unknown) {
		super({
			code: "BAD_REQUEST",
			message: `Could not verify the repository with the Git provider: ${cause instanceof Error ? cause.message : String(cause)}`,
		});
	}
}

// Resolving ids costs a provider API call, so it only runs when the provider has active exclusions.
const assertNotExcluded = async (
	provider: ExclusionScope,
	resolveIds: () => Promise<(string | number)[]>,
	knownIds: (string | number)[] = [],
) => {
	const excluded = await getActiveRepositoryExclusions(provider);
	if (excluded.size === 0) return;
	const assertIds = (ids: (string | number)[]) => {
		if (ids.some((id) => excluded.has(String(id)))) {
			throw new TRPCError({
				code: "FORBIDDEN",
				message: "This repository is excluded from this Git provider",
			});
		}
	};
	assertIds(knownIds);
	let ids: (string | number)[];
	try {
		ids = await resolveIds();
	} catch (error) {
		throw new RepositoryLookupError(error);
	}
	assertIds(ids);
};

const fetchRepositoryJson = async (url: string, headers: HeadersInit) => {
	const response = await fetch(url, { headers });
	if (!response.ok) {
		throw new TRPCError({
			code: "BAD_REQUEST",
			message: `Failed to fetch repository: ${response.statusText}`,
		});
	}
	return response.json();
};

export const assertGithubRepositoryAllowed = async (
	githubId: string,
	owner: string,
	repo: string,
) => {
	const github = await findGithubById(githubId);
	await assertNotExcluded(github.gitProvider, async () => {
		const { data } = await authGithub(github).rest.repos.get({ owner, repo });
		return [data.id];
	});
};

// The clone uses the path namespace, not the project id, so both have to be checked.
export const assertGitlabRepositoryAllowed = async (
	gitlabId: string,
	projectId: number | null | undefined,
	pathNamespace: string | null | undefined,
) => {
	const gitlab = await findGitlabById(gitlabId);
	await assertNotExcluded(
		gitlab.gitProvider,
		async () => {
			if (!pathNamespace) return [];
			await refreshGitlabToken(gitlabId);
			const refreshed = await findGitlabById(gitlabId);
			const baseUrl = (
				refreshed.gitlabInternalUrl || refreshed.gitlabUrl
			).replace(/\/+$/, "");
			const data = await fetchRepositoryJson(
				`${baseUrl}/api/v4/projects/${encodeURIComponent(pathNamespace)}`,
				{ Authorization: `Bearer ${refreshed.accessToken}` },
			);
			return [data.id];
		},
		projectId ? [projectId] : [],
	);
};

export const assertGiteaRepositoryAllowed = async (
	giteaId: string,
	owner: string,
	repo: string,
) => {
	const gitea = await findGiteaById(giteaId);
	await assertNotExcluded(gitea.gitProvider, async () => {
		await refreshGiteaToken(giteaId);
		const refreshed = await findGiteaById(giteaId);
		const baseUrl = (refreshed.giteaInternalUrl || refreshed.giteaUrl).replace(
			/\/+$/,
			"",
		);
		const data = await fetchRepositoryJson(
			`${baseUrl}/api/v1/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
			{
				Accept: "application/json",
				Authorization: `token ${refreshed.accessToken}`,
			},
		);
		return [data.id];
	});
};

export const assertBitbucketRepositoryAllowed = async (
	bitbucketId: string,
	owner: string,
	repo: string,
) => {
	const bitbucket = await findBitbucketById(bitbucketId);
	await assertNotExcluded(bitbucket.gitProvider, async () => {
		const data = await fetchRepositoryJson(
			`https://api.bitbucket.org/2.0/repositories/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
			getBitbucketHeaders(bitbucket),
		);
		return [data.uuid];
	});
};

type RepositorySource = {
	sourceType?: string | null;
	githubId?: string | null;
	owner?: string | null;
	repository?: string | null;
	gitlabId?: string | null;
	gitlabProjectId?: number | null;
	gitlabPathNamespace?: string | null;
	bitbucketId?: string | null;
	bitbucketOwner?: string | null;
	bitbucketRepository?: string | null;
	bitbucketRepositorySlug?: string | null;
	giteaId?: string | null;
	giteaOwner?: string | null;
	giteaRepository?: string | null;
};

// Only a newly selected repository is checked: services already on an excluded repository keep working.
export const assertRepositorySourceAllowed = async (
	input: RepositorySource,
	current: RepositorySource,
) => {
	const next = <K extends keyof RepositorySource>(key: K) =>
		input[key] === undefined ? current[key] : input[key];
	// Switching the source type back to a provider reactivates the repository fields left on the service.
	const changed = (sourceType: string, keys: (keyof RepositorySource)[]) =>
		(input.sourceType === sourceType && current.sourceType !== sourceType) ||
		keys.some((key) => input[key] !== undefined && input[key] !== current[key]);

	if (changed("github", ["githubId", "owner", "repository"])) {
		const githubId = next("githubId");
		const owner = next("owner");
		const repository = next("repository");
		if (githubId && owner && repository) {
			await assertGithubRepositoryAllowed(githubId, owner, repository);
		}
	}

	if (
		changed("gitlab", ["gitlabId", "gitlabProjectId", "gitlabPathNamespace"])
	) {
		const gitlabId = next("gitlabId");
		const projectId = next("gitlabProjectId");
		const pathNamespace = next("gitlabPathNamespace");
		if (gitlabId && (projectId || pathNamespace)) {
			await assertGitlabRepositoryAllowed(gitlabId, projectId, pathNamespace);
		}
	}

	// Services saved before the slug column have it null, and the form sends the repository name instead.
	const bitbucketRepository =
		next("bitbucketRepositorySlug") || next("bitbucketRepository");
	if (
		changed("bitbucket", ["bitbucketId", "bitbucketOwner"]) ||
		bitbucketRepository !==
			(current.bitbucketRepositorySlug || current.bitbucketRepository)
	) {
		const bitbucketId = next("bitbucketId");
		const owner = next("bitbucketOwner");
		const repository = bitbucketRepository;
		if (bitbucketId && owner && repository) {
			await assertBitbucketRepositoryAllowed(bitbucketId, owner, repository);
		}
	}

	if (changed("gitea", ["giteaId", "giteaOwner", "giteaRepository"])) {
		const giteaId = next("giteaId");
		const owner = next("giteaOwner");
		const repository = next("giteaRepository");
		if (giteaId && owner && repository) {
			await assertGiteaRepositoryAllowed(giteaId, owner, repository);
		}
	}
};

// Unfiltered on purpose: the exclusions modal has to show excluded repositories to un-exclude them.
export const listRepositoriesForExclusion = async (
	gitProviderId: string,
): Promise<ExcludedRepository[]> => {
	const provider = await db.query.gitProvider.findFirst({
		where: eq(gitProvider.gitProviderId, gitProviderId),
		with: { github: true, gitlab: true, gitea: true, bitbucket: true },
	});

	if (provider?.github) {
		const repositories = await getGithubRepositories(provider.github.githubId);
		return repositories.map((repo) => ({
			id: String(repo.id),
			name: repo.full_name,
		}));
	}
	if (provider?.gitlab) {
		const repositories = await getGitlabRepositories(provider.gitlab.gitlabId);
		return repositories.map((repo) => ({
			id: String(repo.id),
			name: repo.url,
		}));
	}
	if (provider?.gitea) {
		const repositories = await getGiteaRepositories(provider.gitea.giteaId);
		return repositories.map((repo) => ({
			id: String(repo.id),
			name: repo.url,
		}));
	}
	if (provider?.bitbucket) {
		const repositories = await getBitbucketRepositories(
			provider.bitbucket.bitbucketId,
		);
		return repositories.map((repo) => ({
			id: repo.uuid,
			name: `${repo.owner.username}/${repo.slug}`,
		}));
	}
	return [];
};

export const omitRepositoryExclusions = <
	T extends { excludedRepositories: unknown },
>({
	excludedRepositories: _,
	...provider
}: T) => provider;

// A copy of a service is a new selection of its repository, unlike the original which keeps it.
// Only a confirmed match blocks: an unreachable repository must not fail a whole project duplicate.
export const assertServiceRepositoryAllowed = async (
	service: RepositorySource,
) => {
	try {
		await assertRepositorySourceAllowed(
			{ sourceType: service.sourceType },
			{ ...service, sourceType: null },
		);
	} catch (error) {
		if (!(error instanceof RepositoryLookupError)) throw error;
	}
};
