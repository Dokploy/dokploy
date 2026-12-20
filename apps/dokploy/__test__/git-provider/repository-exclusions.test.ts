import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
	licensed: true,
	excluded: [] as { id: string; name: string }[],
	githubRepoId: 100,
}));

const providerRef = () => ({
	gitProviderId: "gp-1",
	organizationId: "org-1",
	excludedRepositories: state.excluded,
});

vi.mock("@dokploy/server/db", () => ({ db: {} }));

vi.mock("@dokploy/server/services/proprietary/license-key", () => ({
	hasValidLicense: vi.fn(async () => state.licensed),
}));

vi.mock("@dokploy/server/services/github", () => ({
	findGithubById: vi.fn(async () => ({
		githubId: "gh-1",
		gitProvider: providerRef(),
	})),
}));
vi.mock("@dokploy/server/services/gitlab", () => ({
	findGitlabById: vi.fn(async () => ({
		gitlabId: "gl-1",
		gitlabUrl: "https://gitlab.example.com",
		gitlabInternalUrl: null,
		accessToken: "gl-token",
		gitProvider: providerRef(),
	})),
}));
vi.mock("@dokploy/server/services/gitea", () => ({
	findGiteaById: vi.fn(async () => ({
		giteaId: "gt-1",
		giteaUrl: "https://gitea.example.com",
		giteaInternalUrl: null,
		accessToken: "gt-token",
		gitProvider: providerRef(),
	})),
}));
vi.mock("@dokploy/server/services/bitbucket", () => ({
	findBitbucketById: vi.fn(async () => ({
		bitbucketId: "bb-1",
		gitProvider: providerRef(),
	})),
}));

const reposGet = vi.fn(async () => ({ data: { id: state.githubRepoId } }));
vi.mock("@dokploy/server/utils/providers/github", () => ({
	authGithub: vi.fn(() => ({ rest: { repos: { get: reposGet } } })),
	getGithubRepositories: vi.fn(),
}));
vi.mock("@dokploy/server/utils/providers/gitlab", () => ({
	getGitlabRepositories: vi.fn(),
	refreshGitlabToken: vi.fn(),
}));
vi.mock("@dokploy/server/utils/providers/gitea", () => ({
	refreshGiteaToken: vi.fn(),
	getGiteaRepositories: vi.fn(),
}));
vi.mock("@dokploy/server/utils/providers/bitbucket", () => ({
	getBitbucketHeaders: vi.fn(() => ({})),
	getBitbucketRepositories: vi.fn(),
}));

const {
	assertRepositorySourceAllowed,
	assertServiceRepositoryAllowed,
	filterExcludedRepositories,
} = await import("@dokploy/server/services/repository-exclusions");

const fetchMock = vi.fn();
vi.stubGlobal("fetch", fetchMock);

beforeEach(() => {
	state.licensed = true;
	state.excluded = [];
	state.githubRepoId = 100;
	reposGet.mockClear();
	fetchMock.mockReset();
});

describe("filterExcludedRepositories", () => {
	const repos = [{ id: 1 }, { id: 2 }, { id: 3 }];

	it("drops excluded repositories by id", async () => {
		state.excluded = [{ id: "2", name: "acme/secret" }];
		const result = await filterExcludedRepositories(
			providerRef(),
			repos,
			(repo) => repo.id,
		);
		expect(result.map((repo) => repo.id)).toEqual([1, 3]);
	});

	it("keeps everything without a valid license", async () => {
		state.excluded = [{ id: "2", name: "acme/secret" }];
		state.licensed = false;
		const result = await filterExcludedRepositories(
			providerRef(),
			repos,
			(repo) => repo.id,
		);
		expect(result).toHaveLength(3);
	});
});

