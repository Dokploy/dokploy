import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	findMemberships: vi.fn(),
	saved: [] as Record<string, unknown>[],
}));

vi.mock("@dokploy/server/db", () => ({
	db: {
		query: { member: { findMany: mocks.findMemberships } },
		insert: () => ({
			values: (row: Record<string, unknown>) => ({
				onConflictDoUpdate: async () => {
					mocks.saved.push(row);
				},
			}),
		}),
	},
}));

const { saveFormerMember } = await import(
	"@dokploy/server/services/former-member"
);

const membership = (
	organizationId: string,
	firstName: string,
	lastName: string,
) => ({
	organizationId,
	user: { firstName, lastName, email: "jane@example.com" },
});

beforeEach(() => {
	mocks.saved.length = 0;
	mocks.findMemberships.mockReset();
});

describe("saveFormerMember", () => {
	it("keeps the name in every organization the user was in", async () => {
		mocks.findMemberships.mockResolvedValue([
			membership("org-a", "Jane", "Doe"),
			membership("org-b", "Jane", "Doe"),
		]);

		await saveFormerMember("user-1");

		expect(mocks.saved).toEqual([
			{ organizationId: "org-a", userId: "user-1", name: "Jane Doe" },
			{ organizationId: "org-b", userId: "user-1", name: "Jane Doe" },
		]);
	});

	it("uses the email when the user never set a name", async () => {
		mocks.findMemberships.mockResolvedValue([membership("org-a", "", "")]);

		await saveFormerMember("user-1", "org-a");

		expect(mocks.saved).toEqual([
			{ organizationId: "org-a", userId: "user-1", name: "jane@example.com" },
		]);
	});

	it("saves nothing for a user without a membership", async () => {
		mocks.findMemberships.mockResolvedValue([]);

		await saveFormerMember("user-1");

		expect(mocks.saved).toEqual([]);
	});
});
