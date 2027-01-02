import { expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	execAsync: vi.fn(),
	execAsyncRemote: vi.fn(),
	updateDeploymentStatus: vi.fn(),
}));

vi.mock("@dokploy/server/services/deployment", () => ({
	createDeploymentVolumeBackup: vi.fn(async () => ({
		deploymentId: "dep-1",
		logPath: "/tmp/dep-1.log",
	})),
	updateDeploymentStatus: mocks.updateDeploymentStatus,
}));

vi.mock("@dokploy/server/services/destination", () => {
	const destination = {
		destinationId: "dest-a",
		organizationId: "org-a",
		bucket: "bucket",
	};
	return {
		findDestinationById: vi.fn(async () => destination),
		findDestinationByIdForOrganization: vi.fn(async () => destination),
	};
});

vi.mock("@dokploy/server/services/volume-backups", () => ({
	findVolumeBackupById: vi.fn(async () => ({
		volumeBackupId: "vb-1",
		name: "data",
		appName: "vb-app",
		volumeName: "pg_data",
		serviceType: "postgres",
		destinationId: "dest-a",
		prefix: "",
		keepLatestCount: 0,
		application: null,
		compose: null,
		postgres: {
			appName: "pg",
			serverId: "server-1",
			environment: { project: { name: "project", organizationId: "org-a" } },
		},
	})),
}));

vi.mock("@dokploy/server/utils/volume-backups/backup", () => ({
	backupVolume: vi.fn(async () => "echo backup"),
	getVolumeServiceAppName: vi.fn(() => "pg"),
}));

vi.mock("@dokploy/server/utils/notifications/volume-backup", () => ({
	sendVolumeBackupNotifications: vi.fn(),
}));

vi.mock("@dokploy/server/utils/process/execAsync", () => ({
	execAsync: mocks.execAsync,
	execAsyncRemote: mocks.execAsyncRemote,
}));

const { runVolumeBackup } = await import(
	"@dokploy/server/utils/volume-backups/utils"
);

it("runs a database volume backup on the database's remote server", async () => {
	mocks.execAsyncRemote.mockResolvedValue({ stdout: "", stderr: "" });

	await runVolumeBackup("vb-1");

	expect(mocks.execAsync).not.toHaveBeenCalled();
	expect(mocks.execAsyncRemote).toHaveBeenCalledWith(
		"server-1",
		expect.stringContaining("echo backup"),
	);
	expect(mocks.updateDeploymentStatus).toHaveBeenCalledWith("dep-1", "done");
});
