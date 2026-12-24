import { beforeEach, describe, expect, it, vi } from "vitest";

const mockMemberData = (
	role: string,
	accessedServices: string[] = [],
	accessedProjects: string[] = [],
) => ({
	id: "member-1",
	role,
	userId: "user-1",
	organizationId: "org-1",
	accessedProjects,
	accessedServices,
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
	user: { id: "user-1", email: "test@test.com" },
});

let memberToReturn: ReturnType<typeof mockMemberData> =
	mockMemberData("member");

// Every service/project id used below belongs to the caller's org-1.
vi.mock("@dokploy/server/db", () => {
	const selectChain = {
		from: () => selectChain,
		innerJoin: () => selectChain,
		where: () => Promise.resolve([{ organizationId: "org-1" }]),
	};
	return {
		db: {
			select: vi.fn(() => selectChain),
			query: {
				member: {
					findFirst: vi.fn(() => Promise.resolve(memberToReturn)),
					findMany: vi.fn(() => Promise.resolve([])),
				},
				organizationRole: {
					findFirst: vi.fn(),
					findMany: vi.fn(() => Promise.resolve([])),
				},
				projects: {
					findFirst: vi.fn(() => Promise.resolve({ organizationId: "org-1" })),
				},
			},
		},
	};
});

vi.mock("@dokploy/server/services/proprietary/license-key", () => ({
	hasValidLicense: vi.fn(() => Promise.resolve(false)),
}));

const {
	checkServiceAccess,
	checkServiceCreationAccess,
	checkServicePermissionAndAccess,
} = await import("@dokploy/server/services/permission");

const ctx = {
	user: { id: "user-1" },
	session: { activeOrganizationId: "org-1" },
};

beforeEach(() => {
	vi.clearAllMocks();
});

describe("checkServicePermissionAndAccess", () => {
	it("owner bypasses accessedServices check", async () => {
		memberToReturn = mockMemberData("owner", []);
		await expect(
			checkServicePermissionAndAccess(ctx, "service-123", {
				deployment: ["read"],
			}),
		).resolves.toBeUndefined();
	});

	it("admin bypasses accessedServices check", async () => {
		memberToReturn = mockMemberData("admin", []);
		await expect(
			checkServicePermissionAndAccess(ctx, "service-123", {
				backup: ["create"],
			}),
		).resolves.toBeUndefined();
	});

	it("member with access to service passes", async () => {
		memberToReturn = mockMemberData("member", ["service-123"]);
		await expect(
			checkServicePermissionAndAccess(ctx, "service-123", {
				deployment: ["read"],
			}),
		).resolves.toBeUndefined();
	});

	it("member WITHOUT access to service fails", async () => {
		memberToReturn = mockMemberData("member", ["other-service"]);
		await expect(
			checkServicePermissionAndAccess(ctx, "service-123", {
				deployment: ["read"],
			}),
		).rejects.toThrow("You don't have access to this service");
	});

	it("member with empty accessedServices fails", async () => {
		memberToReturn = mockMemberData("member", []);
		await expect(
			checkServicePermissionAndAccess(ctx, "service-123", {
				domain: ["delete"],
			}),
		).rejects.toThrow("You don't have access to this service");
	});
});

describe("checkServiceCreationAccess", () => {
	const environment = { projectId: "project-1", environmentId: "staging" };
	const memberIn = (accessedEnvironments: string[]) => ({
		...mockMemberData("member", [], ["project-1"]),
		canCreateServices: true,
		accessedEnvironments,
	});

	it("allows an environment the member can access", async () => {
		memberToReturn = memberIn(["staging"]);
		await expect(
			checkServiceCreationAccess(ctx, environment),
		).resolves.toBeUndefined();
	});

	it("rejects other environments of the same project", async () => {
		memberToReturn = memberIn(["production"]);
		await expect(checkServiceCreationAccess(ctx, environment)).rejects.toThrow(
			"You don't have access to this environment",
		);
	});

	it("lets owners create anywhere", async () => {
		memberToReturn = mockMemberData("owner");
		await expect(
			checkServiceCreationAccess(ctx, environment),
		).resolves.toBeUndefined();
	});
});

describe("checkServiceAccess", () => {
	it("member with service access passes read check", async () => {
		memberToReturn = mockMemberData("member", ["app-1"]);
		await expect(
			checkServiceAccess(ctx, "app-1", "read"),
		).resolves.toBeUndefined();
	});

	it("member without service access fails read check", async () => {
		memberToReturn = mockMemberData("member", []);
		await expect(checkServiceAccess(ctx, "app-1", "read")).rejects.toThrow(
			"You don't have access to this service",
		);
	});

	it("owner bypasses all access checks", async () => {
		memberToReturn = mockMemberData("owner", [], []);
		await expect(
			checkServiceAccess(ctx, "project-1", "create"),
		).resolves.toBeUndefined();
	});
});
