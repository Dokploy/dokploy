import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
	granted: new Set<string>(),
	member: { role: "member", accessedServices: ["api"] as string[] },
	connections: vi.fn(),
	replicas: vi.fn(),
}));

vi.mock("@dokploy/server", () => ({
	IS_CLOUD: false,
	findEnvironmentConnections: state.connections,
	findEnvironmentReplicas: state.replicas,
}));

vi.mock("@dokploy/server/services/permission", () => ({
	checkEnvironmentAccess: vi.fn(async (_ctx, environmentId: string) => {
		if (environmentId !== "env-1") throw new Error("no access");
	}),
	getServiceAccess: vi.fn(
		async () => (id: string) =>
			state.member.role === "owner" ||
			state.member.accessedServices.includes(id),
	),
	hasPermission: vi.fn(async (_ctx, permission: Record<string, string[]>) =>
		Object.keys(permission).every((name) => state.granted.has(name)),
	),
}));

vi.mock("@dokploy/server/lib/auth", () => ({ validateRequest: vi.fn() }));
vi.mock("@/server/api/utils/audit", () => ({ audit: vi.fn() }));
vi.mock("@/server/api/utils/plan-limits", () => ({
	assertEnvironmentLimit: vi.fn(),
}));

const { environmentRouter } = await import("@/server/api/routers/environment");

const caller = environmentRouter.createCaller({
	session: { userId: "user-1", activeOrganizationId: "org-1" },
	user: { id: "user-1", email: "user@example.com", role: "member" },
} as Parameters<typeof environmentRouter.createCaller>[0]);

describe("environment.connections and environment.replicas access", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		state.granted = new Set(["envVars", "domain", "service"]);
		state.member = { role: "member", accessedServices: ["api"] };
		state.connections.mockResolvedValue([{ from: "a", to: "b", keys: [] }]);
		state.replicas.mockResolvedValue([]);
	});

	it("returns no connections without permission to read variables", async () => {
		state.granted = new Set(["domain"]);
		expect(await caller.connections({ environmentId: "env-1" })).toEqual([]);
		expect(state.connections).not.toHaveBeenCalled();
	});

	it("limits a member to the services they can open", async () => {
		await caller.connections({ environmentId: "env-1" });
		const { canAccess } = state.connections.mock.calls[0]?.[1] ?? {};
		expect([canAccess("api"), canAccess("db")]).toEqual([true, false]);

		await caller.replicas({ environmentId: "env-1" });
		const replicaAccess = state.replicas.mock.calls[0]?.[1];
		expect([replicaAccess("api"), replicaAccess("db")]).toEqual([true, false]);
	});

	it("gives an owner every service", async () => {
		state.member = { role: "owner", accessedServices: [] };
		await caller.connections({ environmentId: "env-1" });
		expect(state.connections.mock.calls[0]?.[1].canAccess("db")).toBe(true);
	});

	it("returns no replicas without permission to read services", async () => {
		state.granted = new Set(["envVars", "domain"]);
		expect(await caller.replicas({ environmentId: "env-1" })).toEqual([]);
		expect(state.replicas).not.toHaveBeenCalled();
	});

	it("uses domains only with permission to read them", async () => {
		await caller.connections({ environmentId: "env-1" });
		expect(state.connections.mock.calls[0]?.[1].includeDomains).toBe(true);

		state.connections.mockClear();
		state.granted = new Set(["envVars"]);
		await caller.connections({ environmentId: "env-1" });
		expect(state.connections.mock.calls[0]?.[1].includeDomains).toBe(false);
	});

	it("rejects an environment the user can't access", async () => {
		await expect(
			caller.connections({ environmentId: "other" }),
		).rejects.toThrow("no access");
		await expect(caller.replicas({ environmentId: "other" })).rejects.toThrow(
			"no access",
		);
	});
});
