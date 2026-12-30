import { describe, expect, it } from "vitest";
import {
	deploymentStatusLabel,
	extractProjectServices,
	middleTruncate,
	type Project,
	scoreProjectMatch,
	summarizeDeployments,
} from "~/components/dashboard/projects/project-utils";

const makeProject = (
	overrides: Partial<Project> & { projectId: string; name: string },
): Project =>
	({
		description: null,
		createdAt: "2026-12-28T00:00:00.000Z",
		organizationId: "org-1",
		env: "",
		assignedTo: null,
		projectTags: [],
		environments: [],
		...overrides,
	}) as Project;

describe("project-utils", () => {
	it("extracts all service types with their real ids and statuses", () => {
		const project = makeProject({
			projectId: "p1",
			name: "api-gateway",
			environments: [
				{
					environmentId: "env-prod",
					name: "production",
					isDefault: true,
					applications: [
						{
							applicationId: "app-1",
							name: "public-api",
							applicationStatus: "done",
						},
					],
					compose: [
						{
							composeId: "cmp-1",
							name: "queue-worker",
							composeStatus: "error",
						},
					],
					postgres: [
						{
							postgresId: "pg-1",
							name: "primary-db",
							applicationStatus: "done",
						},
					],
					mysql: [],
					mariadb: [],
					mongo: [],
					redis: [
						{
							redisId: "rd-1",
							name: "queue-redis",
							applicationStatus: "running",
						},
					],
					libsql: [],
				},
			],
		});

		const services = extractProjectServices(project);
		expect(services).toHaveLength(4);
		expect(services.map((s) => `${s.type}:${s.id}:${s.status}`)).toEqual([
			"application:app-1:done",
			"compose:cmp-1:error",
			"postgres:pg-1:done",
			"redis:rd-1:running",
		]);

		const summary = summarizeDeployments(services);
		expect(summary.primaryStatus).toBe("error");
		expect(summary.label).toBe("2 completed · 1 deploying · 1 failed");
	});

	it("ranks an exact match ahead of prefixed names even at the end of 150 projects", () => {
		const projects = [
			...Array.from({ length: 149 }, (_, i) =>
				makeProject({
					projectId: `p-${i}`,
					name: `target-${String(i).padStart(3, "0")}`,
				}),
			),
			makeProject({ projectId: "p-exact", name: "target" }),
		];

		const ranked = projects
			.map((project) => {
				const services = extractProjectServices(project);
				const row = {
					project,
					services,
					serviceCount: services.length,
					deployments: summarizeDeployments(services),
				};
				return {
					project,
					...scoreProjectMatch(row, "target"),
				};
			})
			.sort((a, b) => b.score - a.score);

		expect(ranked[0]?.project.projectId).toBe("p-exact");
		expect(ranked[0]?.score).toBe(1000);
	});

	it("matches services by name and type, and formats long names with middle truncation", () => {
		const project = makeProject({
			projectId: "p2",
			name: "acme-infrastructure-backend-production",
			environments: [
				{
					environmentId: "env-1",
					name: "production",
					isDefault: true,
					applications: [],
					compose: [],
					postgres: [],
					mysql: [],
					mariadb: [],
					mongo: [],
					redis: [
						{
							redisId: "rd-9",
							name: "session-cache",
							applicationStatus: "done",
						},
					],
					libsql: [],
				},
			],
		});

		const services = extractProjectServices(project);
		const row = {
			project,
			services,
			serviceCount: services.length,
			deployments: summarizeDeployments(services),
		};

		const match = scoreProjectMatch(row, "redis");
		expect(match.score).toBeGreaterThan(0);
		expect(match.matchedServices).toHaveLength(1);
		expect(match.matchedServices[0]?.id).toBe("rd-9");

		const truncated = middleTruncate(project.name, 26);
		expect(truncated.startsWith("acme-infrast")).toBe(true);
		expect(truncated.endsWith("d-production")).toBe(true);
		expect(truncated).toContain("…");
		expect(deploymentStatusLabel("done")).toBe("Completed");
		expect(deploymentStatusLabel("running")).toBe("Deploying");
		expect(deploymentStatusLabel("error")).toBe("Failed");
	});

	it("matches projects by empty environment name", () => {
		const project = makeProject({
			projectId: "p-empty-env",
			name: "payments",
			environments: [
				{
					environmentId: "env-staging",
					name: "staging",
					isDefault: false,
					applications: [],
					compose: [],
					postgres: [],
					mysql: [],
					mariadb: [],
					mongo: [],
					redis: [],
					libsql: [],
				},
			],
		});

		const services = extractProjectServices(project);
		const row = {
			project,
			services,
			serviceCount: 0,
			deployments: summarizeDeployments(services),
		};

		const match = scoreProjectMatch(row, "staging");
		expect(match.score).toBe(300);
		expect(match.matchedServices).toEqual([]);
	});
});
