import { execPath } from "node:process";
import { registry } from "@dokploy/server/db/schema";
import { and, asc, eq, isNull } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	findMany: vi.fn(),
	execFile: vi.fn(),
}));

vi.mock("@dokploy/server/db", () => ({
	db: { query: { registry: { findMany: mocks.findMany } } },
}));
vi.mock("@dokploy/server/constants", () => ({ IS_CLOUD: false }));
vi.mock("@dokploy/server/utils/process/execAsync", () => ({
	execAsync: vi.fn(),
	execAsyncRemote: vi.fn(),
	execFileAsync: mocks.execFile,
}));

import { reloginAllRegistries } from "@dokploy/server/services/registry";

describe("reloginAllRegistries", () => {
	beforeEach(() => vi.clearAllMocks());

	it("logs in to each stored registry and tolerates failures", async () => {
		mocks.findMany.mockResolvedValue([
			{
				registryName: "a",
				registryUrl: "ghcr.io",
				username: "u1",
				password: "p1",
			},
			{ registryName: "b", registryUrl: "", username: "u2", password: "p2" },
		]);
		mocks.execFile
			.mockRejectedValueOnce(new Error("denied p1"))
			.mockResolvedValueOnce(undefined);
		const logs: string[] = [];
		const result = await reloginAllRegistries((l) => logs.push(l));
		expect(result).toEqual({ succeeded: 1, failed: 1 });
		expect(mocks.execFile).toHaveBeenCalledWith(
			"docker",
			["login", "ghcr.io", "--username", "u1", "--password-stdin"],
			{ input: "p1", timeoutMs: 30_000 },
		);
		expect(logs).toContain(
			"Warning: could not log in to registry a: denied ***",
		);
		expect(mocks.findMany).toHaveBeenCalledWith(
			expect.objectContaining({
				where: and(
					eq(registry.registryType, "cloud"),
					isNull(registry.serverId),
				),
				orderBy: [asc(registry.createdAt), asc(registry.registryId)],
			}),
		);
	});

	it("warns when a later successful login replaces an account on the same host", async () => {
		mocks.findMany.mockResolvedValue([
			{
				registryName: "first",
				registryUrl: "",
				username: "u1",
				password: "p1",
			},
			{
				registryName: "second",
				registryUrl: "docker.io",
				username: "u2",
				password: "p2",
			},
		]);
		mocks.execFile.mockResolvedValue(undefined);
		const emit = vi.fn();

		await expect(reloginAllRegistries(emit)).resolves.toEqual({
			succeeded: 2,
			failed: 0,
		});
		expect(emit).toHaveBeenCalledWith(
			'Warning: registries "first" and "second" share docker.io. Docker is now using "second" for that host.',
		);
	});

	it("keeps the previous login when a second account fails", async () => {
		mocks.findMany.mockResolvedValue([
			{
				registryName: "first",
				registryUrl: "ghcr.io",
				username: "u1",
				password: "p1",
			},
			{
				registryName: "second",
				registryUrl: "ghcr.io",
				username: "u2",
				password: "p2",
			},
		]);
		mocks.execFile
			.mockResolvedValueOnce(undefined)
			.mockRejectedValueOnce(new Error("Command timed out after 30000 ms"));
		const emit = vi.fn();

		await expect(reloginAllRegistries(emit)).resolves.toEqual({
			succeeded: 1,
			failed: 1,
		});
		expect(emit.mock.calls.map(([message]) => message)).toEqual([
			"Logged in to registry first",
			"Warning: could not log in to registry second: Command timed out after 30000 ms",
		]);
	});
});

it("terminates a stalled local process after the configured timeout", async () => {
	const { execFileAsync } = await vi.importActual<
		typeof import("@dokploy/server/utils/process/execAsync")
	>("@dokploy/server/utils/process/execAsync");

	await expect(
		execFileAsync(execPath, ["-e", "setInterval(() => {}, 1000)"], {
			timeoutMs: 100,
		}),
	).rejects.toThrow("Command timed out after 100 ms");
});
