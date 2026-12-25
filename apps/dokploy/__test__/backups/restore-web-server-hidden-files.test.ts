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

const commands = () =>
	mocks.execAsync.mock.calls.map(([command]) => String(command));

describe("web server restore with hidden files", () => {
	beforeEach(() => {
		mocks.execAsync.mockReset();
		mocks.execAsync.mockImplementation(async (command: string) => {
			if (command.includes("ls -ld") && command.includes("/filesystem")) {
				return {
					stdout: "drwxr-xr-x 2 root root 4096 Jan 1 00:00 filesystem\n",
					stderr: "",
				};
			}
			if (command.includes("ls ") && command.includes("/database.sql")) {
				return { stdout: "/tmp/dokploy-restore-1/database.sql\n", stderr: "" };
			}
			if (command.includes("docker ps")) {
				return { stdout: "postgres-container\n", stderr: "" };
			}
			return { stdout: "", stderr: "" };
		});
	});

	it("copies the filesystem contents with a trailing dot so dotfiles are kept", async () => {
		await restoreWebServerBackup(
			destination as never,
			"webserver-backup.zip",
			() => {},
		);

		const allCommands = commands();
		const copyCommand = allCommands.find((command) =>
			command.startsWith("cp -rp "),
		);

		expect(copyCommand).toBeDefined();
		expect(copyCommand).toContain('/filesystem/."');
		expect(copyCommand).not.toContain('/filesystem/"*');
	});

	it("cleans the install directory in a way that also removes dotfiles", async () => {
		await restoreWebServerBackup(
			destination as never,
			"webserver-backup.zip",
			() => {},
		);

		const allCommands = commands();
		const cleanCommand = allCommands.find((command) =>
			command.includes("-mindepth 1 -maxdepth 1"),
		);

		expect(cleanCommand).toBeDefined();
		expect(cleanCommand).toContain("-exec rm -rf {} +");
		// A glob would leave .env and friends behind.
		expect(
			allCommands.some(
				(command) => command.includes('rm -rf "/') && command.includes('"*'),
			),
		).toBe(false);

		const copyIndex = allCommands.findIndex((command) =>
			command.startsWith("cp -rp "),
		);
		expect(allCommands.indexOf(cleanCommand as string)).toBeLessThan(copyIndex);
	});
});
