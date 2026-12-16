import { beforeEach, describe, expect, it, vi } from "vitest";

const mockRemoveLinks = vi.hoisted(() => vi.fn());
const mockReturning = vi.hoisted(() => vi.fn());

vi.mock("@dokploy/server/services/permission", () => ({
	checkEnvironmentAccess: vi.fn(async () => undefined),
	checkServicePermissionAndAccess: vi.fn(async () => undefined),
}));

vi.mock("@dokploy/server", () => ({
	IS_CLOUD: true,
	removeSharedEnvLinks: mockRemoveLinks,
}));

vi.mock("@dokploy/server/db", () => ({
	db: {
		update: () => ({
			set: () => ({ where: () => ({ returning: mockReturning }) }),
		}),
	},
}));

vi.mock("@dokploy/server/lib/auth", () => ({
	validateRequest: vi.fn(),
}));

vi.mock("@/server/api/utils/audit", () => ({
	audit: vi.fn(async () => undefined),
}));

vi.mock("@/server/queues/queueSetup", () => ({
	cleanQueuesByCompose: vi.fn(),
	killDockerBuild: vi.fn(),
	myQueue: { add: vi.fn() },
}));

const { composeRouter } = await import("@/server/api/routers/compose");

const caller = composeRouter.createCaller({
	session: { activeOrganizationId: "org-1" },
	user: { id: "user-1", email: "user@example.com", role: "owner" },
} as Parameters<typeof composeRouter.createCaller>[0]);

describe("moving a compose service to another environment", () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it("drops its shared env links", async () => {
		mockReturning.mockResolvedValue([
			{ composeId: "compose-1", name: "example-compose" },
		]);

		await caller.move({ composeId: "compose-1", targetEnvironmentId: "env-2" });

		expect(mockRemoveLinks).toHaveBeenCalledWith("compose-1", "compose");
	});

	it("keeps the links when the move fails", async () => {
		mockReturning.mockResolvedValue([]);

		await expect(
			caller.move({ composeId: "compose-1", targetEnvironmentId: "env-2" }),
		).rejects.toThrow("Failed to move compose");
		expect(mockRemoveLinks).not.toHaveBeenCalled();
	});
});
