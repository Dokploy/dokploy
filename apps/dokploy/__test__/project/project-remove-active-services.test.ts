import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	findFirst: vi.fn(),
	delete: vi.fn(),
}));

vi.mock("@dokploy/server/db", () => ({
	db: {
		query: { projects: { findFirst: mocks.findFirst } },
		delete: mocks.delete,
	},
}));

const { deleteProject } = await import("@dokploy/server/services/project");

beforeEach(() => {
	vi.clearAllMocks();
	mocks.delete.mockReturnValue({
		where: () => ({ returning: () => Promise.resolve([{ projectId: "p1" }]) }),
	});
});

describe("deleteProject", () => {
	it("refuses when any environment still has a service", async () => {
		mocks.findFirst.mockResolvedValue({
			projectId: "p1",
			environments: [
				{ applications: [], postgres: [] },
				{ applications: [], postgres: [{ postgresId: "pg1" }] },
			],
		});
		await expect(deleteProject("p1")).rejects.toMatchObject({
			code: "BAD_REQUEST",
		});
		expect(mocks.delete).not.toHaveBeenCalled();
	});

	it("deletes a project whose environments are empty", async () => {
		mocks.findFirst.mockResolvedValue({
			projectId: "p1",
			environments: [{ applications: [], postgres: [] }],
		});
		await expect(deleteProject("p1")).resolves.toEqual({ projectId: "p1" });
		expect(mocks.delete).toHaveBeenCalledOnce();
	});
});
