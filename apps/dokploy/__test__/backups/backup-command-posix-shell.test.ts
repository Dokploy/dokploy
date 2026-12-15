import { spawnSync } from "node:child_process";
import {
	chmodSync,
	existsSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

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

const cleanup: string[] = [];
afterEach(() => {
	for (const dir of cleanup.splice(0)) {
		rmSync(dir, { recursive: true, force: true });
	}
});

const makeTempDir = (prefix: string) => {
	const dir = mkdtempSync(join(tmpdir(), prefix));
	cleanup.push(dir);
	return dir;
};

const writeStub = (bin: string, name: string, body: string) => {
	writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`);
	chmodSync(join(bin, name), 0o755);
};

// rclone rcat succeeds, rclone deletefile touches a marker so the rollback is observable
const makeStubs = ({ dumpFails }: { dumpFails: boolean }) => {
	const bin = makeTempDir("dokploy-stubs-");
	const marker = join(bin, "deletefile-ran");
	writeStub(
		bin,
		"docker",
		dumpFails
			? 'if [ "$1" = "ps" ]; then echo container-id; else exit 1; fi'
			: 'if [ "$1" = "ps" ]; then echo container-id; fi',
	);
	writeStub(
		bin,
		"rclone",
		`if [ "$1" = "deletefile" ]; then touch "${marker}"; fi`,
	);
	return { bin, marker };
};

const runCommand = (shell: string, command: string, stubBin: string) =>
	spawnSync(shell, ["-c", command], {
		encoding: "utf8",
		cwd: tmpdir(),
		env: { ...process.env, PATH: `${stubBin}:${process.env.PATH}` },
	});

const makeCommand = (logPath: string) =>
	getBackupCommand(
		backup,
		["--s3-no-check-bucket"],
		":s3:bucket/English-Program/english-program-db/backup.sql.gz",
		logPath,
	);

describe("getBackupCommand", () => {
	it("runs under a POSIX sh login shell (dash), not just bash", () => {
		const logPath = join(makeTempDir("dokploy-backup-"), "backup.log");
		const { bin, marker } = makeStubs({ dumpFails: false });

		const result = runCommand("sh", makeCommand(logPath), bin);

		expect(result.status).toBe(0);
		expect(existsSync(marker)).toBe(false);
		const log = readFileSync(logPath, "utf8");
		expect(log).toContain("Backup uploaded to S3 successfully");
		expect(log).not.toContain("Illegal option");
	});

	it("keeps pipefail and rolls back the upload when the dump fails under dash", () => {
		const logPath = join(makeTempDir("dokploy-backup-"), "backup.log");
		const { bin, marker } = makeStubs({ dumpFails: true });

		const result = runCommand("sh", makeCommand(logPath), bin);

		expect(result.status).toBe(1);
		expect(existsSync(marker)).toBe(true);
		const log = readFileSync(logPath, "utf8");
		expect(log).toContain("Backup failed");
	});

	it("reports a missing container without uploading", () => {
		const logPath = join(makeTempDir("dokploy-backup-"), "backup.log");
		const bin = makeTempDir("dokploy-stubs-");
		writeStub(bin, "docker", "exit 0");
		writeStub(bin, "rclone", "exit 0");

		const result = runCommand("sh", makeCommand(logPath), bin);

		expect(result.status).toBe(1);
		const log = readFileSync(logPath, "utf8");
		expect(log).toContain("Container not found");
	});

	it("says the service is scaled to 0 in the log and on stderr", () => {
		const logPath = join(makeTempDir("dokploy-backup-"), "backup.log");
		const bin = makeTempDir("dokploy-stubs-");
		writeStub(bin, "docker", 'if [ "$1" = "service" ]; then echo 0; fi');
		writeStub(bin, "rclone", "exit 0");

		const result = runCommand("sh", makeCommand(logPath), bin);

		expect(result.status).toBe(1);
		const reason = "Service english-program-db is scaled to 0";
		expect(readFileSync(logPath, "utf8")).toContain(reason);
		expect(result.stderr).toContain(reason);
	});

	it("says the service no longer exists when docker cannot inspect it", () => {
		const logPath = join(makeTempDir("dokploy-backup-"), "backup.log");
		const bin = makeTempDir("dokploy-stubs-");
		writeStub(bin, "docker", 'if [ "$1" = "service" ]; then exit 1; fi');
		writeStub(bin, "rclone", "exit 0");

		const result = runCommand("sh", makeCommand(logPath), bin);

		expect(result.status).toBe(1);
		expect(result.stderr).toContain(
			"Service english-program-db does not exist",
		);
	});
});
