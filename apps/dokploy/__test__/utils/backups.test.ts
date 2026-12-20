import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { apiCreateBackup } from "@dokploy/server/db/schema";
import { keepLatestNBackups } from "@dokploy/server/utils/backups";
import {
	getBackupFileName,
	getBackupFilesInclude,
	getBackupListInclude,
	getBackupShortId,
	getMysqlBackupCommand,
	normalizeS3Path,
} from "@dokploy/server/utils/backups/utils";
import { getRestoreCommand } from "@dokploy/server/utils/restore/utils";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const { findDestinationByIdMock } = vi.hoisted(() => ({
	findDestinationByIdMock: vi.fn(),
}));

vi.mock("@dokploy/server/services/destination", () => ({
	findDestinationById: findDestinationByIdMock,
}));

describe("normalizeS3Path", () => {
	test("should handle empty and whitespace-only prefix", () => {
		expect(normalizeS3Path("")).toBe("");
		expect(normalizeS3Path("/")).toBe("");
		expect(normalizeS3Path("  ")).toBe("");
		expect(normalizeS3Path("\t")).toBe("");
		expect(normalizeS3Path("\n")).toBe("");
		expect(normalizeS3Path(" \n \t ")).toBe("");
	});

	test("should trim whitespace from prefix", () => {
		expect(normalizeS3Path(" prefix")).toBe("prefix/");
		expect(normalizeS3Path("prefix ")).toBe("prefix/");
		expect(normalizeS3Path(" prefix ")).toBe("prefix/");
		expect(normalizeS3Path("\tprefix\t")).toBe("prefix/");
		expect(normalizeS3Path(" prefix/nested ")).toBe("prefix/nested/");
	});

	test("should remove leading slashes", () => {
		expect(normalizeS3Path("/prefix")).toBe("prefix/");
		expect(normalizeS3Path("///prefix")).toBe("prefix/");
	});

	test("should remove trailing slashes", () => {
		expect(normalizeS3Path("prefix/")).toBe("prefix/");
		expect(normalizeS3Path("prefix///")).toBe("prefix/");
	});

	test("should remove both leading and trailing slashes", () => {
		expect(normalizeS3Path("/prefix/")).toBe("prefix/");
		expect(normalizeS3Path("///prefix///")).toBe("prefix/");
	});

	test("should handle nested paths", () => {
		expect(normalizeS3Path("prefix/nested")).toBe("prefix/nested/");
		expect(normalizeS3Path("/prefix/nested/")).toBe("prefix/nested/");
		expect(normalizeS3Path("///prefix/nested///")).toBe("prefix/nested/");
	});

	test("should preserve middle slashes", () => {
		expect(normalizeS3Path("prefix/nested/deep")).toBe("prefix/nested/deep/");
		expect(normalizeS3Path("/prefix/nested/deep/")).toBe("prefix/nested/deep/");
	});

	test("should handle special characters", () => {
		expect(normalizeS3Path("prefix-with-dashes")).toBe("prefix-with-dashes/");
		expect(normalizeS3Path("prefix_with_underscores")).toBe(
			"prefix_with_underscores/",
		);
		expect(normalizeS3Path("prefix.with.dots")).toBe("prefix.with.dots/");
	});

	test("should handle the cases from the bug report", () => {
		expect(normalizeS3Path("instance-backups/")).toBe("instance-backups/");
		expect(normalizeS3Path("/instance-backups/")).toBe("instance-backups/");
		expect(normalizeS3Path("instance-backups")).toBe("instance-backups/");
	});
});

describe("customName", () => {
	const base = {
		destinationId: "dest-1",
		prefix: "/",
		database: "db",
		schedule: "0 0 * * *",
		backupType: "database" as const,
		databaseType: "postgres" as const,
	};

	test("rejects a name that starts with a hyphen", () => {
		expect(
			apiCreateBackup.safeParse({ ...base, customName: "-rf" }).success,
		).toBe(false);
	});

	test("accepts dots in the name", () => {
		expect(
			apiCreateBackup.safeParse({ ...base, customName: "daily.db" }).success,
		).toBe(true);
	});
});

