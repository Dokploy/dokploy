import { execFileSync } from "node:child_process";
import {
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	utimesSync,
	writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Destination } from "@dokploy/server/services/destination";
import { keepLatestNBackups } from "@dokploy/server/utils/backups";
import {
	getDownloadRemote,
	getRcloneFlags,
	getUploadRemote,
} from "@dokploy/server/utils/backups/utils";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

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

const runRclone = (command: string, input?: string) =>
	execFileSync(
		"docker",
		[
			"run",
			"--rm",
			"-i",
			"-v",
			`${state.dir}:/data`,
			"--entrypoint",
			"sh",
			RCLONE_IMAGE,
			"-c",
			command.replace(/\\?:s3\\?:bucket/g, "/data"),
		],
		{ input },
	);

vi.mock("@dokploy/server/services/destination", () => ({
	findDestinationById: async () => ({
		bucket: "bucket",
		accessKey: "ak",
		secretAccessKey: "sk",
		region: "us-east-1",
		endpoint: "http://s3.local",
	}),
}));

vi.mock("@dokploy/server/utils/backups/utils", async (importOriginal) => ({
	...(await importOriginal<object>()),
	getBackupFolderSiblings: async (backup: { siblings: object[] }) =>
		backup.siblings,
}));

// run the real retention command with real rclone, on a local folder instead of S3
vi.mock("@dokploy/server/utils/process/execAsync", () => ({
	execAsyncRemote: vi.fn(),
	execAsync: async (command: string) => {
		runRclone(command);
		return { stdout: "", stderr: "" };
	},
}));

const backup = (
	appName: string,
	customName: string | null,
	keep: number,
	siblings: { customName: string | null }[] = [],
) =>
	({
		appName,
		customName,
		siblings,
		keepLatestCount: keep,
		prefix: "/",
		destinationId: "dest",
		databaseType: "postgres",
		backupType: "database",
		postgres: { appName: "pg-app" },
	}) as never;

