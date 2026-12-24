import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	execAsync: vi.fn(async (_command: string) => ({ stdout: "", stderr: "" })),
	execAsyncRemote: vi.fn(async () => ({ stdout: "", stderr: "" })),
	findVolumeBackupById: vi.fn(),
}));

vi.mock("@dokploy/server/services/destination", () => {
	const destination = {
		bucket: "bucket",
		accessKey: "ak",
		secretAccessKey: "sk",
		region: "us-east-1",
		endpoint: "http://s3.local",
		organizationId: "org-1",
	};
	return {
		findDestinationById: async () => destination,
		findDestinationByIdForOrganization: async () => destination,
	};
});

vi.mock("@dokploy/server/services/deployment", () => ({
	createDeploymentVolumeBackup: async () => ({
		deploymentId: "deployment-1",
		logPath: "/dev/null",
	}),
	updateDeploymentStatus: async () => undefined,
}));

vi.mock("@dokploy/server/services/volume-backups", () => ({
	findVolumeBackupById: mocks.findVolumeBackupById,
}));

vi.mock("@dokploy/server/utils/notifications/volume-backup", () => ({
	sendVolumeBackupNotifications: async () => undefined,
}));

vi.mock("@dokploy/server/utils/volume-backups/backup", () => ({
	backupVolume: async () => "true",
	getVolumeServiceAppName: () => "my-app",
}));

vi.mock("@dokploy/server/utils/process/execAsync", () => ({
	execAsync: mocks.execAsync,
	execAsyncRemote: mocks.execAsyncRemote,
}));

import {
	getVolumeBackupFilesInclude,
	runVolumeBackup,
} from "@dokploy/server/utils/volume-backups/utils";

describe("volume backup retention include pattern", () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it("anchors the volume name to an exact timestamp pattern", () => {
		expect(getVolumeBackupFilesInclude("data")).toBe(
			"/data-[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9][T_][0-9][0-9][-:][0-9][0-9][-:][0-9][0-9][-._][0-9][0-9][0-9]Z.{tar,tar.bin}",
		);
	});

	it("escapes rclone glob metacharacters in the volume name", () => {
		expect(getVolumeBackupFilesInclude("app[1]*?{a}")).toBe(
			"/app\\[1\\]\\*\\?\\{a\\}-[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9][T_][0-9][0-9][-:][0-9][0-9][-:][0-9][0-9][-._][0-9][0-9][0-9]Z.{tar,tar.bin}",
		);
	});

	it("runs rclone lsf with --files-only and the quoted timestamp include pattern", async () => {
		mocks.findVolumeBackupById.mockResolvedValue({
			volumeBackupId: "vb-data",
			name: "data volume",
			appName: "volume-backup-data",
			volumeName: "data",
			prefix: "",
			keepLatestCount: 2,
			destinationId: "dest-1",
			serviceType: "application",
			application: {
				appName: "my-app",
				serverId: null,
				environment: { project: { name: "project", organizationId: "org-1" } },
			},
		});

		await runVolumeBackup("vb-data");

		const retentionCall = mocks.execAsync.mock.calls
			.map((args) => args[0])
			.find((cmd) => cmd.includes("rclone lsf"));

		expect(retentionCall).toBeDefined();
		expect(retentionCall).toContain("--files-only --include ");
		expect(retentionCall).not.toContain('--include "data-*.{tar,tar.bin}"');
	});
});