describe("getBackupFileName", () => {
	beforeEach(() => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date(Date.UTC(2026, 7, 4, 3, 27, 47, 369)));
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	test("timestamp only", () => {
		expect(getBackupFileName(undefined, "sql.gz")).toBe(
			"2026-08-04T03-27-47-369Z.sql.gz",
		);
	});

	test("custom name before the timestamp", () => {
		expect(getBackupFileName("my-backup", "sql.gz")).toBe(
			"my-backup-2026-08-04T03-27-47-369Z.sql.gz",
		);
	});

	test("fixed prefix, custom name and timestamp", () => {
		expect(getBackupFileName("dokploy-local", "zip", "webserver-backup")).toBe(
			"webserver-backup-dokploy-local-2026-08-04T03-27-47-369Z.zip",
		);
	});

	test("suffix after the timestamp", () => {
		expect(getBackupFileName("daily", "sql.gz", undefined, "ab12cd")).toBe(
			"daily-2026-08-04T03-27-47-369Z-ab12cd.sql.gz",
		);
	});
});

describe("getBackupShortId", () => {
	test("last part of the appName", () => {
		expect(getBackupShortId("backup-parse-neural-bandwidth-9f8e7d")).toBe(
			"9f8e7d",
		);
		expect(getBackupShortId("backup-hack-mobile-solid-state-card-1a2b3c")).toBe(
			"1a2b3c",
		);
	});
});

describe("getBackupFilesInclude", () => {
	const date = "[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9][T_]*Z";
	const ext = "{sql.gz,bson.gz,sql.gz.bin,bson.gz.bin}";
	const own = "backup-a-aaaaaa-*,*-aaaaaa";
	const backup = {
		appName: "backup-a-aaaaaa",
		databaseType: "postgres",
		customName: null,
	} as const;

	test("plain names under any custom name when the folder is its own", () => {
		expect(getBackupFilesInclude(backup, [])).toBe(
			`{${own},${date},*-${date}}.${ext}`,
		);
		expect(getBackupFilesInclude({ ...backup, customName: "daily" }, [])).toBe(
			`{${own},${date},*-${date}}.${ext}`,
		);
	});

	test("only its own plain names next to backups with other custom names", () => {
		expect(getBackupFilesInclude(backup, [{ customName: "weekly" }])).toBe(
			`{${own},${date}}.${ext}`,
		);
		expect(
			getBackupFilesInclude({ ...backup, customName: "daily" }, [
				{ customName: null },
			]),
		).toBe(`{${own},daily-${date}}.${ext}`);
	});

	test("no plain names when another backup writes the same names", () => {
		expect(getBackupFilesInclude(backup, [{ customName: null }])).toBe(
			`{${own}}.${ext}`,
		);
		expect(
			getBackupFilesInclude({ ...backup, customName: "daily" }, [
				{ customName: "daily" },
			]),
		).toBe(`{${own}}.${ext}`);
	});

	test("web-server backups already have a folder of their own", () => {
		expect(
			getBackupFilesInclude({ ...backup, databaseType: "web-server" }, []),
		).toBe("{*.zip,*.zip.bin}");
	});
});

describe("getBackupListInclude", () => {
	const date = "[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9][T_]*Z";
	const ext = "{sql.gz,bson.gz,sql.gz.bin,bson.gz.bin}";
	const own = "backup-a-aaaaaa-*,*-aaaaaa";
	const backup = {
		appName: "backup-a-aaaaaa",
		databaseType: "postgres",
		customName: null,
	} as const;

	test("shows plain names under any custom name when the folder is its own", () => {
		expect(getBackupListInclude(backup, [])).toBe(
			`{${own},${date},*-${date}}.${ext}`,
		);
	});

	test("shows plain names with and without its custom name next to other backups", () => {
		expect(getBackupListInclude(backup, [{ customName: null }])).toBe(
			`{${own},${date}}.${ext}`,
		);
		expect(
			getBackupListInclude({ ...backup, customName: "daily" }, [
				{ customName: "daily" },
			]),
		).toBe(`{${own},${date},daily-${date}}.${ext}`);
	});

	test("web-server backups list their zips", () => {
		expect(
			getBackupListInclude({ ...backup, databaseType: "web-server" }, []),
		).toBe("{*.zip,*.zip.bin}");
	});
});

