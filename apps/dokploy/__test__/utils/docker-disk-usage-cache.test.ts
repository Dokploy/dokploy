import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { execFileAsync, execAsyncRemote } = vi.hoisted(() => ({
	execFileAsync: vi.fn(),
	execAsyncRemote: vi.fn(),
}));

vi.mock("@dokploy/server/utils/process/execAsync", () => ({
	execAsync: vi.fn(),
	execAsyncRemote,
	execFileAsync,
}));

import {
	clearDockerDiskUsageCache,
	DOCKER_DISK_USAGE_CACHE_TTL_MS,
	DOCKER_DISK_USAGE_TIMEOUT_MS,
	getDockerDiskUsage,
} from "@dokploy/server/utils/docker/utils";

const dfOutput = [
	'{"Type":"Images","TotalCount":"3","Active":"2","Size":"1.5GB","Reclaimable":"500MB (33%)"}',
	'{"Type":"Containers","TotalCount":"4","Active":"2","Size":"10MB","Reclaimable":"0B (0%)"}',
].join("\n");

const deferred = () => {
	let resolve!: (value: { stdout: string; stderr: string }) => void;
	const promise = new Promise<{ stdout: string; stderr: string }>((r) => {
		resolve = r;
	});
	return { promise, resolve };
};

beforeEach(() => {
	clearDockerDiskUsageCache();
	execFileAsync.mockReset();
	execAsyncRemote.mockReset();
});

afterEach(() => {
	vi.useRealTimers();
});

describe("getDockerDiskUsage", () => {
	it("parses docker system df output and passes a timeout", async () => {
		execFileAsync.mockResolvedValue({ stdout: dfOutput, stderr: "" });

		const items = await getDockerDiskUsage();

		expect(items).toEqual([
			{
				type: "Images",
				totalCount: 3,
				active: 2,
				size: "1.5GB",
				reclaimable: "500MB (33%)",
				sizeBytes: 1.5 * 1024 ** 3,
			},
			{
				type: "Containers",
				totalCount: 4,
				active: 2,
				size: "10MB",
				reclaimable: "0B (0%)",
				sizeBytes: 10 * 1024 ** 2,
			},
		]);
		// Runs docker without a shell, so the timeout kills docker itself.
		expect(execFileAsync).toHaveBeenCalledWith(
			"docker",
			["system", "df", "--format", "{{json .}}"],
			{ timeoutMs: DOCKER_DISK_USAGE_TIMEOUT_MS },
		);
	});

	it("runs one scan for callers that arrive while it is running", async () => {
		const scan = deferred();
		execFileAsync.mockReturnValue(scan.promise);

		const first = getDockerDiskUsage();
		const second = getDockerDiskUsage();
		const forced = getDockerDiskUsage(undefined, { force: true });
		scan.resolve({ stdout: dfOutput, stderr: "" });

		const results = await Promise.all([first, second, forced]);
		expect(execFileAsync).toHaveBeenCalledTimes(1);
		expect(results[1]).toBe(results[0]);
		expect(results[2]).toBe(results[0]);
	});

	it("serves cached results until the TTL expires", async () => {
		vi.useFakeTimers();
		execFileAsync.mockResolvedValue({ stdout: dfOutput, stderr: "" });

		await getDockerDiskUsage();
		await getDockerDiskUsage();
		expect(execFileAsync).toHaveBeenCalledTimes(1);

		vi.advanceTimersByTime(DOCKER_DISK_USAGE_CACHE_TTL_MS + 1);
		await getDockerDiskUsage();
		expect(execFileAsync).toHaveBeenCalledTimes(2);
	});

	it("rescans when forced or after the cache is cleared", async () => {
		execFileAsync.mockResolvedValue({ stdout: dfOutput, stderr: "" });

		await getDockerDiskUsage();
		await getDockerDiskUsage(undefined, { force: true });
		expect(execFileAsync).toHaveBeenCalledTimes(2);

		clearDockerDiskUsageCache();
		await getDockerDiskUsage();
		expect(execFileAsync).toHaveBeenCalledTimes(3);
	});

	it("does not cache failures", async () => {
		execFileAsync.mockRejectedValueOnce(new Error("daemon unavailable"));
		await expect(getDockerDiskUsage()).rejects.toThrow("daemon unavailable");

		execFileAsync.mockResolvedValue({ stdout: dfOutput, stderr: "" });
		await expect(getDockerDiskUsage()).resolves.toHaveLength(2);
		expect(execFileAsync).toHaveBeenCalledTimes(2);
	});

	it("caches each remote server separately", async () => {
		execFileAsync.mockResolvedValue({ stdout: dfOutput, stderr: "" });
		execAsyncRemote.mockResolvedValue({ stdout: dfOutput, stderr: "" });

		await getDockerDiskUsage();
		await getDockerDiskUsage("server-a");
		await getDockerDiskUsage("server-b");
		await getDockerDiskUsage("server-a");

		expect(execFileAsync).toHaveBeenCalledTimes(1);
		expect(execAsyncRemote).toHaveBeenCalledTimes(2);

		clearDockerDiskUsageCache("server-a");
		await getDockerDiskUsage("server-a");
		await getDockerDiskUsage("server-b");
		expect(execAsyncRemote).toHaveBeenCalledTimes(3);
	});

	it("gives up on a remote scan that does not answer", async () => {
		vi.useFakeTimers();
		execAsyncRemote.mockReturnValue(new Promise(() => {}));

		const result = getDockerDiskUsage("server-a");
		const assertion = expect(result).rejects.toThrow(
			`docker system df timed out after ${DOCKER_DISK_USAGE_TIMEOUT_MS} ms`,
		);
		await vi.advanceTimersByTimeAsync(DOCKER_DISK_USAGE_TIMEOUT_MS);
		await assertion;

		// The failed scan is not cached and no longer blocks new callers.
		execAsyncRemote.mockResolvedValue({ stdout: dfOutput, stderr: "" });
		await expect(getDockerDiskUsage("server-a")).resolves.toHaveLength(2);
	});
});
