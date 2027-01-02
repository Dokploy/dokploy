import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	commands: [] as string[],
	logDir: "",
	failDump: false,
}));

vi.mock("@dokploy/server/constants", async (importOriginal) => ({
	...(await importOriginal<typeof import("@dokploy/server/constants")>()),
	IS_CLOUD: false,
	paths: () => ({ BASE_PATH: "/etc/dokploy" }),
}));

vi.mock("@dokploy/server/services/deployment", () => ({
	createDeploymentBackup: async ({ backupId }: { backupId: string }) => ({
		deploymentId: backupId,
		logPath: join(mocks.logDir, `${backupId}.log`),
	}),
	updateDeploymentStatus: vi.fn(),
}));

vi.mock("@dokploy/server/services/destination", () => ({
	findDestinationById: async () => ({
		bucket: "bucket",
		accessKey: "ak",
		secretAccessKey: "sk",
		region: "us-east-1",
		endpoint: "http://s3.local",
		provider: "AWS",
	}),
}));

vi.mock("@dokploy/server/utils/notifications/dokploy-backup", () => ({
	sendDokployBackupNotifications: vi.fn(),
}));

vi.mock("@dokploy/server/utils/process/execAsync", () => ({
	execAsync: vi.fn(async (command: string) => {
		mocks.commands.push(command);
		if (mocks.failDump && command.includes("pg_dump")) {
			throw new Error("pg_dump failed");
		}
		return {
			stdout: command.startsWith("docker ps") ? "postgres-container\n" : "",
			stderr: "",
		};
	}),
}));

import { runWebServerBackup } from "@dokploy/server/utils/backups/web-server";

mocks.logDir = mkdtempSync(join(tmpdir(), "web-server-backup-"));
afterAll(() => rmSync(mocks.logDir, { recursive: true, force: true }));

const backup = (backupId: string) =>
	({
		backupId,
		destinationId: "dest-1",
		prefix: "/",
		databaseType: "web-server",
		appName: "web-server",
	}) as never;

describe("web-server backup", () => {
	it("dumps each run to its own file inside the postgres container", async () => {
		await Promise.all([
			runWebServerBackup(backup("backup-1")),
			runWebServerBackup(backup("backup-2")),
		]);

		const dumpPaths = mocks.commands
			.filter((c) => c.includes("pg_dump"))
			.map((c) => c.split(" -f ")[1]);
		expect(dumpPaths).toHaveLength(2);
		expect(new Set(dumpPaths).size).toBe(2);

		for (const dumpPath of dumpPaths) {
			expect(
				mocks.commands.some((c) =>
					c.startsWith(`docker cp postgres-container:${dumpPath} `),
				),
			).toBe(true);
			expect(mocks.commands.some((c) => c.endsWith(`rm -f ${dumpPath}`))).toBe(
				true,
			);
		}
	});

	it("removes the dump from the container when pg_dump fails", async () => {
		mocks.commands = [];
		mocks.failDump = true;

		await expect(runWebServerBackup(backup("backup-3"))).rejects.toThrow(
			"pg_dump failed",
		);

		const dumpPath = mocks.commands
			.find((c) => c.includes("pg_dump"))
			?.split(" -f ")[1];
		expect(dumpPath).toBeDefined();
		expect(mocks.commands.some((c) => c.endsWith(`rm -f ${dumpPath}`))).toBe(
			true,
		);
	});
});
