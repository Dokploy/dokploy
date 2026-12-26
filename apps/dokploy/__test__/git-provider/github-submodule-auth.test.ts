import { cloneGithubRepository } from "@dokploy/server/utils/providers/github";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockFindGithubById, mockGithubAuth } = vi.hoisted(() => ({
	mockFindGithubById: vi.fn(),
	mockGithubAuth: vi.fn(),
}));

vi.mock("@dokploy/server/services/github", () => ({
	findGithubById: mockFindGithubById,
}));

vi.mock("@octokit/auth-app", () => ({
	createAppAuth: vi.fn(),
}));

vi.mock("octokit", () => ({
	Octokit: vi.fn(function () {
		return { auth: mockGithubAuth };
	}),
}));

beforeEach(() => {
	vi.clearAllMocks();
	mockFindGithubById.mockResolvedValue({
		githubAppId: "app-id",
		githubPrivateKey: "private-key",
		githubInstallationId: "installation-id",
	});
	mockGithubAuth.mockResolvedValue({ token: "installation-token" });
});

const cloneCommand = (enableSubmodules: boolean, pullRequestNumber?: string) =>
	cloneGithubRepository({
		appName: "example-app",
		owner: "octo-org",
		repository: "private-repository",
		branch: "main",
		githubId: "github-provider",
		enableSubmodules,
		pullRequestNumber,
		serverId: null,
		outputPathOverride: "/tmp/example-app",
	});

describe("GitHub repository clone authentication", () => {
	it("authenticates HTTPS clones without storing the token in the remote URL", async () => {
		const command = await cloneCommand(false);
		expect(command).toContain("credential.https://github.com.helper=");
		expect(command).toContain("username=oauth2");
		expect(command).toContain("installation-token");
		expect(command).not.toContain("extraheader");
		expect(command).toContain(
			"https\\://github.com/octo-org/private-repository.git",
		);
		expect(command).not.toContain("installation-token@");
		expect(command).not.toContain("--recurse-submodules");
	});

	it("rewrites GitHub SSH submodule URLs to authenticated HTTPS", async () => {
		const command = await cloneCommand(true);

		expect(command).toContain("submodule update --init --depth 1");
		expect(command).toContain(
			"url.https://github.com/.insteadOf=git@github.com:",
		);
		expect(command).toContain(
			"url.https://github.com/.insteadOf=ssh://git@github.com/",
		);
		expect(command).toContain(
			"url.https://github.com/.insteadOf=ssh://git@github.com:22/",
		);
		expect(command).toContain("credential.https://github.com.helper=");
	});
	it("fetches a pull request head and authenticates its SSH submodules", async () => {
		const command = await cloneCommand(true, "42");
		expect(command).toContain("refs/pull/42/head");
		expect(command).toContain("checkout -q FETCH_HEAD");
		expect(command).toContain("credential.https://github.com.helper=");
		expect(command).toContain(
			"url.https://github.com/.insteadOf=git@github.com:",
		);
		expect(command).toContain("submodule update --init --depth 1");
		expect(command).not.toContain("extraheader");
	});

	it("does not update submodules when disabled for a pull request", async () => {
		const command = await cloneCommand(false, "42");
		expect(command).toContain("refs/pull/42/head");
		expect(command).not.toContain("submodule update");
	});
});
