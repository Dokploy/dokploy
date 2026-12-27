import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Command = { serverId: string | null; command: string };
type Task = { NodeID: string; Status: Record<string, unknown> };
type Host = {
	nodeId?: string;
	/** Containers running on this host, by swarm service name. */
	containers?: Record<string, string>;
	tasks?: Task[];
};

const state = vi.hoisted(() => ({
	schedule: {} as Record<string, unknown>,
	hosts: {} as Record<string, Host>,
	orgServers: [] as string[],
	logPath: "",
	execs: [] as { serverId: string; command: string }[],
	pipes: [] as { source: Command; target: Command }[],
	pipeError: null as Error | null,
	statuses: [] as string[],
	lookups: [] as string[],
	isCloud: false,
}));

const LOCAL = "local";
const APP = "app-web-abc123";

vi.mock("@dokploy/server/constants", async (importOriginal) => ({
	...(await importOriginal<Record<string, unknown>>()),
	get IS_CLOUD() {
		return state.isCloud;
	},
}));

vi.mock("@dokploy/server/services/deployment", async (importOriginal) => ({
	...(await importOriginal<Record<string, unknown>>()),
	createDeploymentSchedule: vi.fn(async () => ({
		deploymentId: "deployment-1",
		logPath: state.logPath,
	})),
	updateDeploymentStatus: vi.fn(async (_id: string, status: string) => {
		state.statuses.push(status);
	}),
	writeDeploymentErrorLog: vi.fn(),
}));

vi.mock("@dokploy/server/services/schedule", async (importOriginal) => ({
	...(await importOriginal<Record<string, unknown>>()),
	findScheduleById: vi.fn(async () => state.schedule),
}));

vi.mock("@dokploy/server/utils/servers/remote-docker", () => ({
	getRemoteDocker: vi.fn(async (serverId?: string | null) => {
		const host = state.hosts[serverId || LOCAL];
		if (!host) throw new Error(`cannot connect to ${serverId}`);
		return {
			listContainers: async ({ filters }: { filters: string }) => {
				const [label] = JSON.parse(filters).label as string[];
				const id = host.containers?.[label?.split("=")[1] ?? ""];
				return id ? [{ Id: id }] : [];
			},
			listTasks: async ({ filters }: { filters: string }) => {
				if (!host.tasks) throw new Error("This node is not a swarm manager");
				expect(JSON.parse(filters)).toEqual({
					service: [APP],
					"desired-state": ["running"],
				});
				return host.tasks;
			},
			info: async () => ({ Swarm: { NodeID: host.nodeId ?? "" } }),
			getNode: (id: string) => ({
				inspect: async () => ({ Description: { Hostname: `host-${id}` } }),
			}),
		};
	}),
}));

vi.mock("@dokploy/server/utils/process/execAsync", async (importOriginal) => ({
	...(await importOriginal<Record<string, unknown>>()),
	execAsyncRemote: vi.fn(async (serverId: string, command: string) => {
		state.lookups.push(command);
		const host = state.hosts[serverId];
		if (!host) throw new Error(`cannot connect to ${serverId}`);
		return { stdout: `${host.nodeId ?? ""}\n`, stderr: "" };
	}),
}));

vi.mock("@dokploy/server/utils/process/remoteStream", () => ({
	pipeBetweenServers: vi.fn(
		async (pipe: { source: Command; target: Command }) => {
			state.pipes.push(pipe);
			if (state.pipeError) throw state.pipeError;
		},
	),
}));

vi.mock("@dokploy/server/utils/process/spawnAsync", () => ({
	spawnAsync: vi.fn(
		async (_cmd: string, args: string[], onData?: (data: string) => void) => {
			state.execs.push({ serverId: LOCAL, command: args.join(" ") });
			onData?.("hello from the manager\n");
		},
	),
}));

const { db } = await import("@dokploy/server/db");
const { writeDeploymentErrorLog } = await import(
	"@dokploy/server/services/deployment"
);
const { runCommand } = await import("@dokploy/server/utils/schedules/utils");

const running = (nodeId: string, containerId: string): Task => ({
	NodeID: nodeId,
	Status: {
		State: "running",
		ContainerStatus: { ContainerID: containerId },
	},
});

const service = (serverId: string | null = null) => ({
	name: "web",
	appName: APP,
	serverId,
	environment: { project: { organizationId: "org-a" } },
});

const schedule = (
	type: string,
	target: Record<string, unknown> = service(),
) => ({
	scheduleId: "schedule-1",
	scheduleType: type,
	[`${type}Id`]: "service-1",
	[type]: target,
	command: "echo hello",
	shellType: "sh",
});

let dir = "";
const expectLog = (text: string) =>
	vi.waitFor(async () =>
		expect(await readFile(state.logPath, "utf8")).toContain(text),
	);

beforeEach(async () => {
	dir = await mkdtemp(path.join(tmpdir(), "dokploy-schedule-"));
	state.logPath = path.join(dir, "run.log");
	state.schedule = schedule("application");
	state.hosts = {
		[LOCAL]: { nodeId: "node-1", tasks: [running("node-2", "worker-ctr")] },
		"server-2": { nodeId: "node-2" },
		"server-3": { nodeId: "node-3" },
	};
	state.orgServers = ["server-3", "server-2"];
	state.execs = [];
	state.pipes = [];
	state.pipeError = null;
	state.statuses = [];
	state.lookups = [];
	state.isCloud = false;
	vi.mocked(writeDeploymentErrorLog).mockClear();
	vi.mocked(db.query.server.findMany).mockImplementation((async () =>
		state.orgServers.map((serverId) => ({ serverId }))) as never);
});

afterEach(async () => {
	await rm(dir, { recursive: true, force: true });
});

