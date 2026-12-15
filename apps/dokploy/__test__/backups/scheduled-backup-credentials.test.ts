import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	jobs: new Map<string, () => Promise<void>>(),
	cancel: vi.fn(),
	runMySqlBackup: vi.fn(),
	rootPassword: "",
}));

vi.mock("node-schedule", () => ({
	scheduledJobs: { "backup-1": { cancel: mocks.cancel } },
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

import { findBackupById } from "@dokploy/server/services/backup";
import { scheduleBackup } from "@dokploy/server/utils/backups/utils";
import { TRPCError } from "@trpc/server";

describe("scheduled backup", () => {
	beforeEach(() => {
		mocks.jobs.clear();
		mocks.runMySqlBackup.mockReset();
		mocks.cancel.mockReset();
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

	it("cancels its own job once the backup row was deleted", async () => {
		scheduleBackup(backupRow() as never);
		vi.mocked(findBackupById).mockRejectedValueOnce(
			new TRPCError({ code: "NOT_FOUND", message: "Backup not found" }),
		);

		await expect(mocks.jobs.get("backup-1")?.()).resolves.toBeUndefined();

		expect(mocks.cancel).toHaveBeenCalledOnce();
		expect(mocks.runMySqlBackup).not.toHaveBeenCalled();
	});
});
