import { execFileSync } from "node:child_process";
import {
	chmodSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { execAsync, execAsyncRemote } = vi.hoisted(() => ({
	execAsync: vi.fn(),
	execAsyncRemote: vi.fn(),
}));

vi.mock("@dokploy/server/utils/process/execAsync", () => ({
	execAsync,
	execAsyncRemote,
}));

import {
	type DockerCleanupConfig,
	defaultDockerCleanupConfig,
	dockerCleanupConfigSchema,
} from "@dokploy/server/db/schema/shared";
import { runDockerCleanup } from "@dokploy/server/utils/docker/utils";

let binDir: string;

// Fake `docker` that reports Traefik's running state and logs every other call.
const runWithFakeDocker = (script: string, traefikRunning = true) => {
	const log = path.join(binDir, "calls.log");
	writeFileSync(log, "");
	writeFileSync(
		path.join(binDir, "docker"),
		`#!/bin/sh
if [ "$1" = container ] && [ "$2" = inspect ]; then echo ${traefikRunning}; exit 0; fi
[ "$1" = node ] && exit 0
echo "$*" >> "${log}"
`,
	);
	writeFileSync(path.join(binDir, "ps"), "#!/bin/sh\n");
	chmodSync(path.join(binDir, "docker"), 0o755);
	chmodSync(path.join(binDir, "ps"), 0o755);
	execFileSync("sh", ["-c", script], {
		env: { ...process.env, PATH: `${binDir}:${process.env.PATH}` },
	});
	return readFileSync(log, "utf8").trim().split("\n").filter(Boolean);
};

const isDiskCheck = (command: string) => command.startsWith("df ");

const pruneScripts = (mock: typeof execAsync, argIndex = 0) =>
	mock.mock.calls
		.map((call) => call[argIndex] as string)
		.filter((command) => !isDiskCheck(command));

const withConfig = (
	overrides: Partial<DockerCleanupConfig>,
): DockerCleanupConfig => ({ ...defaultDockerCleanupConfig, ...overrides });

describe("dockerCleanupConfigSchema", () => {
	it("accepts the default config", () => {
		expect(
			dockerCleanupConfigSchema.safeParse(defaultDockerCleanupConfig).success,
		).toBe(true);
	});

	it.each([
		"*/15 * * * *",
		"0 */6 * * *",
		"0 3 * * 1-5",
		"30 0 3 * * *",
		"0 0 1,15 * *",
		"0 4 * jan-mar mon",
		"0 0 * * 7",
	])("accepts the cron expression %s", (cron) => {
		expect(
			dockerCleanupConfigSchema.safeParse(withConfig({ cron })).success,
		).toBe(true);
	});

	it.each([
		"",
		"every day",
		"* * * *",
		"0 0 * * * * *",
		"0 0 * * *; rm -rf /",
		"99 99 * * *",
		"0 24 * * *",
		"0 0 0 * *",
		"0 0 32 * *",
		"0 0 * 13 *",
		"0 0 * * 8",
		"*/0 * * * *",
		"60 0 0 * * *",
		"0 0 * foo *",
	])("rejects the cron expression %j", (cron) => {
		expect(
			dockerCleanupConfigSchema.safeParse(withConfig({ cron })).success,
		).toBe(false);
	});

	it("requires at least one scope", () => {
		expect(
			dockerCleanupConfigSchema.safeParse(withConfig({ scope: [] })).success,
		).toBe(false);
	});

	it.each([0, 100, 12.5])("rejects the disk threshold %s", (diskThreshold) => {
		expect(
			dockerCleanupConfigSchema.safeParse(withConfig({ diskThreshold }))
				.success,
		).toBe(false);
	});
});

describe("runDockerCleanup", () => {
	beforeEach(() => {
		execAsync.mockReset();
		execAsyncRemote.mockReset();
		execAsync.mockResolvedValue({ stdout: "", stderr: "" });
		execAsyncRemote.mockResolvedValue({ stdout: "", stderr: "" });
		binDir = mkdtempSync(path.join(tmpdir(), "fake-docker-"));
	});

	afterEach(() => {
		rmSync(binDir, { recursive: true, force: true });
	});

	it("keeps the previous daily cleanup scope by default", async () => {
		const result = await runDockerCleanup(defaultDockerCleanupConfig);

		expect(result).toEqual({
			status: "completed",
			diskUsage: null,
			failed: [],
		});
		const calls = pruneScripts(execAsync).flatMap((script) =>
			runWithFakeDocker(script),
		);
		expect(calls).toEqual([
			"container prune --force",
			"image prune --all --force",
			"builder prune --all --force",
			"network prune --force",
		]);
	});

	it("only prunes anonymous volumes when volumes are selected", async () => {
		await runDockerCleanup(withConfig({ scope: ["volumes"] }));

		const calls = pruneScripts(execAsync).flatMap((script) =>
			runWithFakeDocker(script),
		);
		expect(calls).toEqual(["volume prune --force"]);
	});

	it("leaves networks alone while Traefik is stopped", async () => {
		await runDockerCleanup(withConfig({ scope: ["networks", "images"] }));

		const calls = pruneScripts(execAsync).flatMap((script) =>
			runWithFakeDocker(script, false),
		);
		expect(calls).toEqual(["image prune --all --force"]);
	});

	it("skips the prune when disk usage is below the threshold", async () => {
		execAsync.mockResolvedValueOnce({ stdout: "42\n", stderr: "" });

		const result = await runDockerCleanup(withConfig({ diskThreshold: 80 }));

		expect(result).toEqual({ status: "skipped", diskUsage: 42 });
		expect(execAsync).toHaveBeenCalledTimes(1);
		expect(execAsync.mock.calls[0]?.[0]).toMatch(/^df -P \//);
	});

	it("prunes when disk usage reaches the threshold", async () => {
		execAsync.mockResolvedValueOnce({ stdout: "80\n", stderr: "" });

		const result = await runDockerCleanup(
			withConfig({ diskThreshold: 80, scope: ["images"] }),
		);

		expect(result).toEqual({ status: "completed", diskUsage: 80, failed: [] });
		expect(pruneScripts(execAsync)).toHaveLength(1);
	});

	it("checks disk usage and prunes on the remote server", async () => {
		execAsyncRemote.mockResolvedValueOnce({ stdout: "95\n", stderr: "" });

		await runDockerCleanup(
			withConfig({ diskThreshold: 90, scope: ["buildCache"] }),
			"srv-1",
		);

		expect(execAsync).not.toHaveBeenCalled();
		expect(execAsyncRemote).toHaveBeenCalledTimes(2);
		expect(
			execAsyncRemote.mock.calls.every(([serverId]) => serverId === "srv-1"),
		).toBe(true);
		const calls = pruneScripts(execAsyncRemote, 1).flatMap((script) =>
			runWithFakeDocker(script),
		);
		expect(calls).toEqual(["builder prune --all --force"]);
	});

	it("fails instead of pruning when disk usage can't be read", async () => {
		execAsync.mockResolvedValueOnce({ stdout: "", stderr: "" });

		await expect(
			runDockerCleanup(withConfig({ diskThreshold: 80 })),
		).rejects.toThrow("Unexpected df output");
		expect(execAsync).toHaveBeenCalledTimes(1);
	});

	it("keeps going and reports the scopes that failed", async () => {
		const consoleError = vi
			.spyOn(console, "error")
			.mockImplementation(() => undefined);
		execAsync
			.mockRejectedValueOnce(new Error("boom"))
			.mockResolvedValue({ stdout: "", stderr: "" });

		const result = await runDockerCleanup(
			withConfig({ scope: ["containers", "images"] }),
		);

		expect(result).toEqual({
			status: "completed",
			diskUsage: null,
			failed: ["containers"],
		});
		expect(execAsync).toHaveBeenCalledTimes(2);
		consoleError.mockRestore();
	});
});
