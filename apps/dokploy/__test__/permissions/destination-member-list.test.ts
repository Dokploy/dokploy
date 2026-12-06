import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	memberFindFirst: vi.fn(),
	orgRoleFindMany: vi.fn(),
	hasValidLicense: vi.fn(),
	findMany: vi.fn(),
	createDestination: vi.fn(),
	findDestinationById: vi.fn(),
	removeDestinationById: vi.fn(),
	updateDestinationById: vi.fn(),
}));

vi.mock("@dokploy/server/services/sensitive-action", () => ({
	isSensitiveActionAllowed: vi.fn(async () => true),
	SENSITIVE_VERIFICATION_REQUIRED: "SENSITIVE_VERIFICATION_REQUIRED",
}));
vi.mock("@dokploy/server/lib/auth", () => ({ validateRequest: vi.fn() }));
vi.mock("@dokploy/server/services/proprietary/license-key", () => ({
	hasValidLicense: mocks.hasValidLicense,
}));
vi.mock("@dokploy/server/db", () => ({
	db: {
		query: {
			member: { findFirst: mocks.memberFindFirst },
			organizationRole: { findMany: mocks.orgRoleFindMany },
			destinations: { findMany: mocks.findMany },
		},
	},
}));
vi.mock("@dokploy/server", () => ({
	IS_CLOUD: false,
	assertServerAccess: vi.fn(),
	createDestination: mocks.createDestination,
	execAsync: vi.fn(),
	execAsyncRemote: vi.fn(),
	findDestinationById: mocks.findDestinationById,
	removeDestinationById: mocks.removeDestinationById,
	updateDestinationById: mocks.updateDestinationById,
}));
vi.mock("@/server/api/utils/audit", () => ({
	audit: vi.fn(async () => undefined),
}));

const { destinationRouter } = await import("@/server/api/routers/destination");

const member = (role: string) => ({
	id: "member-1",
	role,
	userId: "user-1",
	organizationId: "org-a",
	accessedProjects: [] as string[],
	accessedServices: [] as string[],
	accessedEnvironments: [] as string[],
	canCreateProjects: false,
	canDeleteProjects: false,
	canCreateServices: false,
	canDeleteServices: false,
	canCreateEnvironments: false,
	canDeleteEnvironments: false,
	canAccessToTraefikFiles: false,
	canAccessToDocker: false,
	canAccessToAPI: false,
	canAccessToSSHKeys: false,
	canAccessToGitProviders: false,
	user: { id: "user-1", email: "user@example.com" },
});

const callerAs = (role: string) =>
	destinationRouter.createCaller({
		session: { activeOrganizationId: "org-a" },
		user: { id: "user-1", email: "user@example.com", role },
	} as never);

const fields = {
	name: "dest",
	provider: "Minio",
	accessKey: "ak",
	secretAccessKey: "sk",
	bucket: "bucket",
	region: "us-east-1",
	endpoint: "http://s3.local",
	additionalFlags: [],
};

const stored = (overrides: Record<string, unknown> = {}) => ({
	...fields,
	destinationId: "dest-1",
	organizationId: "org-a",
	encryptionEnabled: false,
	encryptionKey: null,
	createdAt: new Date("2026-01-01"),
	...overrides,
});

beforeEach(() => {
	vi.clearAllMocks();
	mocks.memberFindFirst.mockResolvedValue(member("member"));
	mocks.hasValidLicense.mockResolvedValue(false);
	mocks.orgRoleFindMany.mockResolvedValue([]);
	mocks.findMany.mockResolvedValue([stored()]);
});

describe("destination.all for backup users", () => {
	it("lets a member list destinations for backup selection", async () => {
		const result = await callerAs("member").all();

		expect(result).toHaveLength(1);
		expect(result[0]).toMatchObject({
			destinationId: "dest-1",
			name: "dest",
			encryptionEnabled: false,
		});
	});

	it("limits the backup-only response to list metadata", async () => {
		mocks.findMany.mockResolvedValue([
			stored({
				additionalFlags: ["fixture-option"],
				encryptionEnabled: true,
				encryptionKey: "0123456789abcdef-key",
			}),
		]);

		expect(await callerAs("member").all()).toEqual([
			{
				destinationId: "dest-1",
				name: "dest",
				encryptionEnabled: true,
				encryptionKey: "",
				createdAt: new Date("2026-01-01"),
			},
		]);
	});

	it.each([
		["backup", "read"],
		["backup", "create"],
		["backup", "update"],
		["backup", "restore"],
		["volumeBackup", "read"],
		["volumeBackup", "create"],
		["volumeBackup", "update"],
		["volumeBackup", "restore"],
	])(
		"allows a licensed role with only %s.%s to list destinations",
		async (resource, action) => {
			mocks.hasValidLicense.mockResolvedValue(true);
			mocks.memberFindFirst.mockResolvedValue(member("custom"));
			mocks.orgRoleFindMany.mockResolvedValue([
				{ permission: JSON.stringify({ [resource]: [action] }) },
			]);

			await expect(callerAs("custom").all()).resolves.toMatchObject([
				{ destinationId: "dest-1" },
			]);
		},
	);

	it("rejects a licensed role with neither destination nor backup permissions", async () => {
		mocks.hasValidLicense.mockResolvedValue(true);
		mocks.memberFindFirst.mockResolvedValue(member("custom"));
		mocks.orgRoleFindMany.mockResolvedValue([{ permission: "{}" }]);

		await expect(callerAs("custom").all()).rejects.toMatchObject({
			code: "UNAUTHORIZED",
		});
		expect(mocks.findMany).not.toHaveBeenCalled();
	});
});

describe("destination management stays admin-only for a member", () => {
	it("rejects create", async () => {
		await expect(callerAs("member").create(fields)).rejects.toMatchObject({
			code: "UNAUTHORIZED",
		});
		expect(mocks.createDestination).not.toHaveBeenCalled();
	});

	it("rejects update", async () => {
		await expect(
			callerAs("member").update({ ...fields, destinationId: "dest-1" }),
		).rejects.toMatchObject({ code: "UNAUTHORIZED" });
		expect(mocks.updateDestinationById).not.toHaveBeenCalled();
	});

	it("rejects remove", async () => {
		await expect(
			callerAs("member").remove({ destinationId: "dest-1" }),
		).rejects.toMatchObject({ code: "UNAUTHORIZED" });
		expect(mocks.removeDestinationById).not.toHaveBeenCalled();
	});

	it("rejects reading a single destination with its credentials", async () => {
		await expect(
			callerAs("member").one({ destinationId: "dest-1" }),
		).rejects.toMatchObject({ code: "UNAUTHORIZED" });
		expect(mocks.findDestinationById).not.toHaveBeenCalled();
	});

	it("rejects testConnection", async () => {
		await expect(
			callerAs("member").testConnection(fields),
		).rejects.toMatchObject({ code: "UNAUTHORIZED" });
	});
});

describe("destination managers keep the full list", () => {
	it("owner still receives the stored credentials", async () => {
		mocks.memberFindFirst.mockResolvedValue(member("owner"));

		const result = await callerAs("owner").all();

		expect(result[0]).toMatchObject({
			accessKey: "ak",
			secretAccessKey: "sk",
			additionalFlags: [],
		});
	});
});
