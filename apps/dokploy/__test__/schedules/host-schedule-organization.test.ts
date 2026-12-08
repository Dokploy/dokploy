import { describe, expect, it, vi } from "vitest";

vi.mock("@dokploy/server/services/permission", () => ({
	findMemberByUserId: vi.fn(async () => ({ role: "owner" })),
}));

const { assertHostScheduleAccess } = await import(
	"@dokploy/server/services/schedule"
);

const ctx = {
	user: { id: "user-1" },
	session: { activeOrganizationId: "org-a" },
};

describe("assertHostScheduleAccess for dokploy-server schedules", () => {
	it("allows a schedule of the active organization", async () => {
		await expect(
			assertHostScheduleAccess(ctx, "dokploy-server", null, "org-a"),
		).resolves.toBeUndefined();
	});

	it("hides a schedule of another organization", async () => {
		await expect(
			assertHostScheduleAccess(ctx, "dokploy-server", null, "org-b"),
		).rejects.toMatchObject({ code: "NOT_FOUND" });
	});

	it("rejects a schedule without an organization", async () => {
		await expect(
			assertHostScheduleAccess(ctx, "dokploy-server", null, null),
		).rejects.toMatchObject({ code: "NOT_FOUND" });
	});

	it("skips the check on create, where the organization is assigned later", async () => {
		await expect(
			assertHostScheduleAccess(ctx, "dokploy-server", null),
		).resolves.toBeUndefined();
	});
});
