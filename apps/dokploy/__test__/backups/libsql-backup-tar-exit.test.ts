import { spawnSync } from "node:child_process";
import {
	chmodSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { getBackupCommand } from "@dokploy/server/utils/backups/utils";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// docker and rclone stand in for the real ones. The docker shim runs the inner
// shell of `docker exec` on the host so the test only sees the exit status the
// dump reports; tar is stubbed so a broken database read can be simulated.
let dir: string;
let logPath: string;
let uploadPath: string;

beforeAll(() => {
	dir = mkdtempSync(path.join(tmpdir(), "dokploy-libsql-backup-"));
	logPath = path.join(dir, "backup.log");
	uploadPath = path.join(dir, "upload.gz");

	writeFileSync(
		path.join(dir, "docker"),
		`#!/bin/sh
if [ "$1" = "ps" ]; then echo container1; exit 0; fi
if [ "$1" != "exec" ]; then exit 0; fi
shift
while [ "$1" = "-e" ] || [ "$1" = "-i" ]; do
	if [ "$1" = "-e" ]; then export "$2"; shift 2; else shift; fi
done
shift
exec "$@"
`,
	);
	writeFileSync(
		path.join(dir, "rclone"),
		`#!/bin/sh
if [ "$1" = "rcat" ]; then cat > "$UPLOAD_PATH"; fi
exit 0
`,
	);
	writeFileSync(
		path.join(dir, "tar"),
		`#!/bin/sh
if [ "$TAR_EXIT" != "0" ]; then
	echo "tar: iku.db: Cannot open: No such file or directory" >&2
	exit "$TAR_EXIT"
fi
echo "database-bytes"
`,
	);
	for (const file of ["docker", "rclone", "tar"]) {
		chmodSync(path.join(dir, file), 0o755);
	}
});

afterAll(() => {
	rmSync(dir, { recursive: true, force: true });
});

const build = () =>
	getBackupCommand(
		{
			backupType: "database",
			databaseType: "libsql",
			database: "iku.db",
			appName: "libsql-app",
			libsql: { appName: "libsql-app" },
		} as never,
		["--s3-region=us-east-1"],
		":s3:bucket/libsql-app/backup.sql.gz",
		logPath,
	);

const run = (tarExit: number) => {
	writeFileSync(logPath, "");
	rmSync(uploadPath, { force: true });
	return spawnSync("/bin/bash", ["-c", build()], {
		encoding: "utf8",
		env: {
			...process.env,
			PATH: `${dir}:/usr/bin:/bin:/usr/sbin:/sbin`,
			TAR_EXIT: String(tarExit),
			UPLOAD_PATH: uploadPath,
		},
	});
};

describe("libsql backup exit status", () => {
	it("fails the backup when tar cannot read the database", () => {
		const result = run(2);

		expect(result.status).not.toBe(0);
		const log = readFileSync(logPath, "utf8");
		expect(log).toContain("Backup failed");
		expect(log).not.toContain("Backup done");
	});

	it("uploads the database when tar succeeds", () => {
		const result = run(0);

		expect(result.status).toBe(0);
		expect(readFileSync(logPath, "utf8")).toContain("Backup done");
		expect(readFileSync(uploadPath).length).toBeGreaterThan(0);
	});
});
