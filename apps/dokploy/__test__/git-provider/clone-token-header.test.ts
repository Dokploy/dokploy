import { parse } from "shell-quote";
import { describe, expect, it, vi } from "vitest";

vi.mock("@dokploy/server/services/github", () => ({
	findGithubById: vi.fn(async () => ({
		githubId: "gh-1",
		githubUrl: "https://github.com",
		githubAppId: 1,
		githubPrivateKey: "key",
		githubInstallationId: "42",
	})),
}));

vi.mock("@octokit/auth-app", () => ({
	createAppAuth: vi.fn(),
}));

vi.mock("octokit", () => ({
	Octokit: class {
		auth = async () => ({ token: "gh-token" });
	},
}));

vi.mock("@dokploy/server/services/gitlab", () => ({
	findGitlabById: vi.fn(async () => ({
		gitlabId: "gl-1",
		gitlabUrl: "https://gitlab.example.com",
		gitlabInternalUrl: null,
		accessToken: "gl-token",
		expiresAt: Math.floor(Date.now() / 1000) + 3600,
	})),
	updateGitlab: vi.fn(),
}));

vi.mock("@dokploy/server/services/gitea", () => ({
	findGiteaById: vi.fn(async () => ({
		giteaId: "gt-1",
		giteaUrl: "https://gitea.example.com:3000",
		giteaInternalUrl: null,
		accessToken: "gt-token",
	})),
	updateGitea: vi.fn(),
}));

vi.mock("@dokploy/server/services/azure-devops", () => ({
	findAzureDevopsById: vi.fn(async () => ({
		azureDevopsId: "az-1",
		organizationUrl: "https://dev.azure.com/acme",
		personalAccessToken: "az-token",
	})),
}));

const { cloneGithubRepository } = await import(
	"@dokploy/server/utils/providers/github"
);
const { cloneGitlabRepository } = await import(
	"@dokploy/server/utils/providers/gitlab"
);
const { cloneGiteaRepository } = await import(
	"@dokploy/server/utils/providers/gitea"
);

const { cloneAzureDevopsRepository } = await import(
	"@dokploy/server/utils/providers/azure-devops"
);

const base = { appName: "my-app", enableSubmodules: true, serverId: null };

describe("clone commands keep the token out of the URL (#5618, #6228)", () => {
	it.each([
		{
			provider: "github",
			token: "gh-token",
			origin: "https://github.com",
			url: "https://github.com/acme/web.git",
			build: () =>
				cloneGithubRepository({
					...base,
					owner: "acme",
					repository: "web",
					branch: "main",
					githubId: "gh-1",
				}),
		},
		{
			provider: "gitlab",
			token: "gl-token",
			origin: "https://gitlab.example.com",
			url: "https://gitlab.example.com/acme/web.git",
			build: () =>
				cloneGitlabRepository({
					...base,
					gitlabBranch: "main",
					gitlabId: "gl-1",
					gitlabPathNamespace: "acme/web",
					gitlabOwner: "acme",
					gitlabRepository: "web",
				} as Parameters<typeof cloneGitlabRepository>[0]),
		},
		{
			provider: "gitea",
			token: "gt-token",
			origin: "https://gitea.example.com:3000",
			url: "https://gitea.example.com:3000/acme/web.git",
			build: () =>
				cloneGiteaRepository({
					...base,
					giteaBranch: "main",
					giteaId: "gt-1",
					giteaOwner: "acme",
					giteaRepository: "web",
				}),
		},
		{
			provider: "azure-devops",
			token: "az-token",
			origin: "https://dev.azure.com",
			url: "https://dev.azure.com/acme/My%20Project/_git/web",
			build: () =>
				cloneAzureDevopsRepository({
					...base,
					azureDevopsId: "az-1",
					azureDevopsProject: "My Project",
					azureDevopsRepository: "web",
					azureDevopsBranch: "main",
				}),
		},
	])(
		"$provider sends the token via an origin-scoped credential helper",
		async ({ token, origin, url, build }) => {
			const command = await build();
			const tokens = parse(command).filter(
				(t): t is string => typeof t === "string",
			);

			// No Authorization extraHeader: git-lfs would send it on top of
			// the header in Gitea's LFS download actions (#6228).
			expect(command).not.toContain("extraHeader");
			expect(command).not.toContain("Authorization");
			expect(command).not.toContain(`${token}@`);
			// An empty helper first clears saved credentials for this
			// origin, so the selected token is the one used.
			const helperIndex = tokens.indexOf(
				`credential.${origin}.helper=!f() { test "$1" = get && printf 'username=oauth2\\npassword=%s\\n' '${token}'; }; f`,
			);
			expect(helperIndex).toBeGreaterThan(-1);
			expect(tokens.indexOf(`credential.${origin}.helper=`)).toBe(
				helperIndex - 2,
			);
			expect(tokens).toContain(url);
			expect(url).not.toContain(token);
		},
	);
});
