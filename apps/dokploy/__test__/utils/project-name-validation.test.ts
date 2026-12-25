import { apiCreateProject, apiUpdateProject } from "@dokploy/server/db/schema";
import { projectNameSchema } from "@dokploy/server/utils/project-name-validation";
import { describe, expect, it } from "vitest";

describe("projectNameSchema", () => {
	it.each(["Shop", "my-shop", "a9shop", "Shop 2", "a.b"])(
		"accepts %j",
		(name) => {
			expect(projectNameSchema.safeParse(name).success).toBe(true);
		},
	);

	it("trims the name", () => {
		expect(projectNameSchema.parse("  Shop  ")).toBe("Shop");
	});

	it.each(["", "   ", "9 lives shop", " 9shop", "-", "shop!"])(
		"rejects %j",
		(name) => {
			expect(projectNameSchema.safeParse(name).success).toBe(false);
		},
	);
});

describe("project API input", () => {
	it("project.update rejects a blank name", () => {
		expect(
			apiUpdateProject.safeParse({ projectId: "p1", name: "   " }).success,
		).toBe(false);
	});

	it("project.update still allows leaving the name out", () => {
		expect(apiUpdateProject.safeParse({ projectId: "p1" }).success).toBe(true);
	});

	it("project.update trims the name", () => {
		expect(
			apiUpdateProject.parse({ projectId: "p1", name: " Shop " }).name,
		).toBe("Shop");
	});

	it("project.create rejects a blank name", () => {
		expect(apiCreateProject.safeParse({ name: "   " }).success).toBe(false);
	});

	it("project.create trims the name", () => {
		expect(apiCreateProject.parse({ name: " Shop " }).name).toBe("Shop");
	});
});
