import { beforeEach, describe, expect, it, vi } from "vitest";

const calls: string[] = [];

const mocks = vi.hoisted(() => ({
	lockPreview: vi.fn(),
	findApplicationById: vi.fn(),
	syncPullRequestComment: vi.fn(),
}));

vi.mock("@dokploy/server/db", () => {
	const tx = {
		select: () => ({
			from: () => ({
				where: () => ({
					for: mocks.lockPreview,
				}),
			}),
		}),
		delete: () => ({
			where: async () => {
				calls.push("deleteRow");
			},
		}),
	};
	return {
		db: {
			transaction: async (run: (tx: unknown) => Promise<unknown>) => run(tx),
			query: {
				previewDeployments: {
					findFirst: vi.fn().mockResolvedValue({
						previewDeploymentId: "pd-1",
						applicationId: "app-1",
						appName: "preview-app-abc123",
						pullRequestNumber: "42",
					}),
				},
			},
		},
	};
});

vi.mock("@dokploy/server/services/application", () => ({
	findApplicationById: mocks.findApplicationById,
}));

vi.mock("@dokploy/server/services/preview-pull-request-comment", () => ({
	syncPullRequestComment: mocks.syncPullRequestComment,
}));

vi.mock("@dokploy/server/services/deployment", () => ({
	removeDeploymentsByPreviewDeploymentId: async () => {
		calls.push("removeDeployments");
	},
}));

vi.mock("@dokploy/server/utils/servers/remote-docker", () => ({
	getRemoteDocker: async () => ({
		getService: (appName: string) => ({
			remove: async () => {
				calls.push(`removeService:${appName}`);
			},
		}),
	}),
}));

vi.mock("@dokploy/server/utils/filesystem/directory", () => ({
	removeDirectoryCode: async () => {
		calls.push("removeDirectoryCode");
	},
}));

vi.mock("@dokploy/server/utils/traefik/application", () => ({
	removeTraefikConfig: async () => {
		calls.push("removeTraefikConfig");
	},
}));

vi.mock("@dokploy/server/utils/traefik/domain", () => ({
	manageDomain: vi.fn(),
}));
vi.mock("@dokploy/server/utils/providers/github", () => ({
	authGithub: vi.fn(),
}));
vi.mock("@dokploy/server/services/domain", () => ({ createDomain: vi.fn() }));
vi.mock("@dokploy/server/services/github", () => ({
	findGithubById: vi.fn(),
}));
vi.mock("@dokploy/server/services/web-server-settings", () => ({
	getWebServerSettings: vi.fn(),
}));
vi.mock("@dokploy/server/templates", () => ({ generatePassword: vi.fn() }));

import { removePreviewDeployment } from "@dokploy/server/services/preview-deployment";

describe("removePreviewDeployment", () => {
	beforeEach(() => {
		calls.length = 0;
		vi.clearAllMocks();
		mocks.lockPreview.mockResolvedValue([{ id: "pd-1" }]);
		mocks.findApplicationById.mockResolvedValue({
			applicationId: "app-1",
			appName: "app",
			serverId: "server-1",
			githubId: null,
		});
		mocks.syncPullRequestComment.mockImplementation(async () => {
			calls.push("syncComment");
		});
	});

	it("removes the Swarm service before deleting the preview row", async () => {
		await removePreviewDeployment("pd-1");

		expect(calls).toEqual([
			"removeService:preview-app-abc123",
			"deleteRow",
			"removeDeployments",
			"removeDirectoryCode",
			"removeTraefikConfig",
		]);
	});

	it("redraws the shared comment without the removed preview", async () => {
		mocks.findApplicationById.mockResolvedValue({
			applicationId: "app-1",
			appName: "app",
			serverId: "server-1",
			githubId: "gh-1",
			owner: "acme",
			repository: "web",
		});

		await removePreviewDeployment("pd-1");

		expect(calls.indexOf("syncComment")).toBeGreaterThan(
			calls.indexOf("deleteRow"),
		);
		expect(mocks.syncPullRequestComment).toHaveBeenCalledWith({
			githubId: "gh-1",
			owner: "acme",
			repository: "web",
			pullRequestNumber: "42",
		});
	});

	it("leaves the comment alone when the preview was already removed", async () => {
		mocks.findApplicationById.mockResolvedValue({
			applicationId: "app-1",
			appName: "app",
			serverId: "server-1",
			githubId: "gh-1",
			owner: "acme",
			repository: "web",
		});
		mocks.lockPreview.mockResolvedValue([]);

		await removePreviewDeployment("pd-1");

		expect(mocks.syncPullRequestComment).not.toHaveBeenCalled();
	});

	it("leaves the comment alone when asked to skip the sync", async () => {
		mocks.findApplicationById.mockResolvedValue({
			applicationId: "app-1",
			appName: "app",
			serverId: "server-1",
			githubId: "gh-1",
			owner: "acme",
			repository: "web",
		});

		await removePreviewDeployment("pd-1", { syncComment: false });

		expect(calls).toContain("deleteRow");
		expect(mocks.syncPullRequestComment).not.toHaveBeenCalled();
	});
});
