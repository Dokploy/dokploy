import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	findApplicationById: vi.fn(),
	findServers: vi.fn(),
	getRemoteDocker: vi.fn(),
}));

vi.mock("@dokploy/server/services/application", () => ({
	findApplicationById: mocks.findApplicationById,
}));

vi.mock("@dokploy/server/utils/servers/remote-docker", () => ({
	getRemoteDocker: mocks.getRemoteDocker,
}));

vi.mock("@dokploy/server/db", () => ({
	db: {
		query: {
			server: {
				findMany: mocks.findServers,
			},
		},
	},
	eq: vi.fn((left, right) => ({ left, right })),
}));

vi.mock("@dokploy/server/db/schema/server", () => ({
	server: { organizationId: "organizationId" },
}));

import {
	getApplicationGpuAssignments,
	parseGpuUuidsFromEnv,
} from "@dokploy/server/services/gpu-assignments";

const nodes = [
	{
		ID: "node-1",
		Description: { Hostname: "gpu-host-1" },
	},
	{
		ID: "node-2",
		Description: { Hostname: "gpu-host-2" },
	},
];

describe("parseGpuUuidsFromEnv", () => {
	it("returns no UUIDs when the assignment environment variable is absent", () => {
		expect(parseGpuUuidsFromEnv(undefined)).toEqual([]);
		expect(parseGpuUuidsFromEnv(["PATH=/usr/bin"])).toEqual([]);
		expect(parseGpuUuidsFromEnv(["DOCKER_RESOURCE_GPU="])).toEqual([]);
	});

	it("parses, splits, and deduplicates assigned GPU UUIDs", () => {
		expect(
			parseGpuUuidsFromEnv([
				"PATH=/usr/bin",
				"DOCKER_RESOURCE_GPU=GPU-aaaa1111, GPU-bbbb2222 GPU-aaaa1111",
			]),
		).toEqual(["GPU-aaaa1111", "GPU-bbbb2222"]);
	});

	it("ignores legacy numeric count-mode allocations", () => {
		expect(parseGpuUuidsFromEnv(["DOCKER_RESOURCE_GPU=1"])).toEqual([]);
	});

	it("accepts MIG instance UUIDs", () => {
		expect(
			parseGpuUuidsFromEnv([
				"DOCKER_RESOURCE_GPU=MIG-GPU-aaaa1111-0000-0000-0000-000000000001/1/2",
			]),
		).toEqual(["MIG-GPU-aaaa1111-0000-0000-0000-000000000001/1/2"]);
	});
});