describe("assertRepositorySourceAllowed", () => {
	it("rejects selecting an excluded GitHub repository", async () => {
		state.excluded = [{ id: "100", name: "acme/secret" }];
		await expect(
			assertRepositorySourceAllowed(
				{ githubId: "gh-1", owner: "acme", repository: "secret" },
				{ githubId: null, owner: null, repository: null },
			),
		).rejects.toThrow("excluded");
	});

	it("still rejects after the repository was renamed", async () => {
		state.excluded = [{ id: "100", name: "acme/old-name" }];
		await expect(
			assertRepositorySourceAllowed(
				{ githubId: "gh-1", owner: "acme", repository: "new-name" },
				{},
			),
		).rejects.toThrow("excluded");
	});

	it("allows a non excluded repository", async () => {
		state.excluded = [{ id: "999", name: "acme/other" }];
		await expect(
			assertRepositorySourceAllowed(
				{ githubId: "gh-1", owner: "acme", repository: "public" },
				{},
			),
		).resolves.toBeUndefined();
	});

	it("lets a service keep its already selected excluded repository", async () => {
		state.excluded = [{ id: "100", name: "acme/secret" }];
		const current = { githubId: "gh-1", owner: "acme", repository: "secret" };
		await expect(
			assertRepositorySourceAllowed({ ...current }, current),
		).resolves.toBeUndefined();
		expect(reposGet).not.toHaveBeenCalled();
	});

	it("skips the provider API call when nothing is excluded", async () => {
		await assertRepositorySourceAllowed(
			{ githubId: "gh-1", owner: "acme", repository: "secret" },
			{},
		);
		expect(reposGet).not.toHaveBeenCalled();
	});

	it("does not enforce without a valid license", async () => {
		state.excluded = [{ id: "100", name: "acme/secret" }];
		state.licensed = false;
		await expect(
			assertRepositorySourceAllowed(
				{ githubId: "gh-1", owner: "acme", repository: "secret" },
				{},
			),
		).resolves.toBeUndefined();
	});

	it("checks GitLab by project id", async () => {
		state.excluded = [{ id: "55", name: "group/secret" }];
		await expect(
			assertRepositorySourceAllowed(
				{ gitlabId: "gl-1", gitlabProjectId: 55 },
				{},
			),
		).rejects.toThrow("excluded");
	});

	it("resolves the Gitea repository id", async () => {
		state.excluded = [{ id: "7", name: "acme/secret" }];
		fetchMock.mockResolvedValue({ ok: true, json: async () => ({ id: 7 }) });
		await expect(
			assertRepositorySourceAllowed(
				{ giteaId: "gt-1", giteaOwner: "acme", giteaRepository: "secret" },
				{},
			),
		).rejects.toThrow("excluded");
		expect(fetchMock).toHaveBeenCalledWith(
			"https://gitea.example.com/api/v1/repos/acme/secret",
			expect.anything(),
		);
	});

	it("resolves the Bitbucket repository uuid from the slug", async () => {
		state.excluded = [{ id: "{abc}", name: "ws/secret" }];
		fetchMock.mockResolvedValue({
			ok: true,
			json: async () => ({ uuid: "{abc}" }),
		});
		await expect(
			assertRepositorySourceAllowed(
				{
					bitbucketId: "bb-1",
					bitbucketOwner: "ws",
					bitbucketRepository: "Secret Repo",
					bitbucketRepositorySlug: "secret",
				},
				{},
			),
		).rejects.toThrow("excluded");
		expect(fetchMock).toHaveBeenCalledWith(
			"https://api.bitbucket.org/2.0/repositories/ws/secret",
			expect.anything(),
		);
	});

	it("rejects a GitLab path namespace that points to an excluded project", async () => {
		state.excluded = [{ id: "55", name: "group/secret" }];
		fetchMock.mockResolvedValue({ ok: true, json: async () => ({ id: 55 }) });
		await expect(
			assertRepositorySourceAllowed(
				{
					gitlabId: "gl-1",
					gitlabProjectId: 12,
					gitlabPathNamespace: "group/secret",
				},
				{},
			),
		).rejects.toThrow("excluded");
		expect(fetchMock).toHaveBeenCalledWith(
			"https://gitlab.example.com/api/v4/projects/group%2Fsecret",
			expect.anything(),
		);
	});

	it("rejects switching the source type back to an excluded repository", async () => {
		state.excluded = [{ id: "100", name: "acme/secret" }];
		await expect(
			assertRepositorySourceAllowed(
				{ sourceType: "github" },
				{
					sourceType: "docker",
					githubId: "gh-1",
					owner: "acme",
					repository: "secret",
				},
			),
		).rejects.toThrow("excluded");
	});

	it("wraps provider lookup failures in a clear error", async () => {
		state.excluded = [{ id: "100", name: "acme/secret" }];
		reposGet.mockRejectedValueOnce(new Error("Not Found"));
		await expect(
			assertRepositorySourceAllowed(
				{ githubId: "gh-1", owner: "acme", repository: "gone" },
				{},
			),
		).rejects.toThrow("Could not verify the repository");
	});
});

describe("assertServiceRepositoryAllowed", () => {
	it("rejects copying a service on an excluded repository", async () => {
		state.excluded = [{ id: "100", name: "acme/secret" }];
		await expect(
			assertServiceRepositoryAllowed({
				sourceType: "github",
				githubId: "gh-1",
				owner: "acme",
				repository: "secret",
			}),
		).rejects.toThrow("excluded");
	});

	it("ignores leftover fields of a provider the service no longer uses", async () => {
		state.excluded = [{ id: "100", name: "acme/secret" }];
		await expect(
			assertServiceRepositoryAllowed({
				sourceType: "docker",
				githubId: "gh-1",
				owner: "acme",
				repository: "secret",
			}),
		).resolves.toBeUndefined();
	});

	it("does not fail a duplicate when an existing repository can't be resolved", async () => {
		state.excluded = [{ id: "100", name: "acme/secret" }];
		reposGet.mockRejectedValueOnce(new Error("Not Found"));
		await expect(
			assertServiceRepositoryAllowed({
				sourceType: "github",
				githubId: "gh-1",
				owner: "acme",
				repository: "deleted",
			}),
		).resolves.toBeUndefined();
	});

	it("blocks a duplicate of a stored excluded GitLab project even if the path lookup fails", async () => {
		state.excluded = [{ id: "12", name: "group/secret" }];
		fetchMock.mockRejectedValueOnce(new Error("Network down"));
		await expect(
			assertServiceRepositoryAllowed({
				sourceType: "gitlab",
				gitlabId: "gl-1",
				gitlabProjectId: 12,
				gitlabPathNamespace: "group/secret",
			}),
		).rejects.toThrow("excluded");
		expect(fetchMock).not.toHaveBeenCalled();
	});
});

describe("legacy Bitbucket services without a stored slug", () => {
	it("are not treated as a new selection when the form sends the name as slug", async () => {
		state.excluded = [{ id: "{abc}", name: "ws/secret" }];
		const current = {
			bitbucketId: "bb-1",
			bitbucketOwner: "ws",
			bitbucketRepository: "secret",
			bitbucketRepositorySlug: null,
		};
		await expect(
			assertRepositorySourceAllowed(
				{ ...current, bitbucketRepositorySlug: "secret" },
				current,
			),
		).resolves.toBeUndefined();
		expect(fetchMock).not.toHaveBeenCalled();
	});
});
