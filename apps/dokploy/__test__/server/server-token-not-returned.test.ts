import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ findFirst: vi.fn() }));

vi.mock("@dokploy/server/db", () => ({
	db: {
		query: new Proxy({}, { get: () => ({ findFirst: mocks.findFirst }) }),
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
});
