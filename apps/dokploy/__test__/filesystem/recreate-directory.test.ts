import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	execAsyncRemote: vi.fn(),
}));

vi.mock("@dokploy/server/utils/process/execAsync", async (importOriginal) => {
	const actual =
		await importOriginal<
			typeof import("@dokploy/server/utils/process/execAsync")
		>();
	return {
		...actual,
		execAsyncRemote: mocks.execAsyncRemote,
	};
});

const { recreateDirectory, recreateDirectoryRemote } = await import(
	"@dokploy/server/utils/filesystem/directory"
);

describe("recreateDirectory", () => {
	let root: string;

	beforeEach(() => {
		root = fs.mkdtempSync(path.join(os.tmpdir(), "dokploy-recreate-dir-"));
	});

	afterEach(() => {
		fs.rmSync(root, { recursive: true, force: true });
	});

	it("leaves an empty directory behind, dropping previous content", async () => {
		const target = path.join(root, "code");
		fs.mkdirSync(target);
		fs.writeFileSync(path.join(target, "stale.ts"), "old code");

		await recreateDirectory(target);

		expect(fs.readdirSync(target)).toEqual([]);
	});

	// A drop deployment keeps uploading into the directory after this call, so
	// a failure here has to abort the deployment instead of leaving stale code.
	it("rejects when the directory cannot be recreated", async () => {
		const target = path.join(root, "not-a-directory");
		fs.writeFileSync(target, "a file where the code directory should be");

		await expect(recreateDirectory(target)).rejects.toThrow();
	});
});

describe("recreateDirectoryRemote", () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it("removes and recreates the directory in one checked command", async () => {
		mocks.execAsyncRemote.mockResolvedValue({ stdout: "", stderr: "" });

		await recreateDirectoryRemote(
			"/etc/dokploy/applications/app/code",
			"server-1",
		);

		expect(mocks.execAsyncRemote).toHaveBeenCalledWith(
			"server-1",
			"rm -rf /etc/dokploy/applications/app/code && mkdir -p /etc/dokploy/applications/app/code",
		);
	});

	// The caller keeps writing into this directory over SFTP afterwards. If the
	// clean-up failed, the deployment must fail instead of shipping leftovers.
	it("rejects when the remote command fails", async () => {
		mocks.execAsyncRemote.mockRejectedValue(new Error("SSH connection lost"));

		await expect(
			recreateDirectoryRemote("/etc/dokploy/applications/app/code", "server-1"),
		).rejects.toThrow("SSH connection lost");
	});
});
