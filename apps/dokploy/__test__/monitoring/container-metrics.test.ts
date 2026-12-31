import { getAgentContainerMetrics } from "@dokploy/server/services/agent-metrics";
import { beforeEach, describe, expect, it, vi } from "vitest";

const findMany = vi.hoisted(() => vi.fn());

vi.mock("@dokploy/server/db", () => ({
	db: { query: { agentMetrics: { findMany } } },
}));
vi.mock("@dokploy/server/services/web-server-settings", () => ({
	getWebServerSettings: async () => ({ agentConfig: { token: "token" } }),
}));

const HOST_MEMORY = 8000;

const container = (name: string, fields: object) => ({
	name,
	project: "stack-1",
	cpu: 1,
	memUsed: 100,
	memLimit: HOST_MEMORY,
	netRx: 0,
	netTx: 0,
	diskRead: 0,
	diskWrite: 0,
	...fields,
});

const report = (...containers: object[]) =>
	findMany.mockResolvedValue([
		{ createdAt: new Date(), host: { memTotal: HOST_MEMORY }, containers },
	]);

const latest = async (appName?: string) =>
	(await getAgentContainerMetrics(null, appName, "1h", "stack-1")).points[0];

describe("getAgentContainerMetrics", () => {
	beforeEach(() => {
		report(
			container("stack-1-web-1", { cpu: 2, memUsed: 600 }),
			container("stack-1-db-1", {}),
			container("other-1", { project: "other", memUsed: 5000 }),
		);
	});

	it("adds up all containers of the service when none is chosen", async () => {
		expect(await latest()).toMatchObject({ cpu: 3, memUsed: 700, replicas: 2 });
	});

	it("shows only the chosen container", async () => {
		expect(await latest("stack-1-db-1")).toMatchObject({ memUsed: 100 });
	});

	it("never shows containers of another service", async () => {
		expect(await latest("other-1")).toBeUndefined();
	});

	it("doesn't count the server's memory once per container without a limit", async () => {
		expect((await latest())?.memLimit).toBe(HOST_MEMORY);
	});

	it("adds up the limits of limited containers", async () => {
		report(
			container("stack-1-web-1", { memLimit: 512 }),
			container("stack-1-db-1", { memLimit: 256 }),
		);
		expect((await latest())?.memLimit).toBe(768);
	});
});
