import { describe, expect, it } from "vitest";
import { getRepositoryUrl } from "~/components/shared/repository-url";

type Source = Parameters<typeof getRepositoryUrl>[0];

const link = (source: Partial<Source>) =>
	getRepositoryUrl({
		sourceType: "github",
		owner: null,
		repository: null,
		gitlabPathNamespace: null,
		bitbucketOwner: null,
		bitbucketRepository: null,
		bitbucketRepositorySlug: null,
		giteaOwner: null,
		giteaRepository: null,
		azureDevopsProject: null,
		azureDevopsRepository: null,
		customGitUrl: null,
		github: null,
		gitlab: null,
		gitea: null,
		azureDevops: null,
		...source,
	});

const custom = (customGitUrl: string) =>
	link({ sourceType: "git", customGitUrl });

describe("repository link", () => {
	it("points to the repository on every provider", () => {
		expect(
			link({
				owner: "Dokploy",
				repository: "dokploy",
				github: { githubUrl: "https://github.com" },
			}),
		).toBe("https://github.com/Dokploy/dokploy");
		expect(
			link({
				sourceType: "gitlab",
				gitlabPathNamespace: "group/sub/app",
				gitlab: { gitlabUrl: "https://git.example.com/" },
			}),
		).toBe("https://git.example.com/group/sub/app");
		expect(
			link({
				sourceType: "bitbucket",
				bitbucketOwner: "team",
				bitbucketRepository: "My App",
				bitbucketRepositorySlug: "my-app",
			}),
		).toBe("https://bitbucket.org/team/my-app");
		expect(
			link({
				sourceType: "gitea",
				giteaOwner: "me",
				giteaRepository: "app",
				gitea: { giteaUrl: "http://gitea.local:3001" },
			}),
		).toBe("http://gitea.local:3001/me/app");
		expect(
			link({
				sourceType: "azure-devops",
				azureDevopsProject: "My Project",
				azureDevopsRepository: "app",
				azureDevops: { organizationUrl: "https://dev.azure.com/org" },
			}),
		).toBe("https://dev.azure.com/org/My%20Project/_git/app");
	});

	it("turns clone URLs into web ones", () => {
		const web = "https://github.com/owner/repo";
		expect(custom("https://github.com/owner/repo.git")).toBe(web);
		expect(custom("https://github.com/owner/repo/")).toBe(web);
		expect(custom("git@github.com:owner/repo.git")).toBe(web);
		expect(custom("ssh://git@github.com:22/owner/repo.git")).toBe(web);
		expect(custom("https://git.example.com")).toBe("https://git.example.com/");
		expect(custom("http://git.local:3000/owner/repo.git")).toBe(
			"http://git.local:3000/owner/repo",
		);
	});

	it("never shows credentials from the clone URL", () => {
		expect(
			custom("https://user:secret@github.com/owner/repo.git?token=x"),
		).toBe("https://github.com/owner/repo");
	});

	it("has no link without a repository or a web address", () => {
		expect(link({})).toBeUndefined();
		expect(link({ owner: "a", repository: "b" })).toBeUndefined();
		expect(link({ sourceType: "docker" })).toBeUndefined();
		expect(custom("/srv/git/repo.git")).toBeUndefined();
		expect(custom("javascript:alert(1)")).toBeUndefined();
	});
});