describe.skipIf(!dockerAvailable)("keepLatestNBackups with real rclone", () => {
	beforeAll(() => {
		state.dir = mkdtempSync(path.join(os.tmpdir(), "retention-"));
	});
	afterAll(() => rmSync(state.dir, { recursive: true, force: true }));

	it("only rotates each backup's own files in a shared folder", async () => {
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

		await keepLatestNBackups(
			backup("backup-a-aaaaaa", "daily", 2, [{ customName: null }]),
		);
		await keepLatestNBackups(
			backup("backup-b-bbbbbb", null, 1, [{ customName: "daily" }]),
		);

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

	it("counts plain, short id and appName files of a backup alone in its folder", async () => {
		const folder = path.join(state.dir, "pg-app");
		rmSync(folder, { recursive: true, force: true });
		mkdirSync(folder, { recursive: true });
		const put = (name: string, day: number) => {
			const file = path.join(folder, name);
			writeFileSync(file, "x");
			const time = new Date(Date.UTC(2026, 9, day));
			utimesSync(file, time, time);
		};
		put("2026-10-01T00-00-00-000Z.sql.gz", 1);
		put("backup-a-aaaaaa-2026-10-02T00-00-00-000Z.sql.gz", 2);
		put("2026-10-03T00-00-00-000Z-aaaaaa.sql.gz", 3);
		put("2026-10-04T00-00-00-000Z.sql.gz", 4);
		put("2026-10-05T00-00-00-000Z-bbbbbb.sql.gz", 5);

		await keepLatestNBackups(backup("backup-a-aaaaaa", null, 2));

		expect(readdirSync(folder).sort()).toEqual([
			"2026-10-03T00-00-00-000Z-aaaaaa.sql.gz",
			"2026-10-04T00-00-00-000Z.sql.gz",
			"2026-10-05T00-00-00-000Z-bbbbbb.sql.gz",
		]);
	}, 120_000);

	it("only rotates each backup's short id files when they share a folder", async () => {
		const folder = path.join(state.dir, "pg-app");
		rmSync(folder, { recursive: true, force: true });
		mkdirSync(folder, { recursive: true });
		const put = (name: string, day: number) => {
			const file = path.join(folder, name);
			writeFileSync(file, "x");
			const time = new Date(Date.UTC(2026, 10, day));
			utimesSync(file, time, time);
		};
		put("2026-11-01T00-00-00-000Z.sql.gz", 1);
		put("2026-11-02T00-00-00-000Z-aaaaaa.sql.gz", 2);
		put("2026-11-03T00-00-00-000Z-bbbbbb.sql.gz", 3);
		put("2026-11-04T00-00-00-000Z-aaaaaa.sql.gz", 4);
		put("2026-11-05T00-00-00-000Z-bbbbbb.sql.gz", 5);
		put("2026-11-06T00-00-00-000Z-aaaaaa.sql.gz", 6);
		put("analytics-2026-11-07T00-00-00-000Z.sql.gz", 7);

		await keepLatestNBackups(
			backup("backup-a-aaaaaa", null, 2, [{ customName: null }]),
		);
		await keepLatestNBackups(
			backup("backup-b-bbbbbb", null, 1, [{ customName: null }]),
		);
		await keepLatestNBackups(
			backup("backup-c-cccccc", "analytics", 1, [
				{ customName: null },
				{ customName: null },
			]),
		);

		expect(readdirSync(folder).sort()).toEqual([
			"2026-11-01T00-00-00-000Z.sql.gz",
			"2026-11-04T00-00-00-000Z-aaaaaa.sql.gz",
			"2026-11-05T00-00-00-000Z-bbbbbb.sql.gz",
			"2026-11-06T00-00-00-000Z-aaaaaa.sql.gz",
			"analytics-2026-11-07T00-00-00-000Z.sql.gz",
		]);
	}, 120_000);

	it("rotates files under an earlier custom name when alone in its folder", async () => {
		const folder = path.join(state.dir, "pg-app");
		rmSync(folder, { recursive: true, force: true });
		mkdirSync(folder, { recursive: true });
		const put = (name: string, day: number) => {
			const file = path.join(folder, name);
			writeFileSync(file, "x");
			const time = new Date(Date.UTC(2026, 11, day));
			utimesSync(file, time, time);
		};
		put("daily-2026-12-01T00-00-00-000Z.sql.gz", 1);
		put("daily-2026-12-02T00-00-00-000Z.sql.gz", 2);
		put("weekly-2026-12-03T00-00-00-000Z.sql.gz", 3);

		await keepLatestNBackups(backup("backup-a-aaaaaa", "weekly", 2));

		expect(readdirSync(folder).sort()).toEqual([
			"daily-2026-12-02T00-00-00-000Z.sql.gz",
			"weekly-2026-12-03T00-00-00-000Z.sql.gz",
		]);
	}, 120_000);

	it("rotates plain and encrypted backups together in a mixed folder", async () => {
		const folder = path.join(state.dir, "pg-app");
		rmSync(folder, { recursive: true, force: true });
		mkdirSync(folder, { recursive: true });
		const put = (name: string, day: number) => {
			const file = path.join(folder, name);
			writeFileSync(file, "x");
			const time = new Date(Date.UTC(2026, 8, day));
			utimesSync(file, time, time);
		};
		put("backup-a-aaaaaa-2026-09-01T00-00-00-000Z.sql.gz", 1);
		put("backup-a-aaaaaa-2026-09-02T00-00-00-000Z.sql.gz.bin", 2);
		put("backup-a-aaaaaa-2026-09-03T00-00-00-000Z.sql.gz", 3);
		put("backup-a-aaaaaa-2026-09-04T00-00-00-000Z.sql.gz.bin", 4);
		put("backup-a-aaaaaa-2026-09-05T00-00-00-000Z.tar.bin", 5);

		await keepLatestNBackups(backup("backup-a-aaaaaa", null, 2));

		expect(readdirSync(folder).sort()).toEqual([
			"backup-a-aaaaaa-2026-09-03T00-00-00-000Z.sql.gz",
			"backup-a-aaaaaa-2026-09-04T00-00-00-000Z.sql.gz.bin",
			"backup-a-aaaaaa-2026-09-05T00-00-00-000Z.tar.bin",
		]);
	}, 120_000);

	it("writes .bin through crypt and reads it back with the same flags", () => {
		const destination = {
			bucket: "bucket",
			accessKey: "ak",
			secretAccessKey: "sk",
			region: "us-east-1",
			endpoint: "http://s3.local",
			encryptionEnabled: true,
			encryptionKey: "a key with spaces and 'quotes'",
		} as Destination;
		const folder = path.join(state.dir, "crypt-app");
		mkdirSync(folder, { recursive: true });
		writeFileSync(path.join(folder, "old.sql.gz"), "plain");

		const upload = getUploadRemote(destination, "crypt-app/new.sql.gz");
		runRclone(
			`rclone rcat ${getRcloneFlags(destination, upload).join(" ")} '${upload}'`,
			"secret dump",
		);
		expect(readdirSync(folder).sort()).toEqual([
			"new.sql.gz.bin",
			"old.sql.gz",
		]);
		expect(
			readFileSync(path.join(folder, "new.sql.gz.bin")).toString(),
		).not.toContain("secret dump");

		const download = getDownloadRemote(destination, "crypt-app/new.sql.gz.bin");
		const output = runRclone(
			`rclone cat ${getRcloneFlags(destination, download).join(" ")} '${download}'`,
		).toString();
		expect(output).toBe("secret dump");

		const plain = getDownloadRemote(destination, "crypt-app/old.sql.gz");
		expect(
			runRclone(
				`rclone cat ${getRcloneFlags(destination, plain).join(" ")} '${plain}'`,
			).toString(),
		).toBe("plain");
	}, 120_000);

	it("obscures the key the way rclone reveals it", () => {
		const destination = {
			bucket: "bucket",
			encryptionKey: 'pässwörd with "quotes" and spaces',
		} as Destination;
		const password = getRcloneFlags(destination, ":crypt:x")
			.find((flag) => flag.startsWith("--crypt-password="))
			?.replace("--crypt-password=", "");
		expect(runRclone(`rclone reveal ${password}`).toString().trim()).toBe(
			destination.encryptionKey,
		);
	}, 120_000);
});
