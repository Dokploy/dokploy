import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	execAsync: vi.fn(),
	reloginAllRegistries: vi.fn(),
}));

vi.mock("@dokploy/server/constants", () => ({
	IS_CLOUD: false,
	paths: () => ({ BASE_PATH: "/etc/dokploy" }),
}));

vi.mock("@dokploy/server/services/registry", () => ({
	reloginAllRegistries: mocks.reloginAllRegistries,
}));

vi.mock("@dokploy/server/utils/process/execAsync", () => ({
	execAsync: mocks.execAsync,
}));

import { restoreWebServerBackup } from "@dokploy/server/utils/restore/web-server";

const destination = {
	bucket: "bucket",
	accessKey: "key",
	secretAccessKey: "secret",
	region: "us-east-1",
	endpoint: "https://s3.example.com",
	provider: "AWS",
	encryptionEnabled: false,
	encryptionKey: null,
	additionalFlags: [],
} as never;

const isDestructive = (command: string) =>
	command.startsWith('rm -rf "/etc/dokploy/"') ||
	command.includes("DROP DATABASE");

const runRestore = async (respond: (command: string) => string) => {
	const commands: string[] = [];
	mocks.execAsync.mockImplementation(async (command: string) => {
		commands.push(command);
		return { stdout: respond(command), stderr: "" };
	});
	const outcome = await restoreWebServerBackup(
		destination,
		"some-other-archive.zip",
		() => {},
	).then(
		() => "restored",
		() => "rejected",
	);
	return { commands, outcome };
};

describe("web-server restore validates before it wipes", () => {
	beforeEach(() => {
		mocks.execAsync.mockReset();
	});

	it("does not wipe BASE_PATH when the archive has no database dump", async () => {
		const { commands, outcome } = await runRestore((command) =>
			command.startsWith("docker ps") ? "abc123\n" : "",
		);

		expect(outcome).toBe("rejected");
		expect(commands.filter(isDestructive)).toEqual([]);
	});

	it("does not wipe BASE_PATH when the dokploy postgres container is not running", async () => {
		const { commands, outcome } = await runRestore((command) => {
			if (command.startsWith("ls ") && command.includes("database.sql"))
				return "/tmp/x/database.sql\n";
			if (command.includes("filesystem"))
				return "drwxr-xr-x 2 root root 4096 Jan 1 00:00 /tmp/x/filesystem\n";
			return "";
		});

		expect(outcome).toBe("rejected");
		expect(commands.some((command) => command.startsWith("docker ps"))).toBe(
			true,
		);
		expect(commands.filter(isDestructive)).toEqual([]);
	});

	it("does not wipe BASE_PATH when the database dump is not a valid backup", async () => {
		const { commands, outcome } = await runRestore((command) => {
			if (command.startsWith("docker ps")) return "abc123\n";
			if (command.startsWith("ls ") && command.includes("database.sql"))
				return "/tmp/x/database.sql\n";
			if (command.includes("filesystem"))
				return "drwxr-xr-x 2 root root 4096 Jan 1 00:00 /tmp/x/filesystem\n";
			if (command.includes("pg_restore --list"))
				throw new Error(
					"pg_restore: error: input file does not appear to be a valid archive",
				);
			return "";
		});

		expect(outcome).toBe("rejected");
		expect(commands.filter(isDestructive)).toEqual([]);
	});

	it("does not wipe BASE_PATH when the archive has no filesystem backup", async () => {
		const { commands, outcome } = await runRestore((command) => {
			if (command.startsWith("docker ps")) return "abc123\n";
			if (command.startsWith("ls ") && command.includes("database.sql"))
				return "/tmp/x/database.sql\n";
			return "";
		});

		expect(outcome).toBe("rejected");
		expect(commands.filter(isDestructive)).toEqual([]);
	});

	it("does not wipe BASE_PATH when filesystem is a file, not a directory", async () => {
		const { commands, outcome } = await runRestore((command) => {
			if (command.startsWith("docker ps")) return "abc123\n";
			if (command.startsWith("ls ") && command.includes("database.sql"))
				return "/tmp/x/database.sql\n";
			// A regular file has no entries, so the guard prints nothing.
			if (command.startsWith("find ") && command.includes("/filesystem"))
				return "";
			return "";
		});

		expect(outcome).toBe("rejected");
		expect(commands.filter(isDestructive)).toEqual([]);
	});

	it("still restores a valid archive (control case)", async () => {
		const { commands, outcome } = await runRestore((command) => {
			if (command.startsWith("docker ps")) return "abc123\n";
			if (command.startsWith("ls ") && command.includes("database.sql"))
				return "/tmp/x/database.sql\n";
			if (command.includes("filesystem"))
				return "drwxr-xr-x 2 root root 4096 Jan 1 00:00 /tmp/x/filesystem\n";
			return "";
		});

		expect(outcome).toBe("restored");
		expect(commands.filter(isDestructive)).toEqual([
			'rm -rf "/etc/dokploy/"*',
			expect.stringContaining("DROP DATABASE"),
		]);
	});
});
