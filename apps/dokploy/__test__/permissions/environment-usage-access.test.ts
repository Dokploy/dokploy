import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	findEnvironmentById: vi.fn(),
	findEnvironmentUsage: vi.fn(),
	findEnvironmentVolumeSizes: vi.fn(),
	findMemberByUserId: vi.fn(),
	checkPermission: vi.fn(),
}));

vi.mock("@dokploy/server", async (importOriginal) => ({
	...(await importOriginal<typeof import("@dokploy/server")>()),
	findEnvironmentById: mocks.findEnvironmentById,
	findEnvironmentUsage: mocks.findEnvironmentUsage,
	findEnvironmentVolumeSizes: mocks.findEnvironmentVolumeSizes,
}));

vi.mock("@dokploy/server/services/permission", async (importOriginal) => ({
	...(await importOriginal<
		typeof import("@dokploy/server/services/permission")
	>()),
	findMemberByUserId: mocks.findMemberByUserId,
	checkPermission: mocks.checkPermission,
}));

vi.mock("@/server/queues/queueSetup", () => ({
	cleanQueuesByApplication: vi.fn(),
	cleanQueuesByCompose: vi.fn(),
	killDockerBuild: vi.fn(),
	myQueue: { add: vi.fn() },
}));

const { environmentRouter } = await import("@/server/api/routers/environment");

const caller = (role: string) =>
	environmentRouter.createCaller({
		session: { activeOrganizationId: "org-1" },
		user: { id: "user-1", email: "user@example.com", role },
	} as never);

beforeEach(() => {
	vi.clearAllMocks();
	mocks.findEnvironmentById.mockResolvedValue({
		environmentId: "env-1",
		project: { organizationId: "org-1" },
	});
	mocks.checkPermission.mockResolvedValue(undefined);
	mocks.findEnvironmentUsage.mockResolvedValue([]);
	mocks.findEnvironmentVolumeSizes.mockResolvedValue([]);
});

describe.each([
	["usage", mocks.findEnvironmentUsage],
	["volumeSizes", mocks.findEnvironmentVolumeSizes],
] as const)("environment.%s", (query, find) => {
	it("rejects an environment of another organization, even for an owner", async () => {
		mocks.findEnvironmentById.mockResolvedValue({
			environmentId: "env-1",
			project: { organizationId: "org-2" },
		});

		await expect(
			caller("owner")[query]({ environmentId: "env-1" }),
		).rejects.toMatchObject({ code: "FORBIDDEN" });
		expect(find).not.toHaveBeenCalled();
	});

	it("rejects someone who can't see monitoring", async () => {
		mocks.checkPermission.mockRejectedValue(new Error("no monitoring"));

		await expect(
			caller("owner")[query]({ environmentId: "env-1" }),
		).rejects.toThrow("no monitoring");
		expect(mocks.checkPermission.mock.calls[0]?.[1]).toEqual({
			monitoring: ["read"],
		});
		expect(find).not.toHaveBeenCalled();
	});

	it("only looks at the services a member can access", async () => {
		mocks.findMemberByUserId.mockResolvedValue({
			accessedEnvironments: ["env-1"],
			accessedServices: ["app-1"],
		});

		await caller("member")[query]({ environmentId: "env-1" });

		const canAccess = find.mock.calls[0]?.[1];
		expect(canAccess("app-1")).toBe(true);
		expect(canAccess("app-2")).toBe(false);
	});
});
