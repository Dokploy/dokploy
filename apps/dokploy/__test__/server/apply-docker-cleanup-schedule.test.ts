import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	isCloud: false,
	findServerById: vi.fn(),
	scheduleDockerCleanupJob: vi.fn(),
	cancelDockerCleanupJob: vi.fn(),
	sendDockerCleanupNotifications: vi.fn(),
	updateJob: vi.fn(),
	removeJob: vi.fn(),
}));

vi.mock("@dokploy/server", () => ({
	get IS_CLOUD() {
		return mocks.isCloud;
	},
	findServerById: mocks.findServerById,
	scheduleDockerCleanupJob: mocks.scheduleDockerCleanupJob,
	cancelDockerCleanupJob: mocks.cancelDockerCleanupJob,
	sendDockerCleanupNotifications: mocks.sendDockerCleanupNotifications,
}));

vi.mock("@/server/utils/backup", () => ({
	updateJob: mocks.updateJob,
	removeJob: mocks.removeJob,
}));

import { applyDockerCleanupSchedule } from "@/server/utils/docker-cleanup";

const dockerCleanupConfig = {
	cron: "*/15 * * * *",
	scope: ["images"],
	diskThreshold: 85,
};

describe("applyDockerCleanupSchedule", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mocks.findServerById.mockResolvedValue({
			name: "worker",
			dockerCleanupConfig,
		});
	});

	describe("self-hosted", () => {
		beforeEach(() => {
			mocks.isCloud = false;
		});

		it("schedules the server's stored cron and scope", async () => {
			await applyDockerCleanupSchedule("srv-1", "org-1", true);

			expect(mocks.scheduleDockerCleanupJob).toHaveBeenCalledWith(
				expect.objectContaining({
					jobName: "srv-1",
					serverId: "srv-1",
					config: dockerCleanupConfig,
				}),
			);
			const { onCompleted } =
				mocks.scheduleDockerCleanupJob.mock.calls[0]?.[0] ?? {};
			await onCompleted();
			expect(mocks.sendDockerCleanupNotifications).toHaveBeenCalledWith(
				"org-1",
				"Docker cleanup for Server worker (srv-1)",
			);
		});

		it("cancels the job when cleanup is disabled", async () => {
			await applyDockerCleanupSchedule("srv-1", "org-1", false);

			expect(mocks.cancelDockerCleanupJob).toHaveBeenCalledWith("srv-1");
			expect(mocks.scheduleDockerCleanupJob).not.toHaveBeenCalled();
		});
	});

	describe("cloud", () => {
		beforeEach(() => {
			mocks.isCloud = true;
		});

		it("replaces the repeatable job with the stored cron", async () => {
			await applyDockerCleanupSchedule("srv-1", "org-1", true, {
				previousCron: "50 23 * * *",
			});

			expect(mocks.updateJob).toHaveBeenCalledWith({
				cronSchedule: "*/15 * * * *",
				serverId: "srv-1",
				type: "server",
			});
			expect(mocks.removeJob).not.toHaveBeenCalled();
		});

		it("removes the job registered under the previous cron", async () => {
			await applyDockerCleanupSchedule("srv-1", "org-1", false, {
				previousCron: "50 23 * * *",
			});

			expect(mocks.removeJob).toHaveBeenCalledWith({
				cronSchedule: "50 23 * * *",
				serverId: "srv-1",
				type: "server",
			});
		});
	});
});
