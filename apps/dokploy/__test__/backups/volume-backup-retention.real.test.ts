import { execFileSync } from "node:child_process";
import {
	mkdirSync,
	mkdtempSync,
	readdirSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const RCLONE_BIN = process.env.RCLONE_BIN || "rclone";

const rcloneAvailable = (() => {
	try {
		execFileSync(RCLONE_BIN, ["version"], { stdio: "ignore", timeout: 10_000 });
		return true;
	} catch {
		return false;
	}
})();

const state = vi.hoisted(() => ({ dir: "" }));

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
	findVolumeBackupById: async () => ({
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
	}),
}));

vi.mock("@dokploy/server/utils/notifications/volume-backup", () => ({
	sendVolumeBackupNotifications: async () => undefined,
}));

vi.mock("@dokploy/server/utils/volume-backups/backup", () => ({
	backupVolume: async () => "true",
	getVolumeServiceAppName: () => "my-app",
}));

vi.mock("@dokploy/server/utils/process/execAsync", () => ({
	execAsyncRemote: vi.fn(),
	execAsync: async (command: string) => {
		if (command.includes("rclone ")) {
			execFileSync("sh", [
				"-c",
				command
					.replace(/\\?:s3\\?:bucket/g, state.dir)
					.replace(/\brclone /g, `${RCLONE_BIN} `),
			]);
		}
		return { stdout: "", stderr: "" };
	},
}));

import { runVolumeBackup } from "@dokploy/server/utils/volume-backups/utils";

describe.skipIf(!rcloneAvailable)(
	"volume backup retention with real rclone",
	() => {
		beforeAll(() => {
			state.dir = mkdtempSync(path.join(os.tmpdir(), "volume-retention-"));
		});
		afterAll(() => rmSync(state.dir, { recursive: true, force: true }));

		it("keeps the newest backups of its volume and leaves sibling volumes alone", async () => {
			const folder = path.join(state.dir, "my-app");
			rmSync(folder, { recursive: true, force: true });
			mkdirSync(folder, { recursive: true });
			for (const day of ["01", "02", "03"]) {
				const stamp = `2026-12-${day}T00-00-00-000Z`;
				writeFileSync(path.join(folder, `data-${stamp}.tar`), "x");
				writeFileSync(path.join(folder, `data-cache-${stamp}.tar`), "x");
				writeFileSync(path.join(folder, `data-2026-${stamp}.tar`), "x");
			}

			await runVolumeBackup("vb-data");

			expect(readdirSync(folder).sort()).toEqual([
				"data-2026-12-02T00-00-00-000Z.tar",
				"data-2026-12-03T00-00-00-000Z.tar",
				"data-2026-2026-12-01T00-00-00-000Z.tar",
				"data-2026-2026-12-02T00-00-00-000Z.tar",
				"data-2026-2026-12-03T00-00-00-000Z.tar",
				"data-cache-2026-12-01T00-00-00-000Z.tar",
				"data-cache-2026-12-02T00-00-00-000Z.tar",
				"data-cache-2026-12-03T00-00-00-000Z.tar",
			]);
		}, 120_000);

		it("rotates plain, encrypted, and legacy timestamp backups while ignoring directories and unrelated files", async () => {
			const folder = path.join(state.dir, "my-app");
			rmSync(folder, { recursive: true, force: true });
			mkdirSync(path.join(folder, "data-2026-12-04T00-00-00-000Z.tar"), {
				recursive: true,
			});
			writeFileSync(
				path.join(folder, "data-2025-07-02T00:23:27.123Z.tar"),
				"x",
			);
			writeFileSync(
				path.join(folder, "data-2025-11-04_10-38-15_123Z.tar"),
				"x",
			);
			writeFileSync(
				path.join(folder, "data-2026-12-02T00-00-00-000Z.tar.bin"),
				"x",
			);
			writeFileSync(
				path.join(folder, "data-2026-12-03T00-00-00-000Z.tar"),
				"x",
			);
			writeFileSync(
				path.join(folder, "data-2026-12-01T00-00-00-000Z-extra.tar"),
				"x",
			);
			writeFileSync(path.join(folder, "notes.txt"), "x");

			await runVolumeBackup("vb-data");

			expect(readdirSync(folder).sort()).toEqual([
				"data-2026-12-01T00-00-00-000Z-extra.tar",
				"data-2026-12-02T00-00-00-000Z.tar.bin",
				"data-2026-12-03T00-00-00-000Z.tar",
				"data-2026-12-04T00-00-00-000Z.tar",
				"notes.txt",
			]);
		}, 120_000);
	},
);
