import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	findProjectById: vi.fn(),
	deleteProject: vi.fn(),
	checkProjectAccess: vi.fn(async () => undefined),
}));

vi.mock("@dokploy/server/services/sensitive-action", () => ({
	isSensitiveActionAllowed: vi.fn(async () => true),
	SENSITIVE_VERIFICATION_REQUIRED: "SENSITIVE_VERIFICATION_REQUIRED",
}));

vi.mock("@dokploy/server", async () => {
	const environment = await vi.importActual<
		typeof import("@dokploy/server/services/environment")
	>("@dokploy/server/services/environment");
	return {
		IS_CLOUD: false,
		environmentHasServices: environment.environmentHasServices,
		findProjectById: mocks.findProjectById,
		deleteProject: mocks.deleteProject,
	};
});

vi.mock("@dokploy/server/services/permission", () => ({
	checkPermission: vi.fn(async () => undefined),
	checkProjectAccess: mocks.checkProjectAccess,
}));

vi.mock("@/server/api/utils/audit", () => ({
	audit: vi.fn(async () => undefined),
}));

const { projectRouter } = await import("@/server/api/routers/project");

const caller = projectRouter.createCaller({
	user: { id: "u1", role: "owner" },
	session: { id: "s1", activeOrganizationId: "org-a" },
} as Parameters<typeof projectRouter.createCaller>[0]);

const emptyEnvironment = {
	environmentId: "env-1",
	applications: [],
	compose: [],
	libsql: [],
	mariadb: [],
	mongo: [],
	mysql: [],
	postgres: [],
	redis: [],
};

const projectWith = (environments: object[]) => ({
	projectId: "p1",
	name: "demo",
	organizationId: "org-a",
	environments,
});

beforeEach(() => {
	vi.clearAllMocks();
	mocks.deleteProject.mockResolvedValue({ projectId: "p1" });
});

describe("project.remove", () => {
	it("deletes a project whose environments have no services", async () => {
		mocks.findProjectById.mockResolvedValue(
			projectWith([
				emptyEnvironment,
				{ ...emptyEnvironment, environmentId: "env-2" },
			]),
		);
		await caller.remove({ projectId: "p1" });
		expect(mocks.deleteProject).toHaveBeenCalledWith("p1");
	});

	for (const key of [
		"applications",
		"compose",
		"libsql",
		"mariadb",
		"mongo",
		"mysql",
		"postgres",
		"redis",
	]) {
		it(`refuses when an environment still has ${key}`, async () => {
			mocks.findProjectById.mockResolvedValue(
				projectWith([
					emptyEnvironment,
					{ ...emptyEnvironment, environmentId: "env-2", [key]: [{}] },
				]),
			);
			await expect(caller.remove({ projectId: "p1" })).rejects.toMatchObject({
				code: "BAD_REQUEST",
			});
			expect(mocks.deleteProject).not.toHaveBeenCalled();
		});
	}
});
