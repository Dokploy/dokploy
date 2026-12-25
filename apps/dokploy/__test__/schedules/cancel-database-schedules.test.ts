import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	isCloud: false,
	findMany: vi.fn(),
	postJob: vi.fn(),
	removeScheduleJob: vi.fn(),
}));

vi.mock("@dokploy/server/db", () => ({
	db: { query: { schedules: { findMany: mocks.findMany } } },
}));
vi.mock("@dokploy/server/index", () => ({
	get IS_CLOUD() {
		return mocks.isCloud;
	},
	removeScheduleBackup: vi.fn(),
	removeScheduleJob: mocks.removeScheduleJob,
}));
vi.mock("@dokploy/server/utils/backups/jobs-service", () => ({
	postJob: mocks.postJob,
}));

const { cancelDatabaseSchedules } = await import("@/server/utils/backup");

const job = (scheduleId: string) => ({
	scheduleId,
	cronExpression: "0 3 * * *",
	timezone: "Asia/Kolkata",
});

beforeEach(() => {
	vi.clearAllMocks();
	mocks.isCloud = false;
	mocks.findMany.mockResolvedValue([job("a"), job("b")]);
	mocks.postJob.mockResolvedValue({ result: true });
});

describe("cancelDatabaseSchedules", () => {
	it("does not query anything without databases", async () => {
		await cancelDatabaseSchedules([]);
		expect(mocks.findMany).not.toHaveBeenCalled();
	});

	it("stops the local jobs", async () => {
		await cancelDatabaseSchedules(["db"]);
		expect(mocks.removeScheduleJob.mock.calls).toEqual([["a"], ["b"]]);
		expect(mocks.postJob).not.toHaveBeenCalled();
	});

	it("keeps going when the cloud scheduler refuses one", async () => {
		mocks.isCloud = true;
		mocks.postJob.mockRejectedValueOnce(new Error("down"));
		vi.spyOn(console, "error").mockImplementation(() => {});
		await cancelDatabaseSchedules(["db"]);
		expect(mocks.postJob).toHaveBeenCalledTimes(2);
		expect(mocks.postJob).toHaveBeenLastCalledWith("/remove-job", {
			type: "schedule",
			scheduleId: "b",
			cronSchedule: "0 3 * * *",
			timezone: "Asia/Kolkata",
		});
	});
});
