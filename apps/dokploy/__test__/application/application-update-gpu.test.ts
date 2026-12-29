import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	findApplicationById: vi.fn(),
	updateApplication: vi.fn(),
	getEligibleSwarmGpuCapacity: vi.fn(),
}));

vi.mock("@dokploy/server", () => ({
	assertRepositorySourceAllowed: vi.fn(async () => {}),
	assertResourceLimitsWrite: vi.fn(async () => {}),
	assertServiceCredentialAccess: vi.fn(async () => {}),
	findApplicationById: mocks.findApplicationById,
	getEligibleSwarmGpuCapacity: mocks.getEligibleSwarmGpuCapacity,
	IS_CLOUD: false,
	updateApplication: mocks.updateApplication,
}));

vi.mock("@dokploy/server/services/permission", () => ({
	assertNoTraefikLabels: vi.fn(async () => {}),
	checkServicePermissionAndAccess: vi.fn(async () => undefined),
}));

vi.mock("@dokploy/server/lib/auth", () => ({
	validateRequest: vi.fn(),
}));

vi.mock("@/server/api/utils/audit", () => ({
	audit: vi.fn(async () => undefined),
}));

const { applicationRouter } = await import("@/server/api/routers/application");

const caller = applicationRouter.createCaller({
	session: { activeOrganizationId: "org-1" },
	user: { id: "user-1", email: "user@example.com", role: "owner" },
} as Parameters<typeof applicationRouter.createCaller>[0]);

describe("application.update GPU validation", () => {
	beforeEach(() => {
		mocks.findApplicationById.mockReset();
		mocks.updateApplication.mockReset();
		mocks.getEligibleSwarmGpuCapacity.mockReset();
		mocks.findApplicationById.mockResolvedValue({
			applicationId: "app-1",
			appName: "gpu-app",
			serverId: "manager-server",
			gpuCount: 0,
			placementSwarm: null,
		});
		mocks.updateApplication.mockImplementation(async (_id, update) => ({
			applicationId: "app-1",
			appName: "gpu-app",
			...update,
		}));
	});

	it("accepts GPUs advertised only by eligible worker nodes", async () => {
		mocks.getEligibleSwarmGpuCapacity.mockResolvedValue({
			maxGpusPerNode: 2,
			totalGpus: 2,
			matchingNodes: 1,
			gpuNodes: 1,
		});

		await expect(
			caller.update({ applicationId: "app-1", gpuCount: 2 }),
		).resolves.toBe(true);
		expect(mocks.getEligibleSwarmGpuCapacity).toHaveBeenCalledWith(
			"manager-server",
			[],
		);
		expect(mocks.updateApplication).toHaveBeenCalledWith(
			"app-1",
			expect.objectContaining({ gpuCount: 2 }),
		);
	});

	it("rejects counts larger than any eligible node advertises", async () => {
		mocks.getEligibleSwarmGpuCapacity.mockResolvedValue({
			maxGpusPerNode: 1,
			totalGpus: 4,
			matchingNodes: 4,
			gpuNodes: 4,
		});

		await expect(
			caller.update({ applicationId: "app-1", gpuCount: 2 }),
		).rejects.toThrow(
			"the eligible Swarm node with the most GPUs advertises 1",
		);
		expect(mocks.updateApplication).not.toHaveBeenCalled();
	});

	it("checks placement constraints from the update payload", async () => {
		mocks.findApplicationById.mockResolvedValue({
			applicationId: "app-1",
			appName: "gpu-app",
			serverId: "manager-server",
			gpuCount: 1,
			placementSwarm: { Constraints: ["node.role==manager"] },
		});
		mocks.getEligibleSwarmGpuCapacity.mockResolvedValue({
			maxGpusPerNode: 0,
			totalGpus: 0,
			matchingNodes: 1,
			gpuNodes: 0,
		});

		await expect(
			caller.update({
				applicationId: "app-1",
				gpuCount: 2,
				placementSwarm: { Constraints: ["node.labels.gpu==true"] },
			}),
		).rejects.toThrow("Enable GPU support on at least one eligible Swarm node");
		expect(mocks.getEligibleSwarmGpuCapacity).toHaveBeenCalledWith(
			"manager-server",
			["node.labels.gpu==true"],
		);
	});

	it("treats clearing placement constraints as unconstrained", async () => {
		mocks.findApplicationById.mockResolvedValue({
			applicationId: "app-1",
			appName: "gpu-app",
			serverId: "manager-server",
			gpuCount: 1,
			placementSwarm: { Constraints: ["node.role==manager"] },
		});
		mocks.getEligibleSwarmGpuCapacity.mockResolvedValue({
			maxGpusPerNode: 2,
			totalGpus: 2,
			matchingNodes: 1,
			gpuNodes: 1,
		});

		await expect(
			caller.update({
				applicationId: "app-1",
				gpuCount: 2,
				placementSwarm: null,
			}),
		).resolves.toBe(true);
		expect(mocks.getEligibleSwarmGpuCapacity).toHaveBeenCalledWith(
			"manager-server",
			[],
		);
	});
});
