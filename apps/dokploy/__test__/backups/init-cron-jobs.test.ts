import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	findOwner: vi.fn(),
	getAllServers: vi.fn(),
	scheduleJob: vi.fn(),
	scheduledJobs: {} as Record<string, { cancel: () => void }>,
	startLogCleanup: vi.fn(),
	runDockerCleanup: vi.fn(),
	sendDockerCleanupNotifications: vi.fn(),
}));

vi.mock("node-schedule", () => ({
	scheduleJob: mocks.scheduleJob,
	scheduledJobs: mocks.scheduledJobs,
}));

vi.mock("@dokploy/server/db", () => ({
	db: {
		query: {
			member: { findFirst: mocks.findOwner },
			backups: { findMany: vi.fn(async () => []) },
		},
	},
}));

const webServerCleanupConfig = {
	cron: "*/15 * * * *",
	scope: ["images"],
	diskThreshold: 85,
};

vi.mock("@dokploy/server/services/web-server-settings", () => ({
	getWebServerSettings: vi.fn(async () => ({
		enableDockerCleanup: true,
		dockerCleanupConfig: webServerCleanupConfig,
		logCleanupCron: "0 0 * * *",
	})),
}));

vi.mock("@dokploy/server/services/server", () => ({
	getAllServers: mocks.getAllServers,
}));

vi.mock("@dokploy/server/utils/access-log/handler", () => ({
	startLogCleanup: mocks.startLogCleanup,
}));

vi.mock("@dokploy/server/utils/docker/utils", () => ({
	runDockerCleanup: mocks.runDockerCleanup,
}));

vi.mock("@dokploy/server/utils/notifications/docker-cleanup", () => ({
	sendDockerCleanupNotifications: mocks.sendDockerCleanupNotifications,
}));

import { initCronJobs } from "@dokploy/server/utils/backups";

const jobFor = (name: string) =>
	mocks.scheduleJob.mock.calls.find(([jobName]) => jobName === name)?.[2] as
		| (() => Promise<void>)
		| undefined;

describe("initCronJobs (#5403)", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mocks.getAllServers.mockResolvedValue([]);
		mocks.runDockerCleanup.mockResolvedValue({
			status: "completed",
			diskUsage: 90,
			failed: [],
		});
	});

	it("registers docker and log cleanup before the owner exists", async () => {
		mocks.findOwner.mockResolvedValue(undefined);

		await initCronJobs();

		expect(mocks.scheduleJob).toHaveBeenCalledWith(
			"docker-cleanup",
			"*/15 * * * *",
			expect.any(Function),
		);
		expect(mocks.startLogCleanup).toHaveBeenCalledWith("0 0 * * *");
	});

	it("notifies the owner's organization when the cleanup runs", async () => {
		mocks.findOwner.mockResolvedValue(undefined);
		await initCronJobs();

		mocks.findOwner.mockResolvedValue({ organizationId: "org-1" });
		await jobFor("docker-cleanup")?.();

		expect(mocks.runDockerCleanup).toHaveBeenCalledWith(
			webServerCleanupConfig,
			undefined,
		);
		expect(mocks.sendDockerCleanupNotifications).toHaveBeenCalledWith("org-1");
	});

	it("does not notify when the disk threshold skipped the run", async () => {
		mocks.findOwner.mockResolvedValue({ organizationId: "org-1" });
		mocks.runDockerCleanup.mockResolvedValue({
			status: "skipped",
			diskUsage: 40,
		});
		const consoleLog = vi
			.spyOn(console, "log")
			.mockImplementation(() => undefined);
		await initCronJobs();

		await jobFor("docker-cleanup")?.();

		expect(mocks.sendDockerCleanupNotifications).not.toHaveBeenCalled();
		consoleLog.mockRestore();
	});

	it("schedules each remote server with its own cleanup settings", async () => {
		const serverConfig = {
			cron: "0 */6 * * *",
			scope: ["containers", "buildCache"],
			diskThreshold: null,
		};
		mocks.getAllServers.mockResolvedValue([
			{
				serverId: "srv-1",
				name: "worker",
				organizationId: "org-2",
				enableDockerCleanup: true,
				dockerCleanupConfig: serverConfig,
			},
			{
				serverId: "srv-2",
				name: "disabled",
				organizationId: "org-2",
				enableDockerCleanup: false,
				dockerCleanupConfig: serverConfig,
			},
		]);

		await initCronJobs();

		expect(mocks.scheduleJob).toHaveBeenCalledWith(
			"srv-1",
			"0 */6 * * *",
			expect.any(Function),
		);
		expect(jobFor("srv-2")).toBeUndefined();

		await jobFor("srv-1")?.();
		expect(mocks.runDockerCleanup).toHaveBeenCalledWith(serverConfig, "srv-1");
		expect(mocks.sendDockerCleanupNotifications).toHaveBeenCalledWith(
			"org-2",
			"Docker cleanup for Server worker (srv-1)",
		);
	});

	it("cancels a previously registered job before scheduling it again", async () => {
		const cancel = vi.fn();
		mocks.scheduledJobs["docker-cleanup"] = { cancel };
		mocks.findOwner.mockResolvedValue(undefined);

		await initCronJobs();

		expect(cancel).toHaveBeenCalled();
		delete mocks.scheduledJobs["docker-cleanup"];
	});
});
