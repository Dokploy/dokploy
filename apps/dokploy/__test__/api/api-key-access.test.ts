import type { ApiKeyAccess } from "@dokploy/server/lib/api-key-access";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	member: {} as Record<string, unknown>,
	isLicensed: false,
	customRoles: [] as { id: string; role: string; permission: string }[],
}));

vi.mock("@dokploy/server/db", () => ({
	db: {
		query: {
			member: { findFirst: vi.fn(async () => mocks.member) },
			organizationRole: {
				findFirst: vi.fn(async () => mocks.customRoles[0]),
				findMany: vi.fn(async () => mocks.customRoles),
			},
			projects: {
				findMany: vi.fn(async () => [
					{
						projectId: "project-1",
						environments: [
							{
								environmentId: "env-1",
								applications: [{ applicationId: "app-1" }],
								postgres: [{ postgresId: "pg-1" }],
							},
						],
					},
				]),
			},
			server: { findMany: vi.fn(async () => [{ serverId: "server-1" }]) },
			gitProvider: { findMany: vi.fn(async () => []) },
		},
	},
}));

vi.mock("@dokploy/server/services/proprietary/license-key", () => ({
	hasValidLicense: vi.fn(async () => mocks.isLicensed),
}));

const { assertCanGrantApiKeyAccess, restrictApiKey, runWithApiKey } =
	await import("@dokploy/server/services/api-key-access");
const { findMemberByUserId, hasPermission, resolvePermissions } = await import(
	"@dokploy/server/services/permission"
);
const { redactResponseSecrets, redactUnreadableEnv } = await import(
	"@dokploy/server/lib/audit-stream"
);

const ctx = {
	user: { id: "user-1" },
	session: { activeOrganizationId: "org-1" },
};

const setOwner = (role: string, overrides: Record<string, unknown> = {}) => {
	mocks.member = {
		id: "member-1",
		userId: "user-1",
		organizationId: "org-1",
		role,
		accessedProjects: [],
		accessedEnvironments: [],
		accessedServices: [],
		accessedServers: [],
		accessedGitProviders: [],
		...overrides,
	};
};

const restrict = (access: ApiKeyAccess) =>
	restrictApiKey("key-1", access, mocks.member as never);

const withKey = async <T>(access: ApiKeyAccess, callback: () => Promise<T>) => {
	const key = await restrict(access);
	if (!key) throw new Error("API key rejected");
	return runWithApiKey(key, callback);
};

const customAccess = (capabilities: Record<string, boolean>) =>
	({ type: "custom", capabilities, resources: null }) as ApiKeyAccess;

beforeEach(() => {
	setOwner("owner");
	mocks.isLicensed = false;
	mocks.customRoles = [];
});

describe("restricted API keys", () => {
	it("read-only keys of an owner can read but not write or see env vars", async () => {
		await withKey({ type: "readOnly", resources: null }, async () => {
			expect(await hasPermission(ctx, { service: ["read"] })).toBe(true);
			expect(await hasPermission(ctx, { deployment: ["create"] })).toBe(false);
			expect(await hasPermission(ctx, { envVars: ["read"] })).toBe(false);
			expect(await hasPermission(ctx, { server: ["read"] })).toBe(false);
		});
	});

	it("custom keys only get the selected capabilities", async () => {
		await withKey(customAccess({ canCreateServices: true }), async () => {
			const permissions = await resolvePermissions(ctx);
			expect(permissions.service.create).toBe(true);
			expect(permissions.service.delete).toBe(false);
			expect(permissions.project.create).toBe(false);
		});
	});

	it("never exceed what their owner can do", async () => {
		setOwner("member", { canCreateServices: true });
		const access = customAccess({
			canCreateServices: true,
			canDeleteProjects: true,
		});
		await withKey(access, async () => {
			const permissions = await resolvePermissions(ctx);
			expect(permissions.service.create).toBe(true);
			expect(permissions.project.delete).toBe(false);
			expect(await hasPermission(ctx, { project: ["delete"] })).toBe(false);
		});
	});

	it("reach everything an owner reaches unless limited to some resources", async () => {
		await withKey({ type: "readOnly", resources: null }, async () => {
			const member = await findMemberByUserId("user-1", "org-1");
			expect(member.accessedServices).toEqual(["app-1", "pg-1"]);
		});

		const resources = {
			accessedProjects: ["project-1"],
			accessedEnvironments: ["env-1"],
			accessedServices: ["app-1"],
		};
		await withKey({ type: "readOnly", resources }, async () => {
			const member = await findMemberByUserId("user-1", "org-1");
			expect(member.accessedServices).toEqual(["app-1"]);
		});
	});

	it("lose resources their owner loses", async () => {
		setOwner("member", { accessedServices: ["app-2"] });
		const key = await restrict({
			type: "readOnly",
			resources: {
				accessedProjects: [],
				accessedEnvironments: [],
				accessedServices: ["app-1", "app-2"],
			},
		});
		expect(key?.member.accessedServices).toEqual(["app-2"]);
	});

	it("don't affect other users or organizations", async () => {
		await withKey({ type: "readOnly", resources: null }, async () => {
			const member = await findMemberByUserId("user-1", "org-2");
			expect(member.role).toBe("owner");
		});
	});
});

