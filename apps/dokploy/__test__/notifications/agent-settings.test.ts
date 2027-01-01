import {
	defaultAgentConfig,
	server,
	webServerSettings,
} from "@dokploy/server/db/schema";
import { deployAgent } from "@dokploy/server/setup/monitoring-setup";
import { expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	transaction: vi.fn(),
	read: vi.fn(),
	docker: vi.fn(),
}));

vi.mock("@dokploy/server/db", () => ({
	db: { transaction: mocks.transaction },
}));
vi.mock("@dokploy/server/services/server", () => ({
	findServerById: mocks.read,
}));
vi.mock("@dokploy/server/services/web-server-settings", () => ({
	getWebServerSettings: mocks.read,
}));
vi.mock("@dokploy/server/utils/servers/remote-docker", () => ({
	getRemoteDocker: mocks.docker,
}));

it.each([null, "remote"])(
	"merges settings with the locked alert state for server %s",
	async (serverId) => {
		const table = serverId ? server : webServerSettings;
		const config = {
			...defaultAgentConfig,
			token: "test",
			thresholds: { cpu: 80, memory: 80, disk: 80 },
		};
		const snapshot = (active: string[]) => ({
			id: "local",
			agentConfig: { ...config, thresholds: { ...config.thresholds, active } },
		});
		mocks.read.mockResolvedValue(snapshot(["cpu", "disk"]));
		// CPU recovered and memory crossed its limit before the settings writer got the lock.
		const lock = vi.fn().mockResolvedValue([snapshot(["memory", "disk"])]);
		const save = vi.fn(() => ({ where: vi.fn() }));
		const from = vi.fn(() => ({ where: () => ({ for: lock }) }));
		const update = vi.fn(() => ({ set: save }));
		mocks.transaction.mockImplementationOnce((run) =>
			run({ select: () => ({ from }), update }),
		);
		mocks.docker.mockRejectedValueOnce(new Error("stop before redeploy"));

		const settings = {
			...config,
			thresholds: { ...config.thresholds, disk: 0, cpu: 75 },
		};
		await expect(deployAgent(serverId, settings)).rejects.toThrow(
			"stop before redeploy",
		);

		expect(from).toHaveBeenCalledWith(table);
		expect(lock).toHaveBeenCalledWith("update");
		expect(update).toHaveBeenCalledWith(table);
		expect(save).toHaveBeenCalledWith(
			expect.objectContaining({
				agentConfig: {
					...settings,
					thresholds: { ...settings.thresholds, active: ["memory"] },
				},
			}),
		);
	},
);