describe("schedules whose swarm task runs on another node", () => {
	it.each(["application", "postgres", "redis"])(
		"runs the command on the worker for a %s schedule",
		async (type) => {
			state.schedule = schedule(type);

			const result = await runCommand("schedule-1");

			expect(result.status).toBe("done");
			expect(state.statuses).toEqual(["done"]);
			expect(state.pipes).toHaveLength(1);
			expect(state.pipes[0]?.source.serverId).toBe("server-2");
			expect(state.pipes[0]?.source.command).toContain(
				"docker exec worker-ctr sh -c 'echo hello'",
			);
			// Errors reach the log, and a failing command fails the run.
			expect(state.pipes[0]?.source.command).toMatch(/exit 1\b.*} 2>&1$/s);
			expect(state.pipes[0]?.target.serverId).toBeNull();
			expect(state.pipes[0]?.target.command).toMatch(/^cat >> .*run\.log/);
		},
	);

	it("keeps the log on the service's own server", async () => {
		state.hosts["server-1"] = state.hosts[LOCAL] as Host;
		state.orgServers.push("server-1");
		state.schedule = schedule("application", service("server-1"));

		await runCommand("schedule-1");

		expect(state.pipes).toHaveLength(1);
		expect(state.pipes[0]?.source.serverId).toBe("server-2");
		expect(state.pipes[0]?.target.serverId).toBe("server-1");
	});

	it("only considers active servers of the service's organization", async () => {
		await runCommand("schedule-1");

		const [query] = vi.mocked(db.query.server.findMany).mock.lastCall ?? [];
		const { sql, params } = new PgDialect().sqlToQuery(query?.where as SQL);
		expect(sql).toContain('"organizationId" = $1');
		expect(params).toEqual(["org-a", "active"]);
	});

	it("keeps using the container on the service's own server when there is one", async () => {
		state.hosts[LOCAL] = {
			nodeId: "node-1",
			containers: { [APP]: "manager-ctr" },
			tasks: [
				running("node-1", "manager-ctr"),
				running("node-2", "worker-ctr"),
			],
		};

		await runCommand("schedule-1");

		expect(state.pipes).toHaveLength(0);
		expect(state.execs).toEqual([
			{ serverId: LOCAL, command: "exec manager-ctr sh -c echo hello" },
		]);
		await expectLog("✅ Command executed successfully");
	});

	it("runs the command once when several replicas are on workers", async () => {
		state.hosts[LOCAL] = {
			nodeId: "node-1",
			tasks: [running("node-2", "worker-ctr"), running("node-3", "other-ctr")],
		};

		await runCommand("schedule-1");

		expect(state.pipes).toHaveLength(1);
	});

	it("does not run the command again when it fails on the worker", async () => {
		state.pipeError = new Error("source exited with code 1");

		const result = await runCommand("schedule-1");

		expect(result.status).toBe("error");
		expect(state.statuses).toEqual(["error"]);
		expect(state.pipes).toHaveLength(1);
	});

	it("logs why the worker could not be used, on the service's own server", async () => {
		state.hosts["server-1"] = state.hosts[LOCAL] as Host;
		state.schedule = schedule("application", service("server-1"));
		state.pipeError = new Error("SSH connection error: connect ECONNREFUSED");

		const result = await runCommand("schedule-1");

		expect(result.status).toBe("error");
		expect(writeDeploymentErrorLog).toHaveBeenCalledExactlyOnceWith(
			expect.objectContaining({ logPath: state.logPath }),
			"server-1",
			state.pipeError,
		);
	});

	it("names the node when it is not a server of the organization", async () => {
		state.orgServers = ["server-3"];

		const result = await runCommand("schedule-1");

		expect(result.status).toBe("error");
		expect(state.pipes).toHaveLength(0);
		await expectLog("host-node-2");
	});

	it("still finds the worker when another server cannot be reached", async () => {
		state.orgServers = ["server-down", "server-2"];

		const result = await runCommand("schedule-1");

		expect(result.status).toBe("done");
		expect(state.pipes[0]?.source.serverId).toBe("server-2");
	});

	it("limits every lookup on the server itself, so a hung Docker cannot keep it open", async () => {
		await runCommand("schedule-1");

		expect(state.lookups).toHaveLength(2);
		for (const command of state.lookups) {
			expect(command).toMatch(/^timeout \d+ docker info /);
		}
	});

	it("does not search from the control plane in the cloud version", async () => {
		state.isCloud = true;

		const result = await runCommand("schedule-1");

		expect(result.status).toBe("error");
		expect(state.lookups).toHaveLength(0);
		expect(state.pipes).toHaveLength(0);
		await expectLog("make sure the service is running");
	});

	it("leaves compose schedules as they are", async () => {
		state.schedule = {
			...schedule("compose", { ...service(), composeType: "stack" }),
			serviceName: "web",
		};

		const result = await runCommand("schedule-1");

		expect(result.status).toBe("error");
		expect(state.pipes).toHaveLength(0);
		await expectLog("make sure the service is running");
	});

	it.each([
		["no task is running", { nodeId: "node-1", tasks: [] }],
		[
			"the only task is still starting",
			{
				nodeId: "node-1",
				tasks: [{ NodeID: "node-2", Status: { State: "starting" } }],
			},
		],
		["the server is not a swarm manager", { nodeId: "" }],
		[
			"the task has just started on the service's own server",
			{ nodeId: "node-1", tasks: [running("node-1", "manager-ctr")] },
		],
	])("keeps the current message when %s", async (_name, host) => {
		state.hosts[LOCAL] = host as Host;

		const result = await runCommand("schedule-1");

		expect(result.status).toBe("error");
		expect(state.pipes).toHaveLength(0);
		await expectLog("make sure the service is running");
	});
});
