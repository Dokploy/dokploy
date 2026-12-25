import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
	calls: [] as string[],
	environmentIds: [] as string[],
	tablesWithServices: new Set<unknown>(),
}));

vi.mock("@dokploy/server/db", async () => {
	const schema = await vi.importActual<
		typeof import("@dokploy/server/db/schema")
	>("@dokploy/server/db/schema");

	const select = () => ({
		from: (table: unknown) => ({
			where: () => {
				if (table === schema.projects) {
					return {
						for: (strength: string) => {
							state.calls.push(`lock project ${strength}`);
							return Promise.resolve([{ projectId: "p1" }]);
						},
					};
				}
				if (table === schema.environments) {
					return {
						for: (strength: string) => {
							state.calls.push(`lock environments ${strength}`);
							return Promise.resolve(
								state.environmentIds.map((environmentId) => ({
									environmentId,
								})),
							);
						},
					};
				}
				return {
					limit: () => {
						state.calls.push("check services");
						return Promise.resolve(
							state.tablesWithServices.has(table)
								? [{ environmentId: state.environmentIds[0] }]
								: [],
						);
					},
				};
			},
		}),
	});

	const tx = {
		select,
		delete: () => ({
			where: () => ({
				returning: () => {
					state.calls.push("delete project");
					return Promise.resolve([{ projectId: "p1" }]);
				},
			}),
		}),
	};

	return {
		db: {
			transaction: vi.fn((run: (t: typeof tx) => unknown) => {
				state.calls.push("begin");
				return run(tx);
			}),
		},
	};
});

const schema = await import("@dokploy/server/db/schema");
const { deleteProject } = await import("@dokploy/server/services/project");

const serviceTables = {
	applications: schema.applications,
	compose: schema.compose,
	libsql: schema.libsql,
	mariadb: schema.mariadb,
	mongo: schema.mongo,
	mysql: schema.mysql,
	postgres: schema.postgres,
	redis: schema.redis,
};

beforeEach(() => {
	state.calls = [];
	state.environmentIds = ["env-1", "env-2"];
	state.tablesWithServices = new Set();
});

describe("deleteProject", () => {
	it("locks the project and its environments before checking for services, then deletes", async () => {
		await expect(deleteProject("p1")).resolves.toEqual({ projectId: "p1" });
		expect(state.calls).toEqual([
			"begin",
			"lock project update",
			"lock environments update",
			...Object.keys(serviceTables).map(() => "check services"),
			"delete project",
		]);
	});

	it("deletes a project with no environments without querying services", async () => {
		state.environmentIds = [];
		await expect(deleteProject("p1")).resolves.toEqual({ projectId: "p1" });
		expect(state.calls).not.toContain("check services");
		expect(state.calls).toContain("delete project");
	});

	for (const [name, table] of Object.entries(serviceTables)) {
		it(`refuses inside the transaction when an environment still has ${name}`, async () => {
			state.tablesWithServices.add(table);
			await expect(deleteProject("p1")).rejects.toMatchObject({
				code: "BAD_REQUEST",
			});
			expect(state.calls).not.toContain("delete project");
		});
	}
});
