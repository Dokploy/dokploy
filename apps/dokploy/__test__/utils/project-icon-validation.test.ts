import { apiCreateProject, apiUpdateProject } from "@dokploy/server/db/schema";
import { describe, expect, it } from "vitest";

const create = (icon: unknown) =>
	apiCreateProject.safeParse({ name: "Shop", icon });
const update = (icon: unknown) =>
	apiUpdateProject.safeParse({ projectId: "p1", icon });

describe("project icon", () => {
	it("accepts an https link", () => {
		const icon = "https://example.com/logo.png?v=2";
		expect(create(icon).data?.icon).toBe(icon);
		expect(update(` ${icon} `).data?.icon).toBe(icon);
	});

	it("clears the icon with an empty value and keeps it when left out", () => {
		expect(update("").data?.icon).toBeNull();
		expect(update(null).data?.icon).toBeNull();
		expect(apiUpdateProject.parse({ projectId: "p1" })).not.toHaveProperty(
			"icon",
		);
	});

	it.each([
		"javascript:alert(1)",
		"data:image/svg+xml;base64,PHN2Zz4=",
		"http://example.com/logo.png",
		"//example.com/logo.png",
		"/api/health",
		"https:/api/health",
		"https://",
		"https://user:pass@example.com/logo.png",
		"blob:https://example.com/1",
		"file:///etc/passwd",
		`https://example.com/${"a".repeat(2048)}`,
	])("refuses %s", (icon) => {
		expect(create(icon).success).toBe(false);
		expect(update(icon).success).toBe(false);
	});
});
