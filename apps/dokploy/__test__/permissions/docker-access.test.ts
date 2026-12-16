import { TRPCError } from "@trpc/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mockHasPermission = vi.hoisted(() => vi.fn());
const mockCheckServiceAccess = vi.hoisted(() => vi.fn());
const mockCheckServicePermissionAndAccess = vi.hoisted(() => vi.fn());
vi.mock("@dokploy/server/services/permission", () => ({
	hasPermission: mockHasPermission,
	checkServiceAccess: mockCheckServiceAccess,
	checkServicePermissionAndAccess: mockCheckServicePermissionAndAccess,
}));

const mockAssertServerAccess = vi.hoisted(() => vi.fn());
const mockFindServerById = vi.hoisted(() => vi.fn());
vi.mock("@dokploy/server", () => ({
	assertServerAccess: mockAssertServerAccess,
	findServerById: mockFindServerById,
}));

const mockContainerBelongsToService = vi.hoisted(() => vi.fn());
vi.mock("@/server/wss/container-ownership", () => ({
	containerBelongsToService: mockContainerBelongsToService,
}));

import { assertContainerAccess } from "@/server/api/utils/docker-access";

const ctx = {
	user: { id: "user-1" },
	session: { userId: "user-1", activeOrganizationId: "org-1" },
};

beforeEach(() => {
	vi.clearAllMocks();
	mockHasPermission.mockResolvedValue(false);
	mockCheckServiceAccess.mockResolvedValue(undefined);
	mockCheckServicePermissionAndAccess.mockResolvedValue(undefined);
	mockAssertServerAccess.mockResolvedValue(undefined);
	mockFindServerById.mockResolvedValue({
		serverId: "srv-1",
		organizationId: "org-1",
	});
	mockContainerBelongsToService.mockResolvedValue(true);
});

describe("assertContainerAccess", () => {
	it("allows callers with docker:read after server and org checks", async () => {
		mockHasPermission.mockResolvedValueOnce(true);

		await expect(
			assertContainerAccess(ctx, { containerId: "c1", serverId: "srv-1" }),
		).resolves.toBeUndefined();
		expect(mockAssertServerAccess).toHaveBeenCalledWith(ctx.session, "srv-1");
		expect(mockFindServerById).toHaveBeenCalledWith("srv-1");
	});

	it("allows service members to inspect and manage containers owned by their service", async () => {
		await expect(
			assertContainerAccess(ctx, {
				containerId: "c1",
				serviceId: "svc-1",
				action: "read",
			}),
		).resolves.toBeUndefined();
		expect(mockCheckServiceAccess).toHaveBeenCalledWith(ctx, "svc-1", "read");
		expect(mockContainerBelongsToService).toHaveBeenCalledWith(
			"svc-1",
			"c1",
			null,
		);

		await expect(
			assertContainerAccess(ctx, {
				containerId: "c1",
				serverId: "srv-1",
				serviceId: "svc-1",
				action: "lifecycle",
			}),
		).resolves.toBeUndefined();
		expect(mockCheckServicePermissionAndAccess).toHaveBeenCalledWith(
			ctx,
			"svc-1",
			{ deployment: ["create"] },
		);
		expect(mockContainerBelongsToService).toHaveBeenCalledWith(
			"svc-1",
			"c1",
			"srv-1",
		);
	});

	it("rejects service members targeting a container outside their service", async () => {
		mockContainerBelongsToService.mockResolvedValueOnce(false);

		await expect(
			assertContainerAccess(ctx, {
				containerId: "other-container",
				serviceId: "svc-1",
				action: "read",
			}),
		).rejects.toThrow(TRPCError);
	});

	it("rejects service lifecycle actions when deployment:create is denied", async () => {
		mockCheckServicePermissionAndAccess.mockRejectedValueOnce(
			new TRPCError({ code: "UNAUTHORIZED" }),
		);

		await expect(
			assertContainerAccess(ctx, {
				containerId: "c1",
				serviceId: "svc-1",
				action: "lifecycle",
			}),
		).rejects.toThrow(TRPCError);
		expect(mockContainerBelongsToService).not.toHaveBeenCalled();
	});

	it("rejects callers lacking docker:read when no serviceId is provided", async () => {
		await expect(
			assertContainerAccess(ctx, { containerId: "c1" }),
		).rejects.toThrow(TRPCError);
	});
});
