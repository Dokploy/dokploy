import { expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ findFirst: vi.fn() }));

vi.mock("@dokploy/server/db", () => ({
	db: { query: { environments: { findFirst: mocks.findFirst } } },
}));
vi.mock("@dokploy/server/services/docker-volume", () => ({
	getVolumesSize: async () => [
		{ name: "uploads", size: "100MB", project: null },
		{ name: "cache", size: "20MB", project: null },
		{ name: "shop_data", size: "30MB", project: "shop" },
		{ name: "shop_logs", size: "5MB", project: "shop" },
		{ name: "blog_data", size: "70MB", project: "blog" },
	],
}));

const { findEnvironmentVolumeSizes } = await import(
	"@dokploy/server/services/service-usage"
);

const volume = (volumeName: string) => ({ type: "volume", volumeName });

it("counts a volume mounted at two paths once", async () => {
	mocks.findFirst.mockResolvedValue({
		applications: [
			{
				applicationId: "app-1",
				appName: "app-1",
				serverId: null,
				mounts: [volume("uploads"), volume("uploads"), volume("cache")],
			},
		],
		compose: [],
		postgres: [],
		mysql: [],
		mariadb: [],
		mongo: [],
		redis: [],
		libsql: [],
	});

	expect(await findEnvironmentVolumeSizes("env-1")).toEqual([
		{ id: "app-1", size: 120_000_000, count: 2 },
	]);
});

it("finds the volumes a compose file declares by their project", async () => {
	mocks.findFirst.mockResolvedValue({
		applications: [
			{ applicationId: "app-2", appName: "blog", serverId: null, mounts: [] },
		],
		compose: [
			{
				composeId: "stack-1",
				appName: "shop",
				serverId: null,
				mounts: [volume("shop_data"), volume("uploads")],
			},
			{ composeId: "stack-2", appName: "empty", serverId: null, mounts: [] },
		],
		postgres: [],
		mysql: [],
		mariadb: [],
		mongo: [],
		redis: [],
		libsql: [],
	});

	expect(await findEnvironmentVolumeSizes("env-1")).toEqual([
		{ id: "stack-1", size: 135_000_000, count: 3 },
	]);
});
