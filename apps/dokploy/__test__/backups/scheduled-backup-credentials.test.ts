import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	jobs: new Map<string, () => Promise<void>>(),
	runMySqlBackup: vi.fn(),
	rootPassword: "",
}));

vi.mock("node-schedule", () => ({
	scheduledJobs: {},
	scheduleJob: (name: string, _rule: string, job: () => Promise<void>) => {
		mocks.jobs.set(name, job);
	},
}));

vi.mock("@dokploy/server/utils/backups/mysql", () => ({
	runMySqlBackup: mocks.runMySqlBackup,
}));

const backupRow = () => ({
	backupId: "backup-1",
	schedule: "0 3 * * *",
	enabled: true,
	backupType: "database",
	databaseType: "mysql",
	database: "app",
	keepLatestCount: null,
	mysqlId: "mysql-1",
	mysql: {
		mysqlId: "mysql-1",
		appName: "mysql-app",
		serverId: null,
		databaseRootPassword: mocks.rootPassword,
	},
});

vi.mock("@dokploy/server/services/backup", () => ({
	findBackupById: vi.fn(async () => backupRow()),
}));

import { scheduleBackup } from "@dokploy/server/utils/backups/utils";

describe("scheduled backup", () => {
	beforeEach(() => {
		mocks.jobs.clear();
		mocks.runMySqlBackup.mockReset();
	});

	it("uses the database password stored when the job runs", async () => {
		mocks.rootPassword = "old-password";
		scheduleBackup(backupRow() as never);

		mocks.rootPassword = "new-password";
		await mocks.jobs.get("backup-1")?.();

		expect(mocks.runMySqlBackup).toHaveBeenCalledTimes(1);
		expect(mocks.runMySqlBackup.mock.calls[0]?.[0]).toMatchObject({
			databaseRootPassword: "new-password",
		});
	});
});
