import { apiUpdateApplication } from "@dokploy/server/db/schema/application";
import { describe, expect, it } from "vitest";

describe("Swarm update and rollback config", () => {
	it("defaults parallelism to one when only the order is selected", () => {
		const input = apiUpdateApplication.parse({
			applicationId: "app",
			updateConfigSwarm: { Order: "stop-first", Parallelism: undefined },
			rollbackConfigSwarm: { Order: "stop-first" },
		});

		const expected = { Order: "stop-first", Parallelism: 1 };
		expect(input.updateConfigSwarm).toEqual(expected);
		expect(input.rollbackConfigSwarm).toEqual(expected);
	});

	it("preserves explicit parallelism and allows clearing a config", () => {
		const input = {
			applicationId: "app",
			updateConfigSwarm: { Order: "start-first", Parallelism: 0 },
			rollbackConfigSwarm: null,
		};

		expect(apiUpdateApplication.parse(input)).toEqual(input);
	});
});