describe("getMysqlBackupCommand", () => {
	test("includes stored routines and events in the dump", () => {
		const cmd = getMysqlBackupCommand("app_db", "secret");
		expect(cmd).toContain("--routines");
		expect(cmd).toContain("--events");
	});

	test("keeps the existing selected-database scope and flags", () => {
		const cmd = getMysqlBackupCommand("app_db", "secret");
		expect(cmd).toContain("mysqldump");
		expect(cmd).toContain("--single-transaction");
		expect(cmd).toContain("--no-tablespaces");
		expect(cmd).toContain("--default-character-set=utf8mb4");
		// selected single database, not --databases / --all-databases
		expect(cmd).not.toContain("--databases");
		expect(cmd).not.toContain("--all-databases");
		expect(cmd).toContain('"$DB_NAME"');
		expect(cmd).toContain("| gzip");
	});

	// A quote in the name breaks --routines/--events, so those names fall back.
	test.each([
		["single-quote", "my'db"],
		["double-quote", 'my"db'],
	])("omits routines/events for %s names but still dumps", (_label, dbName) => {
		const cmd = getMysqlBackupCommand(dbName, "secret");
		expect(cmd).not.toContain("--routines");
		expect(cmd).not.toContain("--events");
		expect(cmd).toContain("mysqldump");
		expect(cmd).toContain('"$DB_NAME"');
		expect(cmd).toContain("| gzip");
	});
});

describe("mongo restore", () => {
	test("strips only the trailing .gz", () => {
		const cmd = getRestoreCommand({
			appName: "app",
			type: "mongo",
			restoreType: "database",
			credentials: { database: "db" },
			rcloneCommand: "rclone copy src",
			backupFile: "app/db.gz-2026-08-04T03-27-47-369Z.bson.gz",
		});
		expect(cmd).toContain("< db.gz-2026-08-04T03-27-47-369Z.bson &&");
	});
});

describe("keepLatestNBackups", () => {
	let stubDir: string;
	let deletedFile: string;
	let originalPath: string | undefined;

	beforeEach(() => {
		stubDir = mkdtempSync(join(tmpdir(), "rclone-stub-"));
		deletedFile = join(stubDir, "deleted.txt");
		writeFileSync(
			join(stubDir, "rclone"),
			[
				"#!/bin/bash",
				'if [ "$1" = "lsf" ]; then',
				'  printf "%s\\n" "$@" | grep -qx -- "--use-server-modtime" || exit 1',
				'  printf "%s\\n" "$@" | grep -qx "tp" || exit 1',
				'  echo "2026-08-04 03:27:00;2026-08-04T03-27-00-000Z.sql.gz"',
				'  echo "2026-08-04 03:28:00;dokploy-local-2026-08-04T03-28-00-000Z.sql.gz"',
				'  echo "2026-08-04 03:29:00;2026-08-04T03-29-00-000Z.sql.gz"',
				'  echo "2026-08-04 03:30:00;dokploy-local-2026-08-04T03-30-00-000Z.sql.gz"',
				'elif [ "$1" = "delete" ]; then',
				`  echo "\${@: -1}" >> "${deletedFile}"`,
				"fi",
			].join("\n"),
			{ mode: 0o755 },
		);
		originalPath = process.env.PATH;
		process.env.PATH = `${stubDir}:${originalPath ?? ""}`;
		findDestinationByIdMock.mockResolvedValue({
			bucket: "test-bucket",
			accessKey: "AK",
			secretAccessKey: "SK",
			region: "us-east-1",
			endpoint: "https://s3.example.com",
		});
	});

	afterEach(() => {
		process.env.PATH = originalPath;
		rmSync(stubDir, { recursive: true, force: true });
	});

	test("deletes the oldest by modtime, not by name", async () => {
		const consoleErrorSpy = vi
			.spyOn(console, "error")
			.mockImplementation(() => {});
		await keepLatestNBackups({
			backupId: "backup-1",
			destinationId: "dest-1",
			prefix: "/",
			appName: "test-app",
			databaseType: "postgres",
			keepLatestCount: 2,
		} as never);
		expect(consoleErrorSpy).not.toHaveBeenCalled();
		consoleErrorSpy.mockRestore();

		const deleted = readFileSync(deletedFile, "utf-8")
			.trim()
			.split("\n")
			.map((path) => path.split("/").at(-1))
			.sort();
		expect(deleted).toEqual([
			"2026-08-04T03-27-00-000Z.sql.gz",
			"dokploy-local-2026-08-04T03-28-00-000Z.sql.gz",
		]);
	});
});
