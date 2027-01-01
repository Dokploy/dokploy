import {
	apiCreateProject,
	apiUpdateApplication,
	apiUpdateCompose,
	apiUpdateProject,
} from "@dokploy/server/db/schema";
import { editedServiceIconSchema } from "@dokploy/server/utils/project-icon-validation";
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

describe.each([
	["application", apiUpdateApplication, { applicationId: "a1" }],
	["compose", apiUpdateCompose, { composeId: "c1" }],
])("%s icon", (_, schema, id) => {
	const update = (icon: unknown) => schema.safeParse({ ...id, icon });

	it.each([
		"https://example.com/logo.png",
		"data:image/svg+xml;base64,PHN2Zz4=",
	])("accepts %s", (icon) => {
		expect(update(icon).data?.icon).toBe(icon);
	});

	it("clears the icon with an empty value and keeps it when left out", () => {
		expect(update("").data?.icon).toBeNull();
		expect(schema.parse(id)).not.toHaveProperty("icon");
	});

	it.each([
		"javascript:alert(1)",
		"data:text/html;base64,PHN2Zz4=",
		"http://example.com/logo.png",
		"/api/health",
		"https://user:pass@example.com/logo.png",
	])("refuses %s", (icon) => {
		expect(update(icon).success).toBe(false);
	});
});

describe("icon in the edit form", () => {
	const saved = "http://example.com/logo.png";
	const schema = editedServiceIconSchema(saved);

	it("lets an older saved icon through while it is unchanged", () => {
		expect(schema.safeParse(saved).success).toBe(true);
	});

	it.each(["", "https://example.com/new.png"])(
		"accepts a change to %j",
		(icon) => {
			expect(schema.safeParse(icon).success).toBe(true);
		},
	);

	it("still refuses a new icon that isn't allowed", () => {
		const result = schema.safeParse("http://example.com/other.png");
		expect(result.error?.issues[0]?.message).toBe(
			"Use a link that starts with https://",
		);
	});
});
