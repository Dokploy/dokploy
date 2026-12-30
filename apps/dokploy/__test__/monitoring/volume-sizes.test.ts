import { expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ findFirst: vi.fn() }));

vi.mock("@dokploy/server/db", () => ({
	db: { query: { environments: { findFirst: mocks.findFirst } } },
}));
vi.mock("@dokploy/server/services/docker-volume", () => ({
	getVolumesSize: async () => [
		{ name: "uploads", size: "100MB" },
		{ name: "cache", size: "20MB" },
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
		{ id: "app-1", size: 120_000_000 },
	]);
});
