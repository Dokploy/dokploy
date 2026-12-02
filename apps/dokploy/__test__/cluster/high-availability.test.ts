import {
	getHighAvailabilityChecks,
	getHighAvailabilityHealth,
	type HighAvailabilityApplication,
	type HighAvailabilityNode,
} from "@dokploy/server/services/high-availability";
import { describe, expect, it } from "vitest";

const node = (
	role: "manager" | "worker",
	overrides: {
		state?: HighAvailabilityNode["Status"]["State"];
		availability?: HighAvailabilityNode["Spec"]["Availability"];
	} = {},
) =>
	({
		Spec: {
			Name: "",
			Labels: {},
			Role: role,
			Availability: overrides.availability ?? "active",
		},
		Status: { State: overrides.state ?? "ready", Message: "", Addr: "" },
	}) as HighAvailabilityNode;

const app = (
	overrides: Partial<HighAvailabilityApplication> = {},
): HighAvailabilityApplication =>
	({
		sourceType: "docker",
		registry: null,
		buildRegistry: null,
		mounts: [],
		ports: [],
		healthCheckSwarm: { Test: ["CMD", "true"] },
		...overrides,
	}) as HighAvailabilityApplication;

const failing = (checks: ReturnType<typeof getHighAvailabilityChecks>) =>
	checks.filter((c) => !c.ok).map((c) => c.id);

const cluster = [node("manager"), node("worker")];

describe("getHighAvailabilityChecks", () => {
	it("passes for a stateless app with a health check on 2 nodes", () => {
		expect(failing(getHighAvailabilityChecks(app(), cluster, false))).toEqual(
			[],
		);
	});

	it("requires the app to have no mounts", () => {
		const checks = getHighAvailabilityChecks(
			app({ mounts: [{}] as HighAvailabilityApplication["mounts"] }),
			cluster,
			false,
		);
		expect(failing(checks)).toEqual(["stateless"]);
	});

	it("requires a registry when the image is built on the server", () => {
		const built = app({ sourceType: "github" });
		expect(failing(getHighAvailabilityChecks(built, cluster, false))).toEqual([
			"image",
		]);

		const withRegistry = app({
			sourceType: "github",
			registry: {} as HighAvailabilityApplication["registry"],
		});
		expect(
			failing(getHighAvailabilityChecks(withRegistry, cluster, false)),
		).toEqual([]);
	});

	it("requires a health check and rejects NONE", () => {
		expect(
			failing(
				getHighAvailabilityChecks(
					app({ healthCheckSwarm: null }),
					cluster,
					false,
				),
			),
		).toEqual(["healthcheck"]);
		expect(
			failing(
				getHighAvailabilityChecks(
					app({ healthCheckSwarm: { Test: ["NONE"] } }),
					cluster,
					false,
				),
			),
		).toEqual(["healthcheck"]);
	});

	it("rejects host-mode ports", () => {
		const ports = [
			{ publishMode: "host" },
		] as HighAvailabilityApplication["ports"];
		expect(
			failing(getHighAvailabilityChecks(app({ ports }), cluster, false)),
		).toEqual(["hostPorts"]);
	});

	it("only counts ready and active nodes", () => {
		const nodes = [
			node("manager"),
			node("worker", { state: "down" }),
			node("worker", { availability: "drain" }),
		];
		expect(failing(getHighAvailabilityChecks(app(), nodes, false))).toEqual([
			"nodes",
		]);
	});

	it("needs 2 workers when replicas run only on workers", () => {
		expect(failing(getHighAvailabilityChecks(app(), cluster, true))).toEqual([
			"nodes",
		]);
		expect(
			failing(
				getHighAvailabilityChecks(
					app(),
					[node("manager"), node("worker"), node("worker")],
					true,
				),
			),
		).toEqual([]);
	});
});

describe("getHighAvailabilityHealth", () => {
	const running = (node: string) => ({ node, state: "running" });

	it("is healthy when every replica runs on its own node", () => {
		expect(
			getHighAvailabilityHealth(2, [running("a"), running("b")], 2),
		).toEqual({ running: 2, degraded: null, canRebalance: false });
	});

	it("is degraded when fewer replicas than desired are running", () => {
		const health = getHighAvailabilityHealth(
			2,
			[running("a"), { node: "b", state: "starting" }],
			2,
		);
		expect(health.running).toBe(1);
		expect(health.degraded).toContain("1 of 2 replicas running");
	});

	it("is degraded when replicas stack on one node while others are available", () => {
		const health = getHighAvailabilityHealth(
			2,
			[running("a"), running("a")],
			2,
		);
		expect(health.degraded).toContain("Rebalance");
	});

	it("is degraded without rebalance when only one node is available", () => {
		const health = getHighAvailabilityHealth(
			2,
			[running("a"), running("a")],
			1,
		);
		expect(health.degraded).toContain("only 1 node(s) are available");
		expect(health.canRebalance).toBe(false);
	});

	it("only expects as many nodes as running replicas", () => {
		expect(
			getHighAvailabilityHealth(2, [running("a"), running("b")], 3).degraded,
		).toBeNull();
	});
});
