import { PgDialect } from "drizzle-orm/pg-core";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	lookup: vi.fn(),
	session: vi.fn(),
	org: vi.fn(),
	member: vi.fn(),
	audit: vi.fn(),
	permission: vi.fn(),
	update: vi.fn(),
	signIn: vi.fn(),
}));
vi.mock("@dokploy/server", () => ({
	IS_CLOUD: false,
	updateApiKey: mocks.update,
}));
vi.mock("@dokploy/server/db", () => ({
	db: {
		query: {
			session: { findFirst: mocks.session },
			organization: { findFirst: mocks.org },
			member: { findFirst: mocks.member },
			apikey: { findFirst: mocks.lookup },
		},
	},
}));
vi.mock("@dokploy/server/services/permission", async (importOriginal) => ({
	...(await importOriginal<
		typeof import("@dokploy/server/services/permission")
	>()),
	checkPermission: mocks.permission,
}));
vi.mock("@/server/api/trpc", async (importOriginal) => ({
	...(await importOriginal<typeof import("@/server/api/trpc")>()),
	assertSignInRequirementForOrganization: mocks.signIn,
}));
vi.mock("@/server/api/utils/audit", () => ({ audit: mocks.audit }));
const { userRouter } = await import("@/server/api/routers/user");
const caller = userRouter.createCaller({
	session: { id: "session", activeOrganizationId: "active" },
	user: { id: "owner", role: "owner" },
} as Parameters<typeof userRouter.createCaller>[0]);
describe("API key permissions", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mocks.member.mockResolvedValue({ role: "member" });
		mocks.session.mockResolvedValue({
			createdAt: new Date(),
			activeOrganizationId: "active",
		});
		mocks.org.mockImplementation(({ where }) => ({
			requireSensitiveActionVerification: new PgDialect()
				.sqlToQuery(where)
				.params.includes("bound"),
		}));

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
		expect(
			new PgDialect().sqlToQuery(mocks.member.mock.calls[0]?.[0].where).params,
		).toEqual(["owner", "bound"]);
		expect(mocks.audit).toHaveBeenCalledWith(
			expect.objectContaining({
				session: { activeOrganizationId: "bound" },
				user: expect.objectContaining({ role: "member" }),
			}),
			expect.objectContaining({ action: "update" }),
		);
	});
	it.each([{ enabled: true }, { enabled: false }, { name: "changed" }])(
		"requires recent verification for the bound organization %j",
		async (changes) => {
			mocks.session.mockResolvedValue({
				createdAt: new Date(0),
				activeOrganizationId: "active",
			});
			await expect(
				caller.updateApiKey({ apiKeyId: "key", ...changes }),
			).rejects.toThrow("SENSITIVE_VERIFICATION_REQUIRED");
			expect(mocks.update).not.toHaveBeenCalled();
			expect(mocks.audit).not.toHaveBeenCalled();
		},
	);
	it("rejects reactivation after membership loss", async () => {
		mocks.member.mockResolvedValue(undefined);
		await expect(
			caller.updateApiKey({ apiKeyId: "key", enabled: true }),
		).rejects.toMatchObject({ code: "FORBIDDEN" });
		expect(mocks.update).not.toHaveBeenCalled();
	});
	it("allows disabling without organization access", async () => {
		mocks.member.mockResolvedValue(undefined);

		await caller.updateApiKey({ apiKeyId: "key", enabled: false });
		expect(mocks.permission).not.toHaveBeenCalled();
		expect(mocks.audit).toHaveBeenCalledWith(
			expect.objectContaining({
				session: { activeOrganizationId: "bound" },
				user: expect.objectContaining({ role: "non-member" }),
			}),
			expect.anything(),
		);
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
