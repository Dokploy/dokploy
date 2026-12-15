import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { getRestoreCommand } from "@dokploy/server/utils/restore/utils";
import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	it,
	vi,
} from "vitest";

const exec = vi.hoisted(() => ({
	execAsync: vi.fn(async () => ({ stdout: "", stderr: "" })),
	execAsyncRemote: vi.fn(async () => ({ stdout: "", stderr: "" })),
}));

vi.mock("@dokploy/server/utils/process/execAsync", () => exec);

const { restoreMySqlBackup } = await import(
	"@dokploy/server/utils/restore/mysql"
);
const { restoreMariadbBackup } = await import(
	"@dokploy/server/utils/restore/mariadb"
);
const { restorePostgresBackup } = await import(
	"@dokploy/server/utils/restore/postgres"
);
const { restoreMongoBackup } = await import(
	"@dokploy/server/utils/restore/mongo"
);

// Stubs stand in for docker and rclone. `docker exec` swallows its input and
// exits 0, the way the mysql client does when it is handed an empty stream, so
// the test only sees the exit status the restore pipeline reports.
let dir: string;

beforeAll(() => {
	dir = mkdtempSync(path.join(tmpdir(), "dokploy-restore-exit-"));
	writeFileSync(
		path.join(dir, "docker"),
		`#!/bin/sh
if [ "$1" = "ps" ]; then echo container1; exit 0; fi
if [ "$1" = "exec" ]; then cat > /dev/null; exit 0; fi
exit 0
`,
	);
	writeFileSync(
		path.join(dir, "rclone"),
		`#!/bin/sh
if [ -n "$RCLONE_FAIL" ]; then
	echo "rclone: error: object not found" >&2
	exit 3
fi
printf 'CREATE TABLE t (id int);\\n' | gzip
`,
	);
	chmodSync(path.join(dir, "docker"), 0o755);
	chmodSync(path.join(dir, "rclone"), 0o755);
});

afterAll(() => {
	rmSync(dir, { recursive: true, force: true });
});

const run = (command: string, downloadFails: boolean) => {
	const env: NodeJS.ProcessEnv = {
		...process.env,
		PATH: `${dir}:${process.env.PATH}`,
	};
	if (downloadFails) {
		env.RCLONE_FAIL = "1";
	} else {
		delete env.RCLONE_FAIL;
	}
	execFileSync("/bin/bash", ["-c", command], { env, stdio: "pipe" });
};

const build = (type: "mysql" | "mariadb" | "postgres") => {
	if (type === "postgres") {
		return getRestoreCommand({
			appName: "my-app",
			type,
			restoreType: "database",
			credentials: {
				database: "dev",
				databaseUser: "u",
			},
			rcloneCommand: `rclone cat ':s3:bucket/dump.sql.gz' | gunzip`,
		});
	}
	return getRestoreCommand({
		appName: "my-app",
		type,
		restoreType: "database",
		credentials: {
			database: "dev",
			databaseUser: "u",
			databasePassword: "p",
		},
		rcloneCommand: `rclone cat ':s3:bucket/dump.sql.gz' | gunzip`,
	});
};

describe("database restore exit status", () => {
	for (const type of ["mysql", "mariadb", "postgres"] as const) {
		it(`${type} restore fails when the backup download fails`, () => {
			expect(() => run(build(type), true)).toThrow();
		});

		it(`${type} restore succeeds when the backup downloads`, () => {
			expect(() => run(build(type), false)).not.toThrow();
		});
	}
});

describe("database restore shell", () => {
	// Each restore makes exactly one call, so clearing keeps one engine's assertion from being
	// satisfied by the other engine's call.
	beforeEach(() => {
		exec.execAsync.mockClear();
	});

	const destination = {
		bucket: "bucket",
		accessKey: "key",
		secretAccessKey: "secret",
		region: "us-east-1",
		endpoint: "https://s3.example.com",
		provider: "AWS",
		additionalFlags: [],
	};
	const backupInput = {
		databaseName: "dev",
		backupFile: "app-dump.sql.gz",
	};

	it("runs mysql restore in bash so pipefail applies", async () => {
		await restoreMySqlBackup(
			{
				appName: "my-app",
				databaseRootPassword: "pw",
				serverId: null,
			} as any,
			destination as any,
			backupInput as any,
			() => {},
		);
		expect(exec.execAsync).toHaveBeenCalledWith(expect.any(String), {
			shell: "/bin/bash",
		});
	});

	it("runs mariadb restore in bash so pipefail applies", async () => {
		await restoreMariadbBackup(
			{
				appName: "my-app",
				databaseUser: "u",
				databasePassword: "pw",
				serverId: null,
			} as any,
			destination as any,
			backupInput as any,
			() => {},
		);
		expect(exec.execAsync).toHaveBeenCalledWith(expect.any(String), {
			shell: "/bin/bash",
		});
	});

	it("runs postgres restore in bash so pipefail applies", async () => {
		await restorePostgresBackup(
			{
				appName: "my-app",
				databaseUser: "u",
				serverId: null,
			} as any,
			destination as any,
			backupInput as any,
			() => {},
		);
		expect(exec.execAsync).toHaveBeenCalledWith(expect.any(String), {
			shell: "/bin/bash",
		});
	});

	it("runs mongo restore in bash so pipefail applies", async () => {
		await restoreMongoBackup(
			{
				appName: "my-app",
				databaseUser: "u",
				databasePassword: "pw",
				serverId: null,
			} as any,
			destination as any,
			backupInput as any,
			() => {},
		);
		expect(exec.execAsync).toHaveBeenCalledWith(expect.any(String), {
			shell: "/bin/bash",
		});
	});
});
