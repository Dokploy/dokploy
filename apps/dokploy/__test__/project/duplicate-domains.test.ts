import { expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	createApplication: vi.fn(),
	createDomain: vi.fn(),
}));

vi.mock("@dokploy/server/db", () => ({ db: {} }));
vi.mock("@dokploy/server", async (importOriginal) => ({
	...(await importOriginal<typeof import("@dokploy/server")>()),
	assertServiceRepositoryAllowed: vi.fn(),
	createApplication: mocks.createApplication,
	createDomain: mocks.createDomain,
	findApplicationById: async () => ({
		applicationId: "source",
		name: "web",
		appName: "web-abc123",
		domains: [{ domainId: "domain-1", host: "app.test", enabled: true }],
		security: [],
		ports: [],
		redirects: [],
		mounts: [],
	}),
	findEnvironmentById: async () => ({
		environmentId: "env-1",
		project: { projectId: "project-1", organizationId: "org-1" },
	}),
}));
vi.mock("@dokploy/server/services/permission", async (importOriginal) => ({
	...(await importOriginal<
		typeof import("@dokploy/server/services/permission")
	>()),
	addNewService: vi.fn(),
	checkProjectAccess: vi.fn(),
	checkServicePermissionAndAccess: vi.fn(),
	getDomainRestriction: async () => null,
	hasPermission: async () => true,
}));
vi.mock("@/server/api/utils/audit", async (importOriginal) => ({
	...(await importOriginal<typeof import("@/server/api/utils/audit")>()),
	audit: vi.fn(),
}));

const { projectRouter } = await import("@/server/api/routers/project");

const caller = projectRouter.createCaller({
	user: { id: "user-1", role: "owner" },
	session: { activeOrganizationId: "org-1" },
	req: { headers: {} },
} as never);

it("renames the copy and keeps its domain enabled in project.duplicate", async () => {
	mocks.createApplication.mockResolvedValue({
		applicationId: "copy",
		appName: "web-def456",
	});

	await caller.duplicate({
		sourceEnvironmentId: "env-1",
		name: "copy",
		duplicateInSameProject: true,
		selectedServices: [{ id: "source", type: "application" }],
	});

	expect(mocks.createApplication).toHaveBeenCalledExactlyOnceWith(
		expect.objectContaining({ name: "web (copy)", environmentId: "env-1" }),
	);
	expect(mocks.createDomain).toHaveBeenCalledExactlyOnceWith({
		host: "app.test",
		enabled: true,
		applicationId: "copy",
		domainType: "application",
	});
});
