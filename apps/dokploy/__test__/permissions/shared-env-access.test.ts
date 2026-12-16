import { TRPCError } from "@trpc/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	checkEnvironmentAccess: vi.fn(),
	checkPermission: vi.fn(),
	checkServicePermissionAndAccess: vi.fn(),
	findMemberByUserId: vi.fn(),
	hasPermission: vi.fn(),
	findSharedEnvById: vi.fn(),
	findSharedEnvsByEnvironmentId: vi.fn(),
	createSharedEnv: vi.fn(),
	updateSharedEnv: vi.fn(),
	removeSharedEnv: vi.fn(),
	getServiceEnvLayers: vi.fn(),
	setSharedEnvLinks: vi.fn(),
	audit: vi.fn(),
}));

vi.mock("@dokploy/server/services/permission", () => ({
	checkEnvironmentAccess: mocks.checkEnvironmentAccess,
	checkPermission: mocks.checkPermission,
	checkServicePermissionAndAccess: mocks.checkServicePermissionAndAccess,
	findMemberByUserId: mocks.findMemberByUserId,
	hasPermission: mocks.hasPermission,
}));

vi.mock("@dokploy/server", () => ({
	findSharedEnvById: mocks.findSharedEnvById,
	findSharedEnvsByEnvironmentId: mocks.findSharedEnvsByEnvironmentId,
	createSharedEnv: mocks.createSharedEnv,
	updateSharedEnv: mocks.updateSharedEnv,
	removeSharedEnv: mocks.removeSharedEnv,
	getServiceEnvLayers: mocks.getServiceEnvLayers,
	setSharedEnvLinks: mocks.setSharedEnvLinks,
}));

vi.mock("@dokploy/server/lib/auth", () => ({
	validateRequest: vi.fn(),
}));

vi.mock("@/server/api/utils/audit", () => ({
	audit: mocks.audit,
}));

const { sharedEnvRouter } = await import("@/server/api/routers/shared-env");

const caller = (role = "member") =>
	sharedEnvRouter.createCaller({
		session: { activeOrganizationId: "org-1" },
		user: { id: "user-1", email: "user@example.com", role },
	} as never);

const forbidden = () =>
	new TRPCError({ code: "UNAUTHORIZED", message: "Permission denied" });

const group = {
	sharedEnvId: "group-1",
	name: "backend",
	env: "A=1",
	environmentId: "env-1",
	usedBy: [
		{ serviceId: "app-1", serviceType: "application", name: "api" },
		{ serviceId: "compose-1", serviceType: "compose", name: "admin" },
	],
};

beforeEach(() => {
	vi.clearAllMocks();
	mocks.findSharedEnvById.mockResolvedValue(group);
	mocks.findSharedEnvsByEnvironmentId.mockResolvedValue([group]);
	mocks.createSharedEnv.mockResolvedValue(group);
	mocks.updateSharedEnv.mockResolvedValue(group);
	mocks.removeSharedEnv.mockResolvedValue(group);
	mocks.setSharedEnvLinks.mockResolvedValue({ appName: "api-abc" });
	mocks.getServiceEnvLayers.mockResolvedValue({ rows: [] });
	mocks.findMemberByUserId.mockResolvedValue({ accessedServices: ["app-1"] });
});

describe("sharedEnv.byEnvironment", () => {
	it("checks environment access and environment env read", async () => {
		await caller().byEnvironment({ environmentId: "env-1" });

		expect(mocks.checkEnvironmentAccess).toHaveBeenCalledWith(
			expect.anything(),
			"env-1",
			"read",
		);
		expect(mocks.checkPermission).toHaveBeenCalledWith(expect.anything(), {
			environmentEnvVars: ["read"],
		});
	});

	it("hides services a member cannot access", async () => {
		const [result] = await caller("member").byEnvironment({
			environmentId: "env-1",
		});

		expect(result?.usedBy.map((service) => service.serviceId)).toEqual([
			"app-1",
		]);
	});

	it.each(["owner", "admin"])("lists every service for an %s", async (role) => {
		const [result] = await caller(role).byEnvironment({
			environmentId: "env-1",
		});

		expect(result?.usedBy).toHaveLength(2);
		expect(mocks.findMemberByUserId).not.toHaveBeenCalled();
	});

	it("stops when the caller has no environment access", async () => {
		mocks.checkEnvironmentAccess.mockRejectedValueOnce(forbidden());

		await expect(
			caller().byEnvironment({ environmentId: "env-2" }),
		).rejects.toThrow("Permission denied");
		expect(mocks.findSharedEnvsByEnvironmentId).not.toHaveBeenCalled();
	});
});

