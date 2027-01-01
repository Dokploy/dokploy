import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ProjectCard } from "~/components/dashboard/projects/project-card";
import type { ProjectRow } from "~/components/dashboard/projects/project-services";

vi.mock("@tanstack/react-router", () => ({ Link: "a" }));
vi.mock("~/components/dashboard/projects/project-actions", () => ({
	ProjectActions: () => null,
	useProjectContextMenu: () => ({}),
}));

function renderCard(tags: { name: string; color: string | null }[]) {
	const createdAt = new Date().toISOString();
	const organizationId = "org";
	const project: ProjectRow["project"] = {
		projectId: "example",
		name: "Example",
		createdAt,
		organizationId,
		description: null,
		icon: null,
		assignedTo: null,
		env: "",
		environments: [],
		projectTags: tags.map((tag, index) => ({
			id: String(index),
			projectId: "example",
			tagId: String(index),
			tag: { ...tag, tagId: String(index), createdAt, organizationId },
		})),
	};

	return renderToStaticMarkup(
		createElement(ProjectCard, { project, services: [], health: "idle" }),
	);
}

describe("project card tags", () => {
	it("shows every tag name and its configured color on the card", () => {
		const html = renderCard([
			{ name: "Production", color: "#123456" },
			{ name: "Backend", color: null },
		]);

		expect(html).toContain(">Production</span>");
		expect(html).toContain("color:#123456");
		expect(html).toContain(">Backend</span>");
	});

	it("omits the tag count and badges for untagged projects", () => {
		const html = renderCard([]);
		expect(html).not.toContain("0 tags");
		expect(html).not.toContain('data-slot="badge"');
	});
});
