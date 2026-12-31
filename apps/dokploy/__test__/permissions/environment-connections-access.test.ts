import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	findEnvironmentById: vi.fn(),
	findEnvironmentConnections: vi.fn(),
	findMemberByUserId: vi.fn(),
	findAllDeploymentsCentralized: vi.fn(),
}));

vi.mock("@dokploy/server", async (importOriginal) => ({
	...(await importOriginal<typeof import("@dokploy/server")>()),
	findEnvironmentById: mocks.findEnvironmentById,
	findEnvironmentConnections: mocks.findEnvironmentConnections,
	findAllDeploymentsCentralized: mocks.findAllDeploymentsCentralized,
}));

vi.mock("@dokploy/server/services/permission", async (importOriginal) => ({
	...(await importOriginal<
		typeof import("@dokploy/server/services/permission")
	>()),
	findMemberByUserId: mocks.findMemberByUserId,
	checkPermission: vi.fn(async () => undefined),
}));

vi.mock("@/server/queues/queueSetup", () => ({
	cleanQueuesByApplication: vi.fn(),
	cleanQueuesByCompose: vi.fn(),
	killDockerBuild: vi.fn(),
	myQueue: { add: vi.fn() },
}));

const { environmentRouter } = await import("@/server/api/routers/environment");
const { deploymentRouter } = await import("@/server/api/routers/deployment");

const context = (role: string) =>
	({
		session: { activeOrganizationId: "org-1" },
		user: { id: "user-1", email: "user@example.com", role },
	}) as never;

const connections = (role: string) =>
	environmentRouter
		.createCaller(context(role))
		.connections({ environmentId: "env-1" });

beforeEach(() => {
	vi.clearAllMocks();
	mocks.findEnvironmentById.mockResolvedValue({
		environmentId: "env-1",
		project: { organizationId: "org-1" },
	});
	mocks.findEnvironmentConnections.mockResolvedValue([]);
	mocks.findAllDeploymentsCentralized.mockResolvedValue([]);
});

describe("environment.connections", () => {
	it("rejects an environment of another organization, even for an owner", async () => {
		mocks.findEnvironmentById.mockResolvedValue({
			environmentId: "env-1",
			project: { organizationId: "org-2" },
		});

		await expect(connections("owner")).rejects.toMatchObject({
			code: "FORBIDDEN",
		});
		expect(mocks.findEnvironmentConnections).not.toHaveBeenCalled();
	});

	it("rejects a member without access to the environment", async () => {
		mocks.findMemberByUserId.mockResolvedValue({
			accessedEnvironments: [],
			accessedServices: ["app-1"],
		});

		await expect(connections("member")).rejects.toMatchObject({
			code: "FORBIDDEN",
		});
		expect(mocks.findEnvironmentConnections).not.toHaveBeenCalled();
	});

	it("only looks at the services a member can access", async () => {
		mocks.findMemberByUserId.mockResolvedValue({
			accessedEnvironments: ["env-1"],
			accessedServices: ["app-1"],
		});

		await connections("member");

		const canAccess = mocks.findEnvironmentConnections.mock.calls[0]?.[1];
		expect(canAccess("app-1")).toBe(true);
		expect(canAccess("app-2")).toBe(false);
	});
});

describe("deployment.allCentralized", () => {
	it("passes the limit on, and returns everything without one", async () => {
		const caller = deploymentRouter.createCaller(context("owner"));

		await caller.allCentralized({ limit: 5 });
		await caller.allCentralized();

		expect(
			mocks.findAllDeploymentsCentralized.mock.calls.map((call) => call[2]),
		).toEqual([5, undefined]);
	});
});
