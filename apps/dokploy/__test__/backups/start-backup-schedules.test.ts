import { scheduledJobs } from "node-schedule";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	cloud: false,
	backups: vi.fn(),
	postJob: vi.fn(),
}));

vi.mock("@dokploy/server/constants", async (importOriginal) => ({
	...(await importOriginal<typeof import("@dokploy/server/constants")>()),
	get IS_CLOUD() {
		return mocks.cloud;
	},
}));
vi.mock("@dokploy/server/services/backup", async (importOriginal) => ({
	...(await importOriginal<typeof import("@dokploy/server/services/backup")>()),
	findBackupsByDbId: mocks.backups,
}));
vi.mock("@dokploy/server/utils/backups/jobs-service", () => ({
	postJob: mocks.postJob,
}));

const { startBackupSchedules } = await import(
	"@dokploy/server/utils/backups/utils"
);

const enabled = { backupId: "on", schedule: "0 3 * * *", enabled: true };
const disabled = { backupId: "off", schedule: "0 4 * * *", enabled: false };

const cancelJobs = () => {
	for (const job of Object.values(scheduledJobs)) job.cancel();
};

describe("startBackupSchedules", () => {
	// Test files share one process, so jobs from another file can still be scheduled.
	beforeEach(cancelJobs);

	afterEach(() => {
		cancelJobs();
		mocks.cloud = false;
		vi.clearAllMocks();
	});

	it("starts only the enabled backups", async () => {
		mocks.backups.mockResolvedValue([enabled, disabled]);

		await startBackupSchedules("db", "postgres");

		expect(mocks.backups).toHaveBeenCalledWith("db", "postgres");
		expect(Object.keys(scheduledJobs)).toEqual(["on"]);
	});

	it("keeps a backup that is already scheduled", async () => {
		mocks.backups.mockResolvedValue([enabled]);
		await startBackupSchedules("db", "postgres");
		const job = scheduledJobs.on;

		await startBackupSchedules("db", "postgres");

		expect(scheduledJobs.on).toBe(job);
	});

	it("uses the jobs service on Cloud", async () => {
		mocks.cloud = true;
		mocks.backups.mockResolvedValue([enabled, disabled]);

		await startBackupSchedules("db", "mysql");

		expect(mocks.postJob).toHaveBeenCalledExactlyOnceWith("/create-backup", {
			type: "backup",
			cronSchedule: "0 3 * * *",
			backupId: "on",
		});
		expect(Object.keys(scheduledJobs)).toEqual([]);
	});

	it("still starts the other backups when one fails", async () => {
		vi.spyOn(console, "error").mockImplementation(() => {});
		mocks.cloud = true;
		mocks.backups.mockResolvedValue([
			{ ...enabled, backupId: "first" },
			{ ...enabled, backupId: "second" },
		]);
		mocks.postJob.mockRejectedValueOnce(new Error("boom"));
		const onData = vi.fn();

		await startBackupSchedules("db", "postgres", onData);

		expect(mocks.postJob.mock.calls.map(([, job]) => job.backupId)).toEqual([
			"first",
			"second",
		]);
		expect(onData).toHaveBeenCalledExactlyOnceWith(
			"Could not start the backup schedules",
		);
	});

	it("does not fail the deploy when scheduling fails", async () => {
		vi.spyOn(console, "error").mockImplementation(() => {});
		mocks.backups.mockRejectedValue(new Error("boom"));
		const onData = vi.fn();

		await expect(
			startBackupSchedules("db", "mongo", onData),
		).resolves.toBeUndefined();
		expect(onData).toHaveBeenCalledWith("Could not start the backup schedules");
	});
});
