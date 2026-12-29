import { getApiKeyOrganizationId } from "@dokploy/server/lib/api-key-metadata";
import { describe, expect, it } from "vitest";

describe("getApiKeyOrganizationId", () => {
	it("returns the organization of a key created from the dashboard", () => {
		expect(
			getApiKeyOrganizationId(JSON.stringify({ organizationId: "org-1" })),
		).toBe("org-1");
	});

	it.each([
		["null metadata (migrated legacy token)", null],
		["undefined metadata", undefined],
		["empty string", ""],
		["empty object", "{}"],
		["JSON null", "null"],
		["empty organizationId", JSON.stringify({ organizationId: "" })],
		["non-string organizationId", JSON.stringify({ organizationId: 42 })],
		["invalid JSON", "{not json"],
	])("returns undefined for %s", (_label, metadata) => {
		expect(getApiKeyOrganizationId(metadata)).toBeUndefined();
	});
});
