import { beforeEach, describe, expect, it, vi } from "vitest";

const mockRemoveLinks = vi.hoisted(() => vi.fn());
const mockReturning = vi.hoisted(() => vi.fn());

vi.mock("@dokploy/server/services/permission", () => ({
	checkEnvironmentAccess: vi.fn(async () => undefined),
	checkServicePermissionAndAccess: vi.fn(async () => undefined),
}));

vi.mock("@dokploy/server/index", () => ({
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

const { applicationRouter } = await import("@/server/api/routers/application");

const caller = applicationRouter.createCaller({
	session: { activeOrganizationId: "org-1" },
	user: { id: "user-1", email: "user@example.com", role: "owner" },
} as Parameters<typeof applicationRouter.createCaller>[0]);

describe("moving an application to another environment", () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it("drops its shared env links", async () => {
		mockReturning.mockResolvedValue([
			{ applicationId: "app-1", appName: "example-app" },
		]);

		await caller.move({ applicationId: "app-1", targetEnvironmentId: "env-2" });

		expect(mockRemoveLinks).toHaveBeenCalledWith("app-1", "application");
	});

	it("keeps the links when the move fails", async () => {
		mockReturning.mockResolvedValue([]);

		await expect(
			caller.move({ applicationId: "app-1", targetEnvironmentId: "env-2" }),
		).rejects.toThrow("Failed to move application");
		expect(mockRemoveLinks).not.toHaveBeenCalled();
	});
});
