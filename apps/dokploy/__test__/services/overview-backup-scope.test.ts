import { beforeEach, describe, expect, it, vi } from "vitest";

const { hasPermission, findMemberByUserId } = vi.hoisted(() => ({
	hasPermission: vi.fn(),
	findMemberByUserId: vi.fn(),
}));

vi.mock("@dokploy/server/services/permission", () => ({
	hasPermission,
	findMemberByUserId,
}));

import { getBackupReadScope } from "@/server/services/overview";

const ctx = (role: string) => ({
	user: { id: "user", role },
	session: { activeOrganizationId: "org" },
});

const allow = (...resources: string[]) =>
	hasPermission.mockImplementation(
		async (_ctx: unknown, request: Record<string, string[]>) =>
			resources.some((resource) => resource in request),
	);

describe("getBackupReadScope", () => {
	beforeEach(() => {
		vi.resetAllMocks();
		findMemberByUserId.mockResolvedValue({ accessedServices: ["db-1"] });
	});

	it("rejects a user who can't read either kind of backup", async () => {
		allow();
		await expect(getBackupReadScope(ctx("member"))).rejects.toMatchObject({
			code: "UNAUTHORIZED",
		});
	});

	it("limits a member to their services and the kind they can read", async () => {
		allow("volumeBackup");
		expect(await getBackupReadScope(ctx("member"))).toEqual({
			accessedServices: ["db-1"],
			permissions: { backup: false, volumeBackup: true },
		});
	});

	it.each(["owner", "admin"])("doesn't limit services for %s", async (role) => {
		allow("backup", "volumeBackup");
		expect((await getBackupReadScope(ctx(role))).accessedServices).toBeNull();
	});
});
