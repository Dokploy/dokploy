import { beforeEach, describe, expect, it, vi } from "vitest";

// cloneGithubRepository builds a shell command; the only thing under test here
// is which host ends up in the clone URL, so the app auth is stubbed out.
const mockFindGithubById = vi.hoisted(() => vi.fn());

vi.mock("@dokploy/server/services/github", () => ({
	findGithubById: mockFindGithubById,
}));

vi.mock("@octokit/auth-app", () => ({
	createAppAuth: vi.fn(),
}));

vi.mock("octokit", () => ({
	Octokit: class {
		auth = async () => ({ token: "gh-token" });
	},
}));

const { cloneGithubRepository } = await import(
	"@dokploy/server/utils/providers/github"
);

const provider = (githubUrl: string) => ({
	githubId: "gh-1",
	githubUrl,
	githubAppId: 1,
	githubPrivateKey: "key",
	githubInstallationId: "42",
});

const clone = async (enableSubmodules = false) => {
	const command = await cloneGithubRepository({
		appName: "my-app",
		owner: "acme",
		repository: "web",
		branch: "main",
		githubId: "gh-1",
		enableSubmodules,
		serverId: null,
	});
	return command.replace(/\\/g, "");
};

const expectCloneAuthentication = (command: string, host: string) => {
	const cloneUrl = `https://${host}/acme/web.git`;

	expect(command).toContain(`credential.https://${host}.helper=`);
	expect(command).toContain("username=oauth2");
	expect(command).toContain("gh-token");
	expect(command).toContain(`clone --branch main --depth 1 ${cloneUrl}`);
	expect(command).not.toContain("extraheader");
	expect(command).not.toMatch(/https:\/\/[^/\s'"]+@/);
};

describe("cloneGithubRepository host", () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it("clones from github.com for a default provider", async () => {
		mockFindGithubById.mockResolvedValue(provider("https://github.com"));

		const command = await clone();

		expectCloneAuthentication(command, "github.com");
		expect(command).not.toContain("ghe.com");
	});

	it("clones from the Enterprise host, not github.com", async () => {
		mockFindGithubById.mockResolvedValue(provider("https://acme.ghe.com"));

		const command = await clone();

		expectCloneAuthentication(command, "acme.ghe.com");
		expect(command).not.toContain("github.com");
	});

	it("clones from a self-hosted Enterprise Server host", async () => {
		mockFindGithubById.mockResolvedValue(
			provider("https://github.corp.acme.com"),
		);

		const command = await clone();

		expectCloneAuthentication(command, "github.corp.acme.com");
	});

	it("keeps an explicit port in the clone host", async () => {
		mockFindGithubById.mockResolvedValue(
			provider("https://github.acme.com:8443"),
		);

		const command = await clone();

		expectCloneAuthentication(command, "github.acme.com:8443");
	});

	it("matches SSH submodules by hostname without the HTTPS port", async () => {
		mockFindGithubById.mockResolvedValue(
			provider("https://github.acme.com:8443"),
		);

		const command = await clone(true);

		expect(command).toContain(
			"url.https://github.acme.com:8443/.insteadOf=git@github.acme.com:",
		);
		expect(command).toContain(`case "$ssh_host" in '''github.acme.com''') ;;`);
		expect(command).not.toContain("git@github.acme.com:8443:");
		expect(command).not.toContain(
			`case "$ssh_host" in '''github.acme.com:8443''') ;;`,
		);
	});

	it("falls back to github.com for a provider stored before this feature", async () => {
		mockFindGithubById.mockResolvedValue(provider(""));

		const command = await clone();

		expectCloneAuthentication(command, "github.com");
	});
});
