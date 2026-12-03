import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	execAsync: vi.fn(),
	execAsyncRemote: vi.fn(),
	updateDeploymentStatus: vi.fn(),
	sendVolumeBackupNotifications: vi.fn(),
	backupVolume: vi.fn(),
}));

vi.mock("@dokploy/server/services/destination", () => ({
	findDestinationById: vi.fn(async () => ({
		bucket: "bucket",
		accessKey: "key",
		secretAccessKey: "secret",
		region: "us-east-1",
		endpoint: "https://s3.example.com",
		provider: "AWS",
		additionalFlags: [],
	})),
	findDestinationByIdForOrganization: vi.fn(),
}));

vi.mock("@dokploy/server/services/volume-backups", () => ({
	findVolumeBackupById: vi.fn(async () => ({
		volumeBackupId: "volume-backup-1",
		appName: "volume-backup",
		name: "Postgres data",
		volumeName: "pgdata",
		prefix: "",
		serviceType: "application",
		turnOff: false,
		destinationId: "dest-1",
		application: { appName: "app", serverId: "server-1" },
	})),
}));

vi.mock("@dokploy/server/services/deployment", () => ({
	createDeploymentVolumeBackup: vi.fn(async () => ({
		deploymentId: "deployment-1",
		logPath: "/tmp/deployment-1.log",
	})),
	updateDeploymentStatus: mocks.updateDeploymentStatus,
}));

vi.mock("@dokploy/server/utils/notifications/volume-backup", () => ({
	sendVolumeBackupNotifications: mocks.sendVolumeBackupNotifications,
}));

vi.mock("@dokploy/server/utils/volume-backups/backup", () => ({
	backupVolume: mocks.backupVolume,
	getVolumeServiceAppName: () => "app",
}));

vi.mock("@dokploy/server/utils/process/execAsync", async (importOriginal) => ({
	...(await importOriginal<object>()),
	execAsync: mocks.execAsync,
	execAsyncRemote: mocks.execAsyncRemote,
}));

const { runVolumeBackup } = await import(
	"@dokploy/server/utils/volume-backups/utils"
);

describe("runVolumeBackup when the backup fails", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mocks.backupVolume.mockResolvedValue("echo backup");
		mocks.sendVolumeBackupNotifications.mockResolvedValue(undefined);
	});

	it("marks the deployment failed when the remote cleanup also fails", async () => {
		mocks.execAsyncRemote.mockRejectedValue(
			new Error("ssh: connect to host server-1 port 22: No route to host"),
		);

		await expect(runVolumeBackup("volume-backup-1")).resolves.toBeUndefined();

		expect(mocks.updateDeploymentStatus).toHaveBeenCalledWith(
			"deployment-1",
			"error",
		);
		expect(mocks.sendVolumeBackupNotifications).toHaveBeenCalledWith(
			expect.objectContaining({ type: "error" }),
		);
	});

	it("marks the deployment failed when the local cleanup also fails", async () => {
		const backup = await import("@dokploy/server/services/volume-backups");
		vi.mocked(backup.findVolumeBackupById).mockResolvedValueOnce({
			volumeBackupId: "volume-backup-1",
			appName: "volume-backup",
			name: "Postgres data",
			volumeName: "pgdata",
			prefix: "",
			serviceType: "application",
			turnOff: false,
			destinationId: "dest-1",
			application: { appName: "app", serverId: null },
		} as never);
		mocks.execAsync.mockRejectedValue(
			new Error("rm: cannot remove '/etc/dokploy/volume-backups': Read-only file system"),
		);

		await expect(runVolumeBackup("volume-backup-1")).resolves.toBeUndefined();

		expect(mocks.updateDeploymentStatus).toHaveBeenCalledWith(
			"deployment-1",
			"error",
		);
	});
});
