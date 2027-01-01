import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	findFirst: vi.fn(),
	findMany: vi.fn(),
	returning: vi.fn(),
}));

vi.mock("@dokploy/server/db", () => ({
	db: {
		query: new Proxy(
			{},
			{ get: () => ({ findFirst: mocks.findFirst, findMany: mocks.findMany }) },
		),
		update: () => ({
			set: () => ({ where: () => ({ returning: mocks.returning }) }),
		}),
	},
}));

const services = {
	application: async () =>
		(await import("@dokploy/server/services/application")).findApplicationById,
	compose: async () =>
		(await import("@dokploy/server/services/compose")).findComposeById,
	postgres: async () =>
		(await import("@dokploy/server/services/postgres")).findPostgresById,
	mysql: async () =>
		(await import("@dokploy/server/services/mysql")).findMySqlById,
	mariadb: async () =>
		(await import("@dokploy/server/services/mariadb")).findMariadbById,
	mongo: async () =>
		(await import("@dokploy/server/services/mongo")).findMongoById,
	redis: async () =>
		(await import("@dokploy/server/services/redis")).findRedisById,
	libsql: async () =>
		(await import("@dokploy/server/services/libsql")).findLibsqlById,
	"cloud server": async () =>
		(await import("@dokploy/server/services/cloud-server")).findCloudServerById,
};

describe("monitoring token of a server", () => {
	beforeEach(() => mocks.findFirst.mockReset().mockResolvedValue({}));

	it.each(Object.entries(services))(
		"is not loaded with a %s",
		async (_, load) => {
			const find = await load();
			await find("id").catch(() => {});

			const [query] = mocks.findFirst.mock.calls[0] ?? [];
			expect(query?.with.server).toEqual({ columns: { agentConfig: false } });
		},
	);

	it("is not loaded with the cloud servers of an organization", async () => {
		mocks.findMany.mockResolvedValue([]);
		const { findCloudServersByOrg } = await import(
			"@dokploy/server/services/cloud-server"
		);
		await findCloudServersByOrg("org");

		expect(mocks.findMany.mock.calls[0]?.[0].with.server).toEqual({
			columns: { agentConfig: false },
		});
	});

	it("is not returned after updating a server", async () => {
		mocks.returning.mockResolvedValue([{}]);
		const { updateServerById } = await import(
			"@dokploy/server/services/server"
		);
		await updateServerById("id", { name: "new" });

		const [columns] = mocks.returning.mock.calls[0] ?? [];
		expect(columns).toHaveProperty("serverId");
		expect(columns).not.toHaveProperty("agentConfig");
	});
});