describe("getApplicationGpuAssignments", () => {
	beforeEach(() => {
		mocks.findApplicationById.mockReset();
		mocks.findServers.mockReset();
		mocks.getRemoteDocker.mockReset();
	});

	it("skips Docker queries when the application does not reserve GPUs", async () => {
		mocks.findApplicationById.mockResolvedValue({
			appName: "gpu-app",
			serverId: "server-1",
			gpuCount: 0,
		});

		await expect(getApplicationGpuAssignments("app-1")).resolves.toEqual({
			gpuCount: 0,
			tasks: [],
		});
		expect(mocks.getRemoteDocker).not.toHaveBeenCalled();
	});

	it("reports per-replica nodes, states, and assigned GPU UUIDs", async () => {
		mocks.findApplicationById.mockResolvedValue({
			appName: "gpu-app",
			serverId: "server-1",
			gpuCount: 2,
		});
		const listTasks = vi.fn(async () => [
			{
				ID: "task-2",
				Slot: 2,
				NodeID: "node-2",
				Status: { State: "pending" },
			},
			{
				ID: "task-1",
				Slot: 1,
				NodeID: "node-1",
				Status: {
					State: "running",
					ContainerStatus: { ContainerID: "container-1" },
				},
			},
		]);
		const inspect = vi.fn(async () => ({
			Config: {
				Env: [
					"PATH=/usr/bin",
					"DOCKER_RESOURCE_GPU=GPU-aaaa1111-0000-0000-0000-000000000001",
				],
			},
		}));
		const getContainer = vi.fn(() => ({ inspect }));
		mocks.getRemoteDocker.mockResolvedValue({
			listTasks,
			listNodes: vi.fn(async () => nodes),
			getContainer,
		});

		await expect(getApplicationGpuAssignments("app-1")).resolves.toEqual({
			gpuCount: 2,
			tasks: [
				{
					taskId: "task-1",
					slot: 1,
					node: "gpu-host-1",
					state: "running",
					containerId: "container-1",
					gpuUuids: ["GPU-aaaa1111-0000-0000-0000-000000000001"],
				},
				{
					taskId: "task-2",
					slot: 2,
					node: "gpu-host-2",
					state: "pending",
					containerId: null,
					gpuUuids: [],
				},
			],
		});
		expect(listTasks).toHaveBeenCalledWith({
			filters: JSON.stringify({
				service: ["gpu-app"],
				"desired-state": ["running"],
			}),
		});
		expect(getContainer).toHaveBeenCalledTimes(1);
		expect(getContainer).toHaveBeenCalledWith("container-1");
	});

	it("keeps other replicas visible when one container inspection fails", async () => {
		mocks.findApplicationById.mockResolvedValue({
			appName: "gpu-app",
			serverId: "server-1",
			gpuCount: 2,
		});
		const getContainer = vi.fn((containerId: string) => ({
			inspect:
				containerId === "container-bad"
					? vi.fn(async () => {
							throw new Error("container disappeared");
						})
					: vi.fn(async () => ({
							Config: {
								Env: ["DOCKER_RESOURCE_GPU=GPU-bbbb2222"],
							},
						})),
		}));
		mocks.getRemoteDocker.mockResolvedValue({
			listTasks: vi.fn(async () => [
				{
					ID: "task-1",
					Slot: 1,
					NodeID: "node-1",
					Status: {
						State: "running",
						ContainerStatus: { ContainerID: "container-bad" },
					},
				},
				{
					ID: "task-2",
					Slot: 2,
					NodeID: "node-2",
					Status: {
						State: "running",
						ContainerStatus: { ContainerID: "container-good" },
					},
				},
			]),
			listNodes: vi.fn(async () => nodes),
			getContainer,
		});

		const result = await getApplicationGpuAssignments("app-1");
		expect(result.tasks).toEqual([
			{
				taskId: "task-1",
				slot: 1,
				node: "gpu-host-1",
				state: "running",
				containerId: "container-bad",
				gpuUuids: [],
				error: "container disappeared",
			},
			{
				taskId: "task-2",
				slot: 2,
				node: "gpu-host-2",
				state: "running",
				containerId: "container-good",
				gpuUuids: ["GPU-bbbb2222"],
			},
		]);
	});

	it("inspects containers on worker nodes through the matching server", async () => {
		mocks.findApplicationById.mockResolvedValue({
			appName: "gpu-app",
			serverId: "server-1",
			gpuCount: 1,
			environment: { project: { organizationId: "org-1" } },
		});
		mocks.findServers.mockResolvedValue([
			{
				serverId: "server-1",
				ipAddress: "10.0.0.1",
				name: "manager",
			},
			{
				serverId: "server-2",
				ipAddress: "10.0.0.2",
				name: "gpu-host-2",
			},
		]);
		const managerContainer = vi.fn(() => ({
			inspect: vi.fn(async () => {
				throw new Error("No such container");
			}),
		}));
		const workerContainer = vi.fn(() => ({
			inspect: vi.fn(async () => ({
				Config: {
					Env: ["DOCKER_RESOURCE_GPU=GPU-worker"],
				},
			})),
		}));
		mocks.getRemoteDocker.mockImplementation(async (serverId?: string) =>
			serverId === "server-2"
				? {
						listTasks: vi.fn(),
						listNodes: vi.fn(),
						getContainer: workerContainer,
					}
				: {
						listTasks: vi.fn(async () => [
							{
								ID: "task-worker",
								Slot: 1,
								NodeID: "node-2",
								Status: {
									State: "running",
									ContainerStatus: { ContainerID: "container-worker" },
								},
							},
						]),
						listNodes: vi.fn(async () => [
							{
								ID: "node-2",
								Status: { Addr: "10.0.0.2" },
								Description: { Hostname: "gpu-host-2" },
							},
						]),
						getContainer: managerContainer,
					},
		);

		await expect(getApplicationGpuAssignments("app-1")).resolves.toEqual({
			gpuCount: 1,
			tasks: [
				{
					taskId: "task-worker",
					slot: 1,
					node: "gpu-host-2",
					state: "running",
					containerId: "container-worker",
					gpuUuids: ["GPU-worker"],
				},
			],
		});
		expect(mocks.getRemoteDocker).toHaveBeenCalledWith("server-2");
		expect(managerContainer).toHaveBeenCalledWith("container-worker");
		expect(workerContainer).toHaveBeenCalledWith("container-worker");
	});

	it("matches workers by Docker node identity when advertised and SSH addresses differ", async () => {
		mocks.findApplicationById.mockResolvedValue({
			appName: "gpu-app",
			serverId: "server-1",
			gpuCount: 1,
			environment: { project: { organizationId: "org-1" } },
		});
		mocks.findServers.mockResolvedValue([
			{
				serverId: "server-1",
				ipAddress: "10.0.0.1",
				name: "manager",
			},
			{
				serverId: "server-2",
				ipAddress: "203.0.113.10",
				name: "worker-display-name",
			},
		]);
		const info = vi.fn(async () => ({
			Swarm: { NodeID: "node-worker-identity" },
		}));
		const managerContainer = vi.fn(() => ({
			inspect: vi.fn(async () => {
				throw new Error("No such container");
			}),
		}));
		const workerContainer = vi.fn(() => ({
			inspect: vi.fn(async () => ({
				Config: {
					Env: ["DOCKER_RESOURCE_GPU=GPU-worker"],
				},
			})),
		}));
		mocks.getRemoteDocker.mockImplementation(async (serverId?: string) =>
			serverId === "server-2"
				? {
						info,
						getContainer: workerContainer,
					}
				: {
						listTasks: vi.fn(async () => [
							{
								ID: "task-worker",
								Slot: 1,
								NodeID: "node-worker-identity",
								Status: {
									State: "running",
									ContainerStatus: { ContainerID: "container-worker" },
								},
							},
						]),
						listNodes: vi.fn(async () => [
							{
								ID: "node-worker-identity",
								Status: { Addr: "172.16.0.5" },
								Description: { Hostname: "internal-worker" },
							},
						]),
						getContainer: managerContainer,
					},
		);

		await expect(getApplicationGpuAssignments("app-1")).resolves.toEqual({
			gpuCount: 1,
			tasks: [
				{
					taskId: "task-worker",
					slot: 1,
					node: "internal-worker",
					state: "running",
					containerId: "container-worker",
					gpuUuids: ["GPU-worker"],
				},
			],
		});
		expect(info).toHaveBeenCalledTimes(1);
		expect(workerContainer).toHaveBeenCalledWith("container-worker");
	});

	it("returns a task error instead of throwing when Swarm task lookup fails", async () => {
		mocks.findApplicationById.mockResolvedValue({
			appName: "gpu-app",
			serverId: "server-1",
			gpuCount: 1,
		});
		mocks.getRemoteDocker.mockResolvedValue({
			listTasks: vi.fn(async () => {
				throw new Error("This node is not a swarm manager");
			}),
			listNodes: vi.fn(async () => []),
			getContainer: vi.fn(),
		});

		await expect(getApplicationGpuAssignments("app-1")).resolves.toEqual({
			gpuCount: 1,
			tasks: [],
			error: "This node is not a swarm manager",
		});
	});
});
