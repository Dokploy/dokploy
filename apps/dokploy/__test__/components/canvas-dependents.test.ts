import { describe, expect, it } from "vitest";
import {
	getDependents,
	isBroken,
} from "../../src/components/dashboard/project/connections";

describe("isBroken", () => {
	it.each([
		["done", "idle", true],
		["done", "error", false],
		["done", "done", false],
		["done", "running", false],
		["idle", "idle", false],
		["error", "error", false],
	])("from %s to %s is %s", (from, to, expected) => {
		expect(isBroken({ status: from }, { status: to })).toBe(expected);
	});

	it("is false for a service that is not on the canvas", () => {
		expect(isBroken({ status: "done" }, undefined)).toBe(false);
	});
});

describe("getDependents", () => {
	it("lists who uses the service, not what it uses", () => {
		const [api, worker] = [{ id: "api" }, { id: "worker" }];
		expect(
			getDependents(
				"api",
				[
					{ from: "worker", to: "api", keys: ["API_URL"] },
					{ from: "api", to: "db", keys: ["DB"] },
					{ from: "gone", to: "api", keys: ["API_URL"] },
				],
				[api, worker, { id: "db" }],
			),
		).toEqual([{ service: worker, keys: ["API_URL"] }]);
	});
});
