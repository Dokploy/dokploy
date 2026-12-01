import { execFileSync } from "node:child_process";
import {
	mkdirSync,
	mkdtempSync,
	readdirSync,
	rmSync,
	utimesSync,
	writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { keepLatestNBackups } from "@dokploy/server/utils/backups";
import { afterAll, describe, expect, it, vi } from "vitest";

const dockerAvailable = (() => {
	try {
		execFileSync("docker", ["info"], { stdio: "ignore", timeout: 10_000 });
		return true;
	} catch {
		return false;
	}
})();

const RCLONE_IMAGE = "rclone/rclone:1.68.2";
const state = vi.hoisted(() => ({ dir: "" }));

vi.mock("@dokploy/server/services/destination", () => ({
	findDestinationById: async () => ({
		bucket: "bucket",
		accessKey: "ak",
		secretAccessKey: "sk",
		region: "us-east-1",
		endpoint: "http://s3.local",
	}),
}));

// run the real retention command with real rclone, on a local folder instead of S3
vi.mock("@dokploy/server/utils/process/execAsync", () => ({
	execAsyncRemote: vi.fn(),
	execAsync: async (command: string) => {
		const local = command.replace(/\\?:s3\\?:bucket\//g, "/data/");
		execFileSync("docker", [
			"run",
			"--rm",
			"-v",
			`${state.dir}:/data`,
			"--entrypoint",
			"sh",
			RCLONE_IMAGE,
			"-c",
			local,
		]);
		return { stdout: "", stderr: "" };
	},
}));

const backup = (appName: string, customName: string | null, keep: number) =>
	({
		appName,
		customName,
		keepLatestCount: keep,
		prefix: "/",
		destinationId: "dest",
		databaseType: "postgres",
		backupType: "database",
		postgres: { appName: "pg-app" },
	}) as never;

describe.skipIf(!dockerAvailable)("keepLatestNBackups with real rclone", () => {
	afterAll(() => rmSync(state.dir, { recursive: true, force: true }));

	it("only rotates each backup's own files in a shared folder", async () => {
		state.dir = mkdtempSync(path.join(os.tmpdir(), "retention-"));
		const folder = path.join(state.dir, "pg-app");
		mkdirSync(path.join(folder, "weekly"), { recursive: true });
		const put = (name: string, day: number) => {
			const file = path.join(folder, name);
			writeFileSync(file, "x");
			const time = new Date(Date.UTC(2026, 7, day));
			utimesSync(file, time, time);
		};
		put("2025-01-01T00:00:00.000Z.sql.gz", 1);
		put("2025-11-04_10-38-15_123Z.sql.gz", 2);
		put("2026-04-03T17-13-00-000Z.sql.gz", 3);
		put("daily-2026-08-04T00-00-00-000Z.sql.gz", 4);
		put("weekly-2026-08-04T00-00-00-000Z.sql.gz", 4);
		put("backup-b-bbbbbb-2026-08-05T00-00-00-000Z.sql.gz", 5);
		put("backup-a-aaaaaa-daily-2026-08-06T00-00-00-000Z.sql.gz", 6);
		put("backup-a-aaaaaa-daily-2026-08-07T00-00-00-000Z.sql.gz", 7);
		put("backup-b-bbbbbb-2026-08-08T00-00-00-000Z.sql.gz", 8);
		put("notes.txt", 1);
		put("weekly/2026-08-01T00-00-00-000Z.sql.gz", 1);

		await keepLatestNBackups(backup("backup-a-aaaaaa", "daily", 2));
		await keepLatestNBackups(backup("backup-b-bbbbbb", null, 1));

		expect(readdirSync(folder, { recursive: true }).sort()).toEqual([
			"backup-a-aaaaaa-daily-2026-08-06T00-00-00-000Z.sql.gz",
			"backup-a-aaaaaa-daily-2026-08-07T00-00-00-000Z.sql.gz",
			"backup-b-bbbbbb-2026-08-08T00-00-00-000Z.sql.gz",
			"notes.txt",
			"weekly",
			"weekly-2026-08-04T00-00-00-000Z.sql.gz",
			"weekly/2026-08-01T00-00-00-000Z.sql.gz",
		]);
	}, 120_000);
});