describe("sharedEnv group writes", () => {
	it("needs environment env write to create a group", async () => {
		mocks.checkPermission.mockRejectedValueOnce(forbidden());

		await expect(
			caller().create({ environmentId: "env-1", name: "backend" }),
		).rejects.toThrow("Permission denied");
		expect(mocks.checkPermission).toHaveBeenCalledWith(expect.anything(), {
			environmentEnvVars: ["write"],
		});
		expect(mocks.createSharedEnv).not.toHaveBeenCalled();
	});

	it("checks access against the stored group environment on update", async () => {
		await caller().update({ sharedEnvId: "group-1", env: "B=2" });

		expect(mocks.checkEnvironmentAccess).toHaveBeenCalledWith(
			expect.anything(),
			"env-1",
			"read",
		);
		expect(mocks.updateSharedEnv).toHaveBeenCalledWith({
			sharedEnvId: "group-1",
			env: "B=2",
		});
	});

	it("checks access before it deletes a group", async () => {
		mocks.checkEnvironmentAccess.mockRejectedValueOnce(forbidden());

		await expect(caller().remove({ sharedEnvId: "group-1" })).rejects.toThrow(
			"Permission denied",
		);
		expect(mocks.removeSharedEnv).not.toHaveBeenCalled();
	});

	it("audits create, update and delete", async () => {
		await caller().create({ environmentId: "env-1", name: "backend" });
		await caller().update({ sharedEnvId: "group-1", name: "backend" });
		await caller().remove({ sharedEnvId: "group-1" });

		expect(mocks.audit.mock.calls.map(([, entry]) => entry.action)).toEqual([
			"create",
			"update",
			"delete",
		]);
		for (const [, entry] of mocks.audit.mock.calls) {
			expect(entry).toMatchObject({
				resourceType: "sharedEnv",
				resourceId: "group-1",
				resourceName: "backend",
			});
		}
	});

	it("rejects names that are not lowercase slugs", async () => {
		await expect(
			caller().create({ environmentId: "env-1", name: "Bad Name" }),
		).rejects.toThrow();
		expect(mocks.createSharedEnv).not.toHaveBeenCalled();
	});
});

describe("sharedEnv service links", () => {
	it("needs env read on the service to show layers", async () => {
		mocks.checkServicePermissionAndAccess.mockRejectedValueOnce(forbidden());

		await expect(
			caller().forService({ serviceId: "app-2", serviceType: "application" }),
		).rejects.toThrow("Permission denied");
		expect(mocks.checkServicePermissionAndAccess).toHaveBeenCalledWith(
			expect.anything(),
			"app-2",
			{ envVars: ["read"] },
		);
	});

	it.each([true, false])(
		"passes includeGroupValues=%s from environment env read",
		async (canRead) => {
			mocks.hasPermission.mockResolvedValueOnce(canRead);

			await caller().forService({
				serviceId: "app-1",
				serviceType: "application",
			});

			expect(mocks.getServiceEnvLayers).toHaveBeenCalledWith(
				"app-1",
				"application",
				{ includeGroupValues: canRead },
			);
		},
	);

	it("needs env write on the service to change links", async () => {
		mocks.checkServicePermissionAndAccess.mockRejectedValueOnce(forbidden());

		await expect(
			caller().setLinks({
				serviceId: "compose-1",
				serviceType: "compose",
				sharedEnvIds: ["group-1"],
			}),
		).rejects.toThrow("Permission denied");
		expect(mocks.checkServicePermissionAndAccess).toHaveBeenCalledWith(
			expect.anything(),
			"compose-1",
			{ envVars: ["write"] },
		);
		expect(mocks.setSharedEnvLinks).not.toHaveBeenCalled();
	});

	it("audits link changes on the service", async () => {
		await caller().setLinks({
			serviceId: "app-1",
			serviceType: "application",
			sharedEnvIds: ["group-1"],
		});

		expect(mocks.audit).toHaveBeenCalledWith(expect.anything(), {
			action: "update",
			resourceType: "application",
			resourceId: "app-1",
			resourceName: "api-abc",
			metadata: { sharedEnvIds: ["group-1"] },
		});
	});

	it("caps a service at 20 linked groups", async () => {
		await expect(
			caller().setLinks({
				serviceId: "app-1",
				serviceType: "application",
				sharedEnvIds: Array.from({ length: 21 }, (_, i) => `group-${i}`),
			}),
		).rejects.toThrow();
		expect(mocks.setSharedEnvLinks).not.toHaveBeenCalled();
	});
});
