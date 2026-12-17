import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	organizationFindFirst: vi.fn(),
	memberFindFirst: vi.fn(),
	updateSet: vi.fn(),
	insertValues: vi.fn(),
}));

vi.mock("@dokploy/server/db", () => ({
	db: {
		query: {
			organization: { findFirst: mocks.organizationFindFirst },
			member: {
				findFirst: mocks.memberFindFirst,
				findMany: vi.fn(async () => []),
			},
		},
		insert: vi.fn(() => ({
			values: (values: Record<string, unknown>) => {
				mocks.insertValues(values);
				return Object.assign(Promise.resolve(), {
					returning: async () => [{ id: "org-new", ...values }],
				});
			},
		})),
		update: vi.fn(() => ({
			set: (values: Record<string, unknown>) => {
				mocks.updateSet(values);
				return {
					where: () => ({ returning: async () => [{ id: "org-1" }] }),
				};
			},
		})),
	},
}));

vi.mock("@dokploy/server/index", () => ({
	IS_CLOUD: true,
	deleteOrganization: vi.fn(),
	hasValidLicense: vi.fn(async () => false),
	sendInvitationEmail: vi.fn(),
	withInstanceOwnerLock: vi.fn(),
}));

vi.mock("@dokploy/server/services/sign-in-requirement", async (original) => ({
	...(await original<
		typeof import("@dokploy/server/services/sign-in-requirement")
	>()),
	getSignInBlockForOrg: vi.fn(async () => null),
}));

vi.mock("@/server/api/utils/audit", () => ({
	audit: vi.fn(async () => undefined),
}));

vi.mock("@/server/api/utils/plan-limits", () => ({
	assertMemberLimit: vi.fn(),
	assertOrganizationLimit: vi.fn(),
}));

const { organizationRouter } = await import(
	"@/server/api/routers/organization"
);
const { getOrganizationMembershipLimit } = await import(
	"@dokploy/server/services/organization"
);

const caller = organizationRouter.createCaller({
	session: { activeOrganizationId: "org-1" },
	user: { id: "user-1", email: "user@example.com", role: "owner" },
} as Parameters<typeof organizationRouter.createCaller>[0]);

beforeEach(() => {
	for (const mock of Object.values(mocks)) mock.mockReset();
	mocks.organizationFindFirst.mockResolvedValue({
		id: "org-1",
		ownerId: "user-1",
	});
	mocks.memberFindFirst.mockResolvedValue({ role: "owner" });
});

describe("organization membership limit", () => {
	it("saves the limit given on update", async () => {
		await caller.update({
			organizationId: "org-1",
			name: "Team",
			membershipLimit: 250,
		});
		expect(mocks.updateSet).toHaveBeenCalledWith(
			expect.objectContaining({ membershipLimit: 250 }),
		);
	});

	it("leaves the limit untouched when update omits it", async () => {
		await caller.update({ organizationId: "org-1", name: "Team" });
		expect(mocks.updateSet).toHaveBeenCalledTimes(1);
		expect(mocks.updateSet.mock.calls[0]?.[0]).not.toHaveProperty(
			"membershipLimit",
		);
	});

	it.each([0, -5, 2.5, 2_147_483_648])(
		"rejects %s on update",
		async (value) => {
			await expect(
				caller.update({
					organizationId: "org-1",
					name: "Team",
					membershipLimit: value,
				}),
			).rejects.toMatchObject({ code: "BAD_REQUEST" });
			expect(mocks.updateSet).not.toHaveBeenCalled();
		},
	);

	it("saves the limit given on create", async () => {
		await caller.create({ name: "Team", membershipLimit: 500 });
		expect(mocks.insertValues).toHaveBeenCalledWith(
			expect.objectContaining({ name: "Team", membershipLimit: 500 }),
		);
	});

	it("rejects a non-positive limit on create", async () => {
		await expect(
			caller.create({ name: "Team", membershipLimit: 0 }),
		).rejects.toMatchObject({ code: "BAD_REQUEST" });
		expect(mocks.insertValues).not.toHaveBeenCalled();
	});

	it("reads the organization's own limit for Better Auth", async () => {
		mocks.organizationFindFirst.mockResolvedValue({ membershipLimit: 300 });
		await expect(getOrganizationMembershipLimit("org-1")).resolves.toBe(300);
	});

	it("falls back to 100 when the organization is not found", async () => {
		mocks.organizationFindFirst.mockResolvedValue(undefined);
		await expect(getOrganizationMembershipLimit("missing")).resolves.toBe(100);
	});
});