describe("custom role API keys", () => {
	const access: ApiKeyAccess = {
		type: "role",
		role: "deployer",
		resources: null,
	};

	beforeEach(() => {
		mocks.isLicensed = true;
		mocks.customRoles = [
			{
				id: "role-1",
				role: "deployer",
				permission: JSON.stringify({ deployment: ["create"] }),
			},
		];
	});

	it("get exactly the role's permissions", async () => {
		await withKey(access, async () => {
			expect(await hasPermission(ctx, { deployment: ["create"] })).toBe(true);
			expect(await hasPermission(ctx, { service: ["read"] })).toBe(false);
		});
	});

	it.each([
		["the license expires", () => (mocks.isLicensed = false)],
		["the role is deleted", () => (mocks.customRoles = [])],
		["the owner is demoted", () => setOwner("member")],
	])("stop working when %s", async (_, change) => {
		change();
		expect(await restrict(access)).toBeNull();
		await expect(
			assertCanGrantApiKeyAccess(mocks.member as never, access),
		).rejects.toThrow(/enterprise license/);
	});
});

describe("assertCanGrantApiKeyAccess", () => {
	it("rejects resources the owner can't reach", async () => {
		await expect(
			assertCanGrantApiKeyAccess(mocks.member as never, {
				type: "readOnly",
				resources: {
					accessedProjects: ["project-of-another-org"],
					accessedEnvironments: [],
					accessedServices: [],
				},
			}),
		).rejects.toThrow(/don't have access/);
	});
});

describe("redactUnreadableEnv", () => {
	const service = {
		applicationId: "app-1",
		environmentId: "env-1",
		env: "service",
		previewBuildArgs: "service",
		buildSecrets: null,
		environment: {
			environmentId: "env-1",
			projectId: "project-1",
			env: "environment",
			project: { projectId: "project-1", env: "project" },
		},
	};

	it.each([
		["envVars", "service"],
		["environmentEnvVars", "environment"],
		["projectEnvVars", "project"],
	])("only keeps what %s allows", (granted, visible) => {
		const text = JSON.stringify(
			redactUnreadableEnv([service], (permission) => permission === granted),
		);
		for (const value of ["service", "environment", "project"]) {
			expect(text.includes(`:"${value}"`)).toBe(value === visible);
		}
		expect(text).toContain('"buildSecrets":null');
	});
});

describe("redactResponseSecrets", () => {
	it("blanks secrets at any depth and keeps everything else", () => {
		const createdAt = new Date();
		expect(
			redactResponseSecrets({
				name: "web",
				env: "SECRET=1",
				buildArgs: "",
				createdAt,
				replicas: 2,
				mounts: [{ mountId: "m1", content: "token" }],
				databasePassword: "hunter2",
			}),
		).toEqual({
			name: "web",
			env: "[redacted]",
			buildArgs: "",
			createdAt,
			replicas: 2,
			mounts: [{ mountId: "m1", content: "[redacted]" }],
			databasePassword: "[redacted]",
		});
	});
});
