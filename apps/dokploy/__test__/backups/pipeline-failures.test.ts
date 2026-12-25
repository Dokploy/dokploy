import { execSync, spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
	bin: "",
	rcloneFails: false,
	shells: [] as (string | undefined)[],
}));

vi.mock("@dokploy/server/utils/process/execAsync", async () => {
	const actual = await vi.importActual<
		typeof import("@dokploy/server/utils/process/execAsync")
	>("@dokploy/server/utils/process/execAsync");
	return {
		...actual,
		execAsync: (command: string, options?: { shell?: string }) => {
			state.shells.push(options?.shell);
			return actual.execAsync(command, {
				...options,
				env: {
					...process.env,
					PATH: `${state.bin}:${process.env.PATH}`,
					RCLONE_FAILS: state.rcloneFails ? "1" : "",
				},
			});
		},
	};
});

import { getLibsqlBackupCommand } from "@dokploy/server/utils/backups/utils";
import { restoreMariadbBackup } from "@dokploy/server/utils/restore/mariadb";
import { restoreMySqlBackup } from "@dokploy/server/utils/restore/mysql";
import { getRestoreCommand } from "@dokploy/server/utils/restore/utils";

const writeScript = (name: string, body: string) => {
	const file = path.join(state.bin, name);
	writeFileSync(file, `#!/bin/sh\n${body}\n`);
	chmodSync(file, 0o755);
};

state.bin = mkdtempSync(path.join(os.tmpdir(), "pipeline-failures-"));
writeScript(
	"docker",
	[
		'if [ "$1" = ps ]; then echo container-1; exit 0; fi',
		"shift",
		'while [ "$1" = -e ]; do export "$2"; shift 2; done',
		'[ "$1" = -i ] && shift',
		"shift",
		'exec "$@"',
	].join("\n"),
);
writeScript(
	"rclone",
	'[ -n "$RCLONE_FAILS" ] && exit 1\nprintf "SELECT 1;\\n" | gzip',
);
writeScript("mysql", "cat >/dev/null");
writeScript("mariadb", "cat >/dev/null");

afterAll(() => rmSync(state.bin, { recursive: true, force: true }));

const destination = {
	bucket: "bucket",
	accessKey: "ak",
	secretAccessKey: "sk",
	region: "us-east-1",
	endpoint: "http://s3.local",
	provider: "AWS",
	encryptionEnabled: false,
	encryptionKey: null,
} as never;

const backupInput = (databaseType: "mysql" | "mariadb") =>
	({
		databaseId: "db-1",
		databaseType,
		backupType: "database",
		databaseName: "app",
		backupFile: "app/backup.sql.gz",
		destinationId: "dest-1",
	}) as never;

const restores = [
	[
		"mysql",
		() =>
			restoreMySqlBackup(
				{ appName: "app", databaseRootPassword: "pw", serverId: null } as never,
				destination,
				backupInput("mysql"),
				() => {},
			),
	],
	[
		"mariadb",
		() =>
			restoreMariadbBackup(
				{
					appName: "app",
					databaseUser: "u",
					databasePassword: "pw",
					serverId: null,
				} as never,
				destination,
				backupInput("mariadb"),
				() => {},
			),
	],
] as const;

describe.each(restores)("%s restore", (_type, restore) => {
	beforeEach(() => {
		state.rcloneFails = false;
		state.shells = [];
	});

	it("fails when the backup download fails", async () => {
		state.rcloneFails = true;
		await expect(restore()).rejects.toThrow();
	});

	it("succeeds when every stage succeeds", async () => {
		await expect(restore()).resolves.toBeUndefined();
		expect(state.shells).toEqual(["/bin/bash"]);
	});
});

describe.each(["mysql", "mariadb"] as const)(
	"%s restore command under a POSIX sh login shell",
	(type) => {
		const run = (rcloneFails: boolean) =>
			spawnSync(
				"sh",
				[
					"-c",
					getRestoreCommand({
						appName: "app",
						type,
						restoreType: "database",
						credentials: {
							database: "app",
							databaseUser: "u",
							databasePassword: "p!a$s'x",
						},
						rcloneCommand: "rclone cat backup | gunzip",
					}),
				],
				{
					encoding: "utf8",
					env: {
						...process.env,
						PATH: `${state.bin}:${process.env.PATH}`,
						RCLONE_FAILS: rcloneFails ? "1" : "",
					},
				},
			);

		it("succeeds when every stage succeeds", () => {
			const result = run(false);
			expect(result.stderr).not.toContain("Illegal option");
			expect(result.status).toBe(0);
		});

		it("fails when the backup download fails", () => {
			expect(run(true).status).not.toBe(0);
		});
	},
);

describe("libsql backup command", () => {
	const run = (database: string, dataDir: string) =>
		execSync(
			`CONTAINER_ID=container-1; ${getLibsqlBackupCommand(database).replace("/var/lib/sqld", dataDir)} >/dev/null`,
			{
				shell: "/bin/bash",
				stdio: "pipe",
				env: { ...process.env, PATH: `${state.bin}:${process.env.PATH}` },
			},
		);

	it("fails when tar cannot read the database", () => {
		expect(() => run("missing-namespace", state.bin)).toThrow();
	});

	it("succeeds for an existing database", () => {
		expect(() => run("mysql", state.bin)).not.toThrow();
	});
});
