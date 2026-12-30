import { describe, expect, it } from "vitest";
import { summarizeServers } from "~/components/dashboard/projects/server-summary";

describe("server summary on Home", () => {
	it("doesn't call servers fine before they answered", () => {
		expect(summarizeServers(["checking", "reachable"])).toEqual({
			reachable: 1,
			failing: false,
			hint: "1 checking",
		});
	});

	it("reports servers that can't be reached or are switched off", () => {
		expect(
			summarizeServers(["reachable", "unreachable", "inactive", "checking"]),
		).toEqual({
			reachable: 1,
			failing: true,
			hint: "1 unreachable, 1 inactive, 1 checking",
		});
	});

	it("covers all reachable and none at all", () => {
		expect(summarizeServers(["reachable"]).hint).toBe("All reachable");
		expect(summarizeServers([])).toEqual({
			reachable: 0,
			failing: false,
			hint: "No remote servers",
		});
	});
});
