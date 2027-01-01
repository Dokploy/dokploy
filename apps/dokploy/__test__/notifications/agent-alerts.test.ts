import {
	type AgentConfig,
	type AgentHostMetrics,
	agentConfigSchema,
	defaultAgentConfig,
} from "@dokploy/server/db/schema";
import {
	checkAgentAlerts,
	evaluateAgentAlerts,
} from "@dokploy/server/services/agent-alerts";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	rows: vi.fn(),
	server: vi.fn(),
	member: vi.fn(),
	settings: vi.fn(),
	channels: vi.fn(),
	send: vi.fn(),
	claim: vi.fn(),
}));

vi.mock("@dokploy/server/db", () => ({
	db: {
		query: {
			agentMetrics: { findMany: mocks.rows },
			server: { findFirst: mocks.server },
			member: { findFirst: mocks.member },
		},
		update: () => ({
			set: () => ({ where: () => ({ returning: mocks.claim }) }),
		}),
	},
}));
vi.mock("@dokploy/server/services/admin", () => ({
	getInstanceOwnerId: vi.fn(),
}));
vi.mock("@dokploy/server/services/web-server-settings", () => ({
	getWebServerSettings: mocks.settings,
}));
vi.mock("@dokploy/server/utils/notifications/server-threshold", () => ({
	getServerThresholdNotifications: mocks.channels,
	sendServerThresholdNotifications: mocks.send,
}));

const now = new Date("2026-01-01T10:00:00Z");
const config: AgentConfig = {
	...defaultAgentConfig,
	token: "test",
	thresholds: { cpu: 80, memory: 80, disk: 80 },
};
const host: AgentHostMetrics = {
	cpu: 90,
	load: [0, 0, 0],
	memUsed: 9,
	memTotal: 10,
	swapUsed: 0,
	swapTotal: 0,
	diskUsed: 9 * 2 ** 30,
	diskTotal: 10 * 2 ** 30,
	diskRead: 0,
	diskWrite: 0,
	netRx: 0,
	netTx: 0,
	uptime: 1,
};
function samples(
	values: Partial<AgentHostMetrics> = {},
	seconds = [0, 60, 120, 180, 240],
) {
	return seconds.map((age) => ({
		host: { ...host, ...values },
		createdAt: new Date(now.getTime() - age * 1000),
	}));
}

describe("agent resource thresholds", () => {
	it("accepts existing configs, validates the window and strips internal alert state", () => {
		const parse = (thresholds: object) =>
			agentConfigSchema.safeParse({ ...config, thresholds });
		const old = defaultAgentConfig.thresholds;
		expect(parse({ ...old, active: ["cpu"] }).data?.thresholds).toEqual(old);
		expect(parse({ ...old, disk: 101 }).success).toBe(false);
		for (const windowMinutes of [0, 1.5, 31]) {
			expect(parse({ ...old, windowMinutes }).success).toBe(false);
		}
	});

	it("alerts once for each resource, then resolves them independently", () => {
		const result = evaluateAgentAlerts(config, samples(), now);
		expect(result?.active).toEqual(["cpu", "memory", "disk"]);
		expect(result?.changes[2]).toMatchObject({
			Type: "Disk",
			Value: 90,
			Resolved: false,
			Message: expect.stringContaining("1.00 GiB free"),
		});
		const ongoing = {
			...config,
			thresholds: { ...config.thresholds, active: result?.active },
		};
		expect(evaluateAgentAlerts(ongoing, samples(), now)).toBeUndefined();
		const recovered = evaluateAgentAlerts(
			ongoing,
			samples({ cpu: 80, diskTotal: 0, memTotal: 0 }),
			now,
		);
		expect(recovered?.changes).toEqual([
			expect.objectContaining({ Type: "CPU", Resolved: true }),
		]);
		expect(recovered?.active).toEqual(["memory", "disk"]);
	});

	it("averages the configured number of reports and ignores disabled resources", () => {
		const short = {
			...config,
			interval: 30,
			thresholds: { cpu: 80, memory: 0, windowMinutes: 1 },
		};
		const rows = samples({ cpu: 100 }, [0, 30]);
		rows[1]!.host.cpu = 60;
		expect(evaluateAgentAlerts(short, rows, now)).toBeUndefined();
		rows[1]!.host.cpu = 62;
		expect(evaluateAgentAlerts(short, rows, now)?.changes).toEqual([
			expect.objectContaining({ Type: "CPU", Value: 81 }),
		]);
	});

	it("skips incomplete, stale, gapped or duplicate samples", () => {
		for (const ages of [
			[0, 60],
			[100, 160, 220, 280, 340],
			[0, 60, 180, 240, 300],
			[0, 0, 60, 120, 180],
		]) {
			expect(
				evaluateAgentAlerts(config, samples({}, ages), now),
			).toBeUndefined();
		}
	});
});

describe("agent alert delivery", () => {
	beforeEach(() => {
		vi.resetAllMocks();
		mocks.rows.mockResolvedValue(samples());
		mocks.server.mockResolvedValue({
			organizationId: "remote-org",
			name: "worker",
		});
		mocks.settings.mockResolvedValue({ id: "local", instanceOwnerId: "owner" });
		mocks.channels.mockResolvedValue(["destination"]);
		mocks.claim.mockResolvedValue([{ id: "worker" }]);
	});

	it("does no metrics queries when monitoring or thresholds are disabled", async () => {
		await checkAgentAlerts(null, { ...config, token: "" }, now);
		await checkAgentAlerts(
			null,
			{ ...config, thresholds: defaultAgentConfig.thresholds },
			now,
		);
		expect(mocks.rows).not.toHaveBeenCalled();
	});

	it("uses only the server's organization and only sends after winning the transition", async () => {
		mocks.claim.mockResolvedValueOnce([]);
		await checkAgentAlerts("remote", config, now);
		expect(mocks.send).not.toHaveBeenCalled();
		await checkAgentAlerts("remote", config, now);
		expect(mocks.channels).toHaveBeenCalledWith("remote-org");
		expect(mocks.member).not.toHaveBeenCalled();
		expect(mocks.send).toHaveBeenCalledTimes(3);
		expect(mocks.send).toHaveBeenCalledWith(
			["destination"],
			expect.objectContaining({ ServerName: "worker" }),
		);
	});

	it("skips unowned local instances and waits for an enabled channel", async () => {
		await checkAgentAlerts(null, config, now);
		expect(mocks.channels).not.toHaveBeenCalled();
		mocks.member.mockResolvedValue({ organizationId: "local-org" });
		mocks.channels.mockResolvedValueOnce([]);
		await checkAgentAlerts(null, config, now);
		expect(mocks.claim).not.toHaveBeenCalled();
		await checkAgentAlerts(null, config, now);
		expect(mocks.channels).toHaveBeenCalledWith("local-org");
		expect(mocks.send).toHaveBeenCalledWith(
			["destination"],
			expect.objectContaining({ ServerName: "Dokploy" }),
		);
	});
});
