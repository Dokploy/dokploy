import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	lookup: vi.fn(),
	permission: vi.fn(),
	update: vi.fn(),
	signIn: vi.fn(),
}));
vi.mock("@dokploy/server", () => ({
	IS_CLOUD: false,
	updateApiKey: mocks.update,
}));
vi.mock("@dokploy/server/db", () => ({
	db: { query: { apikey: { findFirst: mocks.lookup } } },
}));
vi.mock("@dokploy/server/services/permission", async (importOriginal) => ({
	...(await importOriginal<
		typeof import("@dokploy/server/services/permission")
	>()),
	checkPermission: mocks.permission,
}));
vi.mock("@dokploy/server/services/sensitive-action", () => ({
	isSensitiveActionAllowed: async () => true,
}));
vi.mock("@/server/api/trpc", async (importOriginal) => ({
	...(await importOriginal<typeof import("@/server/api/trpc")>()),
	assertSignInRequirementForOrganization: mocks.signIn,
}));
vi.mock("@/server/api/utils/audit", () => ({ audit: vi.fn() }));
const { userRouter } = await import("@/server/api/routers/user");
const caller = userRouter.createCaller({
	session: { activeOrganizationId: "active" },
	user: { id: "owner", role: "owner" },
} as Parameters<typeof userRouter.createCaller>[0]);
describe("API key permissions", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mocks.lookup.mockResolvedValue({
			metadata: JSON.stringify({ organizationId: "bound" }),
		});
		mocks.update.mockResolvedValue({ id: "key", name: "test" });
	});
	it("checks the key organization instead of the active organization", async () => {
		await caller.updateApiKey({ apiKeyId: "key", enabled: true });
		expect(mocks.signIn).toHaveBeenCalledWith(expect.anything(), "bound");
		expect(mocks.permission).toHaveBeenCalledWith(
			expect.objectContaining({ session: { activeOrganizationId: "bound" } }),
			{ api: ["read"] },
		);
		expect(mocks.update).toHaveBeenCalledOnce();
	});
	it("allows disabling without organization access", async () => {
		await caller.updateApiKey({ apiKeyId: "key", enabled: false });
		expect(mocks.permission).not.toHaveBeenCalled();
		expect(mocks.update).toHaveBeenCalledWith("owner", "key", {
			enabled: false,
		});
	});
	it("requires permission for expiration changes even when disabling", async () => {
		mocks.permission.mockRejectedValueOnce(new Error("Denied"));
		await expect(
			caller.updateApiKey({ apiKeyId: "key", enabled: false, expiresAt: null }),
		).rejects.toThrow("Denied");
		expect(mocks.update).not.toHaveBeenCalled();
	});
	it("rejects missing or unowned keys", async () => {
		mocks.lookup.mockResolvedValueOnce(undefined);
		await expect(
			caller.updateApiKey({ apiKeyId: "key", enabled: true }),
		).rejects.toMatchObject({ code: "NOT_FOUND" });
		expect(mocks.update).not.toHaveBeenCalled();
	});
});
