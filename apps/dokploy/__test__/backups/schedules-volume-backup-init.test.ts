import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	scheduleJob: vi.fn(),
	findVolumeBackups: vi.fn(),
}));

vi.mock("@dokploy/server", () => ({}));

vi.mock("@dokploy/server/db", () => ({
	and: vi.fn(),
	eq: vi.fn(),
	backups: {},
	schedules: {},
	server: {},
	volumeBackups: {},
	db: {
		query: {
			server: { findMany: vi.fn(async () => []) },
			backups: { findMany: vi.fn(async () => []) },
			schedules: { findMany: vi.fn(async () => []) },
			volumeBackups: { findMany: mocks.findVolumeBackups },
		},
	},
}));

vi.mock("../../../schedules/src/queue", () => ({
	scheduleJob: mocks.scheduleJob,
}));

vi.mock("../../../schedules/src/logger", () => ({
	logger: { info: vi.fn(), error: vi.fn() },
}));

import { initializeJobs } from "../../../schedules/src/utils";

describe("initializeJobs volume backups", () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it("re-schedules volume backups of database services", async () => {
		mocks.findVolumeBackups.mockResolvedValue([
			{
				volumeBackupId: "vb-postgres",
				cronExpression: "0 * * * *",
				application: null,
				compose: null,
				postgres: { server: { serverStatus: "active" } },
			},
			{
				volumeBackupId: "vb-inactive",
				cronExpression: "0 * * * *",
				application: null,
				compose: null,
				redis: { server: { serverStatus: "inactive" } },
			},
		]);

		await initializeJobs();

		expect(mocks.scheduleJob).toHaveBeenCalledTimes(1);
		expect(mocks.scheduleJob).toHaveBeenCalledWith({
			volumeBackupId: "vb-postgres",
			type: "volume-backup",
			cronSchedule: "0 * * * *",
		});
	});
});
