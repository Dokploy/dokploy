import {
	parseDockerSize,
	sumContainers,
} from "@dokploy/server/services/service-usage";
import { describe, expect, it } from "vitest";

const container = (fields: object) =>
	({ name: "x", cpu: 0, memUsed: 0, ...fields }) as never;

describe("sumContainers", () => {
	it("adds up replicas and compose containers of one service", () => {
		const containers = [
			container({ service: "app-1", cpu: 10, memUsed: 100 }),
			container({ service: "app-1", cpu: 5, memUsed: 50 }),
			container({ project: "stack-1", service: "web", cpu: 1, memUsed: 1 }),
			container({ service: "app-10", cpu: 99, memUsed: 999 }),
		];

		expect(sumContainers(containers, "app-1")).toEqual({
			cpu: 15,
			memUsed: 150,
		});
		expect(sumContainers(containers, "stack-1")).toEqual({
			cpu: 1,
			memUsed: 1,
		});
	});

	it("tells a service without containers from one that uses nothing", () => {
		expect(sumContainers([], "app-1")).toBeUndefined();
		expect(sumContainers([container({ service: "app-1" })], "app-1")).toEqual({
			cpu: 0,
			memUsed: 0,
		});
	});
});

describe("parseDockerSize", () => {
	it.each([
		["0B", 0],
		["102.8kB", 102_800],
		["48.12MB", 48_120_000],
		["1.2GB", 1_200_000_000],
		["N/A", undefined],
		["", undefined],
		[null, undefined],
	])("reads %s", (size, bytes) => {
		const parsed = parseDockerSize(size);
		if (bytes === undefined) expect(parsed).toBeUndefined();
		else expect(parsed).toBeCloseTo(bytes);
	});
});
