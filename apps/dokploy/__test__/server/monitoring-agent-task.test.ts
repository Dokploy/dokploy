import { describe, expect, it, vi } from "vitest";

vi.mock("@dokploy/server/db", () => ({ db: {} }));
vi.mock("@dokploy/server/services/admin", () => ({ getDokployUrl: vi.fn() }));
vi.mock("@dokploy/server/services/server", () => ({
	findServerById: vi.fn(),
	updateServerById: vi.fn(),
}));
vi.mock("@dokploy/server/services/web-server-settings", () => ({
	getWebServerSettings: vi.fn(),
	updateWebServerSettings: vi.fn(),
}));

import { waitForAgentTask } from "@dokploy/server/setup/monitoring-setup";

type Docker = Parameters<typeof waitForAgentTask>[0];

const dockerReturning = (...polls: unknown[][]) => {
	const listTasks = vi.fn();
	for (const tasks of polls) listTasks.mockResolvedValueOnce(tasks);
	return { listTasks } as unknown as Docker & {
		listTasks: ReturnType<typeof vi.fn>;
	};
};

const options = { pollIntervalMs: 1, sleepFn: async () => undefined };

describe("waitForAgentTask", () => {
	it("resolves once a task of this deploy is running", async () => {
		const docker = dockerReturning(
			[{ Spec: { ForceUpdate: 3 }, Status: { State: "preparing" } }],
			[{ Spec: { ForceUpdate: 3 }, Status: { State: "running" } }],
		);

		await waitForAgentTask(docker, 3, options);

		expect(docker.listTasks).toHaveBeenCalledTimes(2);
	});

	it("reports why Swarm rejected the task", async () => {
		const docker = dockerReturning([
			{
				Spec: { ForceUpdate: 1 },
				Status: {
					State: "rejected",
					Err: 'invalid mount config for type "bind": bind source path does not exist: /etc/os-release',
				},
			},
		]);

		await expect(waitForAgentTask(docker, 1, options)).rejects.toThrow(
			"The monitoring agent could not start: invalid mount config",
		);
	});

	it("ignores tasks left over from a previous deploy", async () => {
		const docker = dockerReturning(
			[
				{ Spec: { ForceUpdate: 1 }, Status: { State: "rejected", Err: "old" } },
				{ Spec: { ForceUpdate: 2 }, Status: { State: "pending" } },
			],
			[{ Spec: { ForceUpdate: 2 }, Status: { State: "running" } }],
		);

		await waitForAgentTask(docker, 2, options);

		expect(docker.listTasks).toHaveBeenCalledTimes(2);
	});

	it("treats a task without ForceUpdate as the first deploy", async () => {
		const docker = dockerReturning([
			{ Spec: {}, Status: { State: "running" } },
		]);

		await waitForAgentTask(docker, 0, options);
	});

	it("fails with the last state when nothing starts in time", async () => {
		let now = 0;
		const docker = {
			listTasks: vi.fn().mockResolvedValue([
				{
					Spec: { ForceUpdate: 4 },
					Status: { State: "pending", Err: "no suitable node" },
				},
			]),
		} as unknown as Docker;

		await expect(
			waitForAgentTask(docker, 4, {
				timeoutMs: 3_000,
				pollIntervalMs: 1_000,
				sleepFn: async (ms) => {
					now += ms;
				},
				nowFn: () => now,
			}),
		).rejects.toThrow(
			"did not start within 3 seconds (last state: pending, no suitable node)",
		);
	});
});
