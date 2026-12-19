import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	it,
	vi,
} from "vitest";

const mocks = vi.hoisted(() => ({
	execAsync: vi.fn(),
}));

vi.mock("@dokploy/server/utils/process/execAsync", async (importOriginal) => ({
	...(await importOriginal<object>()),
	execAsync: mocks.execAsync,
	execAsyncRemote: vi.fn(),
}));

// Keep the tests from creating a real temporary directory on every restore.
vi.mock("node:fs/promises", async (importOriginal) => ({
	...(await importOriginal<object>()),
	mkdtemp: vi.fn(async () => "/tmp/dokploy-restore-test"),
}));

import { quote } from "shell-quote";
import { restoreWebServerBackup } from "@dokploy/server/utils/restore/web-server";

const destination = {
	destinationId: "dest-1",
	bucket: "backups",
	accessKey: "key",
	secretAccessKey: "secret",
	region: "us-east-1",
	endpoint: "https://s3.example.com",
	provider: "Other",
	additionalFlags: [],
};

const commands = () =>
	mocks.execAsync.mock.calls.map(([command]) => String(command));

const isGuardCommand = (command: string) =>
	command.includes("find") && command.includes("/filesystem");

// The archive checks run before the guard, so every case reports a dump that is
// present and lets the mocked filesystem lookup decide the outcome.
const respond = (command: string, filesystem: string) => {
	if (command.includes("database.sql")) {
		return "/tmp/dokploy-restore-test/database.sql\n";
	}
	if (isGuardCommand(command)) {
		return filesystem;
	}
	if (command.startsWith("docker ps")) {
		return "abc123\n";
	}
	return "";
};

describe("web server restore", () => {
	beforeEach(() => {
		mocks.execAsync.mockReset();
	});

	it("does not wipe the install directory when the archive has no filesystem", async () => {
		mocks.execAsync.mockImplementation(async (command: string) => ({
			stdout: respond(String(command), ""),
			stderr: "",
		}));

		await expect(
			restoreWebServerBackup(
				destination as never,
				"webserver-backup.zip",
				() => {},
			),
		).rejects.toThrow("Backup does not contain a filesystem directory");

		// The install directory wipe is quoted; the temp dir cleanup is not.
		expect(commands().some((command) => command.startsWith('rm -rf "'))).toBe(
			false,
		);
	});

	it("does not wipe the install directory when filesystem has no entries", async () => {
		mocks.execAsync.mockImplementation(async (command: string) => ({
			stdout: respond(String(command), ""),
			stderr: "",
		}));

		await expect(
			restoreWebServerBackup(
				destination as never,
				"webserver-backup.zip",
				() => {},
			),
		).rejects.toThrow("Backup does not contain a filesystem directory");

		expect(commands().some((command) => command.startsWith('rm -rf "'))).toBe(
			false,
		);
	});

	it("clears the install directory only after the archive filesystem is found", async () => {
		mocks.execAsync.mockImplementation(async (command: string) => ({
			stdout: respond(
				String(command),
				"/tmp/dokploy-restore-test/filesystem/etc\n",
			),
			stderr: "",
		}));

		await restoreWebServerBackup(
			destination as never,
			"webserver-backup.zip",
			() => {},
		).catch(() => {});

		const allCommands = commands();
		const guardIndex = allCommands.findIndex(isGuardCommand);
		const wipeIndex = allCommands.findIndex((command) =>
			command.startsWith('rm -rf "'),
		);

		expect(guardIndex).toBeGreaterThan(-1);
		expect(wipeIndex).toBeGreaterThan(guardIndex);
	});
});

describe("the filesystem guard command", () => {
	let dir: string;

	beforeAll(() => {
		dir = mkdtempSync(path.join(tmpdir(), "dokploy-guard-"));
		mkdirSync(path.join(dir, "empty"));
		mkdirSync(path.join(dir, "full"));
		writeFileSync(path.join(dir, "full", "etc"), "");
		writeFileSync(path.join(dir, "file"), "");
	});

	afterAll(() => {
		rmSync(dir, { recursive: true, force: true });
	});

	const guardFindsAnEntry = (target: string) => {
		const command = `find ${quote([target])} -mindepth 1 -maxdepth 1 -print -quit 2>/dev/null || true`;
		return (
			execFileSync("bash", ["-c", command], { encoding: "utf8" }).trim()
				.length > 0
		);
	};

	it("rejects a missing filesystem directory", () => {
		expect(guardFindsAnEntry(path.join(dir, "missing"))).toBe(false);
	});

	it("rejects a filesystem entry that is a regular file", () => {
		expect(guardFindsAnEntry(path.join(dir, "file"))).toBe(false);
	});

	it("rejects an empty filesystem directory", () => {
		expect(guardFindsAnEntry(path.join(dir, "empty"))).toBe(false);
	});

	it("accepts a filesystem directory with entries", () => {
		expect(guardFindsAnEntry(path.join(dir, "full"))).toBe(true);
	});
});
