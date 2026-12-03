import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const { getBackupCommand } = await import(
	"@dokploy/server/utils/backups/utils"
);

const backup = {
	backupType: "database",
	databaseType: "postgres",
	database: "appdb",
	prefix: "/English-Program",
	appName: "english-program",
	postgres: { appName: "english-program-db" },
} as any;

const makeStubBin = () => {
	const bin = mkdtempSync(join(tmpdir(), "dokploy-stubs-"));
	writeFileSync(
		join(bin, "docker"),
		"#!/bin/sh\nif [ \"$1\" = \"ps\" ]; then echo container-id; fi\n",
	);
	writeFileSync(join(bin, "rclone"), "#!/bin/sh\nexit 0\n");
	chmodSync(join(bin, "docker"), 0o755);
	chmodSync(join(bin, "rclone"), 0o755);
	return bin;
};

const runUnder = (
	shell: string,
	command: string,
	logPath: string,
	stubBin: string,
) =>
	spawnSync(shell, ["-c", command], {
		encoding: "utf8",
		cwd: tmpdir(),
		env: { ...process.env, PATH: `${stubBin}:${process.env.PATH}` },
	});

describe("getBackupCommand", () => {
	it("runs under a POSIX sh login shell (dash), not just bash", () => {
		const logPath = join(
			mkdtempSync(join(tmpdir(), "dokploy-backup-")),
			"backup.log",
		);
		const command = getBackupCommand(
			backup,
			["--s3-no-check-bucket"],
			":s3:bucket/English-Program/english-program-db/backup.sql.gz",
			logPath,
		);

		const result = runUnder("sh", command, logPath, makeStubBin());

		expect(result.status).toBe(0);
		const log = readFileSync(logPath, "utf8");
		expect(log).toContain("Backup uploaded to S3 successfully");
		expect(log).not.toContain("Illegal option");
	});

	it("still fails and reports the missing container without uploading", () => {
		const logPath = join(
			mkdtempSync(join(tmpdir(), "dokploy-backup-")),
			"backup.log",
		);
		const stubBin = mkdtempSync(join(tmpdir(), "dokploy-stubs-"));
		writeFileSync(join(stubBin, "docker"), "#!/bin/sh\nexit 0\n");
		writeFileSync(join(stubBin, "rclone"), "#!/bin/sh\nexit 0\n");
		chmodSync(join(stubBin, "docker"), 0o755);
		chmodSync(join(stubBin, "rclone"), 0o755);
		const command = getBackupCommand(
			backup,
			["--s3-no-check-bucket"],
			":s3:bucket/English-Program/english-program-db/backup.sql.gz",
			logPath,
		);

		// a docker stub that prints nothing makes the container lookup come up empty
		const result = runUnder("sh", command, logPath, stubBin);

		expect(result.status).toBe(1);
		const log = readFileSync(logPath, "utf8");
		expect(log).toContain("Container not found");
	});
});
