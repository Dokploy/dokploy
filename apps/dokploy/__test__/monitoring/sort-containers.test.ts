import { describe, expect, it } from "vitest";
import { sortContainers } from "~/components/dashboard/monitoring/server/sort-containers";

type Container = Parameters<typeof sortContainers>[0][number];

const container = (
	name: string,
	overrides: Partial<Container> = {},
): Container => ({
	id: name,
	name,
	image: "nginx:alpine",
	state: "running",
	cpu: 0,
	memUsed: 0,
	memLimit: 0,
	netRx: 0,
	netTx: 0,
	diskRead: 0,
	diskWrite: 0,
	...overrides,
});

const order = (containers: Container[], sort: string) =>
	sortContainers(containers, sort).map(({ name }) => name);

describe("sortContainers", () => {
	const containers = [
		container("web", {
			cpu: 9.5,
			memUsed: 200,
			netRx: 1,
			netTx: 50,
			image: "nginx:alpine",
			health: "healthy",
			state: "paused",
		}),
		container("db", {
			cpu: 10.2,
			memUsed: 90,
			netRx: 30,
			netTx: 5,
			image: "postgres:18",
			health: "unhealthy",
		}),
		container("cache", {
			cpu: 0.3,
			memUsed: 1000,
			netRx: 40,
			netTx: 2,
			image: "redis:8",
			health: "starting",
		}),
	];

	it.each([
		["name-asc", ["cache", "db", "web"]],
		["cpu-desc", ["db", "web", "cache"]],
		["memory-desc", ["cache", "web", "db"]],
		["net-desc", ["web", "cache", "db"]],
		["health-asc", ["db", "cache", "web"]],
		["image-asc", ["web", "db", "cache"]],
		["status-asc", ["web", "cache", "db"]],
	])("sorts by %s", (sort, expected) => {
		expect(order(containers, sort)).toEqual(expected);
	});

	it("turns the order around for the other direction", () => {
		expect(order(containers, "memory-asc")).toEqual(["db", "web", "cache"]);
	});

	it("puts containers without a health check after the healthy ones", () => {
		const mixed = [container("plain"), ...containers];
		expect(order(mixed, "health-asc")).toEqual(["db", "cache", "web", "plain"]);
	});

	it("keeps equal containers in name order in both directions", () => {
		const idle = [container("c"), container("a"), container("b")];
		expect(order(idle, "cpu-desc")).toEqual(["a", "b", "c"]);
		expect(order(idle, "cpu-asc")).toEqual(["a", "b", "c"]);
	});

	it("does not reorder the query data", () => {
		const data = [container("b"), container("a")];
		sortContainers(data, "name-asc");
		expect(data.map(({ name }) => name)).toEqual(["b", "a"]);
	});
});
