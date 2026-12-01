import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	execAsync: vi.fn(),
}));

vi.mock("@dokploy/server/utils/process/execAsync", async (importOriginal) => ({
	...(await importOriginal<object>()),
	execAsync: mocks.execAsync,
	execAsyncRemote: vi.fn(),
}));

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

const commands = () => mocks.execAsync.mock.calls.map(([command]) => String(command));

describe("web server restore", () => {
	beforeEach(() => {
		mocks.execAsync.mockReset();
	});

	it("does not wipe the install directory when the archive has no filesystem", async () => {
		mocks.execAsync.mockImplementation(async (command: string) => {
			if (command.includes("ls -d") && command.includes("/filesystem")) {
				return { stdout: "", stderr: "" };
			}
			return { stdout: "", stderr: "" };
		});

		await expect(
			restoreWebServerBackup(destination as never, "webserver-backup.zip", () => {}),
		).rejects.toThrow("Backup does not contain a filesystem directory");

		// The install directory wipe is quoted; the temp dir cleanup is not.
		expect(commands().some((command) => command.startsWith('rm -rf "'))).toBe(false);
	});

	it("clears the install directory only after the archive filesystem is found", async () => {
		mocks.execAsync.mockImplementation(async (command: string) => {
			if (command.includes("ls -d") && command.includes("/filesystem")) {
				return { stdout: "/tmp/dokploy-restore-1/filesystem\n", stderr: "" };
			}
			return { stdout: "", stderr: "" };
		});

		await expect(
			restoreWebServerBackup(destination as never, "webserver-backup.zip", () => {}),
		).rejects.toThrow("Database file not found after extraction");

		const allCommands = commands();
		const guardIndex = allCommands.findIndex(
			(command) => command.includes("ls -d") && command.includes("/filesystem"),
		);
		const wipeIndex = allCommands.findIndex((command) => command.startsWith('rm -rf "'));

		expect(guardIndex).toBeGreaterThan(-1);
		expect(wipeIndex).toBeGreaterThan(guardIndex);
	});
});
