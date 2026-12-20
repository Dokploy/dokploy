import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const findMany = vi.hoisted(() => vi.fn());
const existing = vi.hoisted(() => [] as string[]);
const queried = vi.hoisted(() => [] as string[][]);

vi.mock("drizzle-orm", async (importOriginal) => ({
	...(await importOriginal<object>()),
	inArray: (_column: unknown, values: string[]) => values,
}));

vi.mock("@dokploy/server/db", () => ({
	db: {
		query: { backups: { findMany } },
		select: () => ({
			from: () => ({
				where: (names: string[]) => ({
					limit: async () => {
						queried.push(names);
						return names.some((name) => existing.includes(name))
							? [{ appName: "found" }]
							: [];
					},
				}),
			}),
		}),
	},
}));

const { getBackupFolderSiblings, getDatabaseBackupPath, isOtherServiceFolder } =
	await import("@dokploy/server/utils/backups/utils");

const backup = {
	backupId: "b-1",
	appName: "backup-a-aaaaaa",
	postgresId: "pg-1",
	postgres: { appName: "app" },
	destination: { bucket: "bucket" },
	prefix: "/",
	customName: null,
	serviceName: null,
};

const other = (overrides: object = {}) => ({
	prefix: "",
	customName: "",
	serviceName: null,
	destination: { bucket: "bucket" },
	...overrides,
});

const siblings = (value: object) => getBackupFolderSiblings(value as never);

beforeEach(() => {
	findMany.mockReset();
	existing.length = 0;
	queried.length = 0;
});

describe("getBackupFolderSiblings", () => {
	it("is empty when no other backup of the service writes there", async () => {
		findMany.mockResolvedValue([]);
		expect(await siblings(backup)).toEqual([]);
	});

	it("keeps backups in the same bucket and prefix, whatever their custom name", async () => {
		findMany.mockResolvedValue([other(), other({ customName: "analytics" })]);
		expect(await siblings(backup)).toHaveLength(2);
	});

	it.each([
		["prefix", { prefix: "weekly" }],
		["bucket", { destination: { bucket: "other" } }],
		["compose service", { serviceName: "db" }],
	])("leaves out a backup with a different %s", async (_, overrides) => {
		findMany.mockResolvedValue([other(overrides)]);
		expect(await siblings(backup)).toEqual([]);
	});

	it("doesn't query for a backup without a service", async () => {
		expect(await siblings({ ...backup, postgresId: null })).toEqual([]);
		expect(findMany).not.toHaveBeenCalled();
	});
});

describe("getDatabaseBackupPath", () => {
	beforeEach(() => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date(Date.UTC(2026, 7, 4, 3, 27, 47, 369)));
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	it("uses a plain name when the folder is the backup's own", async () => {
		findMany.mockResolvedValue([]);
		expect(await getDatabaseBackupPath(backup as never, "sql.gz")).toBe(
			"app/2026-08-04T03-27-47-369Z.sql.gz",
		);
	});

	it("keeps a plain name next to a backup with another custom name", async () => {
		findMany.mockResolvedValue([other({ customName: "weekly" })]);
		expect(
			await getDatabaseBackupPath(
				{ ...backup, customName: "daily" } as never,
				"sql.gz",
			),
		).toBe("app/daily-2026-08-04T03-27-47-369Z.sql.gz");
	});

	it("adds the short id after the timestamp when the folder is shared", async () => {
		findMany.mockResolvedValue([other({ customName: "daily" })]);
		expect(
			await getDatabaseBackupPath(
				{ ...backup, customName: "daily" } as never,
				"sql.gz",
			),
		).toBe("app/daily-2026-08-04T03-27-47-369Z-aaaaaa.sql.gz");
	});
});

describe("isOtherServiceFolder", () => {
	it("finds another service's folder inside a prefix", async () => {
		existing.push("other-app");
		expect(await isOtherServiceFolder("app/other-app/", ["app"])).toBe(true);
	});

	it("finds another service's older <service>/<prefix>/ folder", async () => {
		existing.push("other-app");
		expect(await isOtherServiceFolder("other-app/app/", ["app"])).toBe(true);
	});

	it("finds another compose's service folder", async () => {
		existing.push("shop");
		expect(await isOtherServiceFolder("app/shop_web/", ["app"])).toBe(true);
		expect(queried[0]).toEqual(["shop_web", "shop"]);
	});

	it("is false when no other service is in the path", async () => {
		existing.push("other-app");
		expect(await isOtherServiceFolder("daily/app/", ["app"])).toBe(false);
		expect(queried[0]).toEqual(["daily"]);
	});

	it("doesn't count another service folder of the same compose", async () => {
		existing.push("shop");
		expect(
			await isOtherServiceFolder("shop/shop_db/", ["shop", "shop_web"]),
		).toBe(false);
		expect(queried[0]).toEqual(["shop_db"]);
	});

	it("doesn't query when the path only has the service's own folders", async () => {
		expect(await isOtherServiceFolder("app/", ["app"])).toBe(false);
		expect(queried).toEqual([]);
	});
});
