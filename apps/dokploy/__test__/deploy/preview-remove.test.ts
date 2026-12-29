import { beforeEach, describe, expect, it, vi } from "vitest";

const calls: string[] = [];

vi.mock("@dokploy/server/db", () => {
	const tx = {
		select: () => ({
			from: () => ({
				where: () => ({
					for: async () => [{ id: "pd-1" }],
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
					}),
				},
			},
		},
	};
});

vi.mock("@dokploy/server/services/application", () => ({
	findApplicationById: vi.fn().mockResolvedValue({
		applicationId: "app-1",
		appName: "app",
		serverId: "server-1",
	}),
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
vi.mock("@dokploy/server/utils/process/execAsync", () => ({
	execAsync: vi.fn(),
	execAsyncRemote: vi.fn(async (serverId: string, command: string) => {
		if (command.includes("docker volume rm")) {
			calls.push(`removeVolumes:${serverId}`);
			expect(command).toContain("preview-app-abc123-");
		}
	}),
}));
vi.mock("@dokploy/server/services/domain", () => ({ createDomain: vi.fn() }));
vi.mock("@dokploy/server/services/github", () => ({
	commentPreviewStatus: vi.fn(),
}));
vi.mock("@dokploy/server/services/web-server-settings", () => ({
	getWebServerSettings: vi.fn(),
}));
vi.mock("@dokploy/server/templates", () => ({ generatePassword: vi.fn() }));

import { removePreviewDeployment } from "@dokploy/server/services/preview-deployment";

describe("removePreviewDeployment", () => {
	beforeEach(() => {
		calls.length = 0;
	});

	it("removes the Swarm service before deleting the preview row", async () => {
		await removePreviewDeployment("pd-1");

		expect(calls).toEqual([
			"removeService:preview-app-abc123",
			"deleteRow",
			"removeDeployments",
			"removeDirectoryCode",
			"removeTraefikConfig",
			"removeVolumes:server-1",
		]);
	});
});
