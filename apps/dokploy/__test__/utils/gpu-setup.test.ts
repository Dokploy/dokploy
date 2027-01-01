import { apiUpdateApplication } from "@dokploy/server/db/schema/application";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { execAsync, execAsyncRemote, sleep } = vi.hoisted(() => ({
	execAsync: vi.fn(),
	execAsyncRemote: vi.fn(),
	sleep: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@dokploy/server/utils/process/execAsync", () => ({
	execAsync,
	execAsyncRemote,
	sleep,
}));

import {
	applyGpuGenericResources,
	buildContainerHostCommand,
	buildGpuGenericResources,
	buildRootShellCommand,
	buildToolkitInstallScript,
	buildToolkitUpdateScript,
	checkGPUContainerToolkitUpdate,
	checkGPUStatus,
	createDaemonConfig,
	getEligibleSwarmGpuCapacity,
	hasNvidiaSwarmResource,
	installGPUContainerToolkit,
	isValidGPUConfigBackupDirectory,
	listGPUConfigBackups,
	mergeDaemonConfig,
	parseCudaVersion,
	parseDaemonConfig,
	parseNvidiaDriverVersion,
	parseNvidiaGpuDevices,
	parseNvidiaGpuInfo,
	parseToolkitInstallSupport,
	parseToolkitUpdateProbe,
	resolveGpuSchedulingMode,
	restoreGPUSupport,
	serializeDaemonConfig,
	setupGPUSupport,
	updateGPUContainerToolkit,
	updateSwarmResourceConfig,
	validateDaemonConfig,
} from "@dokploy/server/utils/gpu-setup";

const GPU_UUID_RESOURCES = [
	{ NamedResourceSpec: { Kind: "GPU", Value: "GPU-aaaa1111" } },
	{ NamedResourceSpec: { Kind: "GPU", Value: "GPU-bbbb2222" } },
];

const GPU_DAEMON_JSON = serializeDaemonConfig({
	runtimes: {
		runc: { path: "runc" },
		nvidia: {
			path: "nvidia-container-runtime",
			runtimeArgs: [],
		},
	},
	"data-root": "/data/docker",
	"default-runtime": "nvidia",
	"node-generic-resources": ["ssd=1", "GPU=GPU-aaaa1111", "GPU=GPU-bbbb2222"],
});

const mockRemoteGpuCommands = (
	swarmResources: unknown[] = GPU_UUID_RESOURCES,
) => {
	execAsyncRemote.mockImplementation(
		async (_serverId: string, command: string) => {
			if (command === "true") return { stdout: "", stderr: "" };
			if (command.includes("--query-gpu=driver_version")) {
				return { stdout: "580.196.07\n580.196.07\n", stderr: "" };
			}
			if (
				command.includes("--query-gpu=gpu_name") &&
				command.includes("| wc -l")
			) {
				return { stdout: "2\n", stderr: "" };
			}
			if (command.includes("command -v nvidia-container-runtime")) {
				return { stdout: "yes\n", stderr: "" };
			}
			if (command.includes("{{json .Runtimes}}")) {
				return {
					stdout: `${JSON.stringify({
						nvidia: { path: "nvidia-container-runtime" },
						runc: { path: "runc" },
					})}\n`,
					stderr: "",
				};
			}
			if (command.includes("{{.DefaultRuntime}}")) {
				return { stdout: "nvidia\n", stderr: "" };
			}
			if (
				command.includes("docker node inspect self") &&
				command.includes("Spec.Labels")
			) {
				return { stdout: '{"gpu":"true"}\n', stderr: "" };
			}
			if (command.includes("docker node inspect self")) {
				return {
					stdout: `${JSON.stringify(swarmResources)}\n`,
					stderr: "",
				};
			}
			if (command.includes("docker node update --label-add gpu=true")) {
				return { stdout: "", stderr: "" };
			}
			if (command.includes("{{.Swarm.NodeID}}")) {
				return { stdout: "node-1\n", stderr: "" };
			}
			if (
				command.includes(
					"--query-gpu=index,uuid,gpu_name,memory.total,utilization.gpu,memory.used",
				)
			) {
				return {
					stdout:
						"0, GPU-aaaa1111, Tesla P100-PCIE-16GB, 16384 MiB, 5 %, 512 MiB\n1, GPU-bbbb2222, Tesla P100-PCIE-16GB, 16384 MiB, 0 %, 0 MiB\n",
					stderr: "",
				};
			}
			if (command.includes("nvidia-smi -q | grep")) {
				return { stdout: "        CUDA Version : 12.6\n", stderr: "" };
			}
			if (command.includes("PM=") && command.includes("/etc/os-release")) {
				return {
					stdout: "ID=ubuntu\nID_LIKE=debian\nVERSION_ID=24.04\nPM=apt-get\n",
					stderr: "",
				};
			}
			throw new Error(`Unexpected remote command: ${command}`);
		},
	);
};

describe("GPU status parsing", () => {
	beforeEach(() => {
		execAsync.mockReset();
		execAsyncRemote.mockReset();
		sleep.mockClear();
	});

	it("uses the first GPU for multi-GPU driver and hardware info", () => {
		expect(parseNvidiaDriverVersion("580.196.07\n580.196.07\n")).toBe(
			"580.196.07",
		);
		expect(
			parseNvidiaGpuInfo(
				"Tesla P100-PCIE-16GB, 16384 MiB\nTesla P100-PCIE-16GB, 16384 MiB\n",
			),
		).toEqual({
			gpuModel: "Tesla P100-PCIE-16GB",
			memoryInfo: "16384 MiB",
		});
		expect(parseCudaVersion("    CUDA Version : 12.6\n")).toBe("12.6");
	});

	it("reports multi-GPU status cleanly", async () => {
		mockRemoteGpuCommands();
		const status = await checkGPUStatus("server-1");
		expect(status).toMatchObject({
			driverInstalled: true,
			driverVersion: "580.196.07",
			gpuModel: "Tesla P100-PCIE-16GB",
			memoryInfo: "16384 MiB",
			availableGPUs: 2,
			runtimeInstalled: true,
			runtimeConfigured: true,
			cudaSupport: true,
			cudaVersion: "12.6",
			swarmEnabled: true,
			gpuResources: 2,
			gpuSchedulingMode: "uuid",
			toolkitInstall: {
				supported: true,
				packageManager: "apt",
				distro: "ubuntu 24.04",
			},
			errors: [],
		});
		expect(status.gpus).toEqual([
			{
				index: 0,
				uuid: "GPU-aaaa1111",
				model: "Tesla P100-PCIE-16GB",
				memory: "16384 MiB",
				utilization: "5 %",
				memoryUsed: "512 MiB",
			},
			{
				index: 1,
				uuid: "GPU-bbbb2222",
				model: "Tesla P100-PCIE-16GB",
				memory: "16384 MiB",
				utilization: "0 %",
				memoryUsed: "0 MiB",
			},
		]);
	});

	it("recognizes legacy count-based Swarm variants", async () => {
		mockRemoteGpuCommands([
			{ DiscreteResourceSpec: { Kind: "GPU", Value: 2 } },
		]);
		const status = await checkGPUStatus("server-1");
		expect(status.gpuSchedulingMode).toBe("count");
		expect(status.gpuResources).toBe(2);
		expect(status.swarmEnabled).toBe(true);
	});

	it("detects manually configured lowercase count resources", async () => {
		mockRemoteGpuCommands([
			{ DiscreteResourceSpec: { Kind: "gpu", Value: 1 } },
		]);
		const status = await checkGPUStatus("server-1");
		expect(status.gpuSchedulingMode).toBe("count");
		expect(status.gpuResources).toBe(1);
		expect(status.swarmEnabled).toBe(true);
	});

	it("detects manual named UUID resources alongside legacy count entries", async () => {
		mockRemoteGpuCommands([
			{ NamedResourceSpec: { Kind: "gpu", Value: "GPU-aaaa1111" } },
			{ NamedResourceSpec: { Kind: "GPU", Value: "GPU-bbbb2222" } },
			{ DiscreteResourceSpec: { Kind: "gpu", Value: 1 } },
		]);
		const status = await checkGPUStatus("server-1");
		expect(status.gpuSchedulingMode).toBe("uuid");
		expect(status.gpuResources).toBe(2);
		expect(status.swarmEnabled).toBe(true);
	});

	it("parses per-GPU device details", () => {
		expect(
			parseNvidiaGpuDevices(
				"0, GPU-1, Tesla P100-PCIE-16GB, 16384 MiB, 12 %, 1024 MiB\n1, GPU-2, Tesla P100-PCIE-16GB, 16384 MiB\n",
			),
		).toEqual([
			{
				index: 0,
				uuid: "GPU-1",
				model: "Tesla P100-PCIE-16GB",
				memory: "16384 MiB",
				utilization: "12 %",
				memoryUsed: "1024 MiB",
			},
			{
				index: 1,
				uuid: "GPU-2",
				model: "Tesla P100-PCIE-16GB",
				memory: "16384 MiB",
			},
		]);
		expect(parseNvidiaGpuDevices("")).toEqual([]);
	});

	it("surfaces unexpected probe errors without failing the whole check", async () => {
		execAsyncRemote.mockImplementation(
			async (_serverId: string, command: string) => {
				if (command === "true") return { stdout: "", stderr: "" };
				if (command.includes("nvidia-smi")) {
					throw new Error("sh: 1: nvidia-smi: not found");
				}
				if (command.includes("command -v nvidia-container-runtime")) {
					return { stdout: "no\n", stderr: "" };
				}
				if (command.includes("{{json .Runtimes}}")) {
					throw new Error("Cannot connect to the Docker daemon");
				}
				if (command.includes("{{.DefaultRuntime}}")) {
					return { stdout: "runc\n", stderr: "" };
				}
				if (command.includes("docker node inspect self")) {
					return { stdout: "null\n", stderr: "" };
				}
				throw new Error(`Unexpected remote command: ${command}`);
			},
		);
		const status = await checkGPUStatus("server-1");
		expect(status.driverInstalled).toBe(false);
		expect(status.runtimeInstalled).toBe(false);
		expect(status.runtimeConfigured).toBe(false);
		expect(status.errors).toEqual([
			"NVIDIA container runtime: Cannot connect to the Docker daemon",
		]);
	});

	it("requires CUDA support before enabling GPU support", async () => {
		mockRemoteGpuCommands();
		const baseImplementation = execAsyncRemote.getMockImplementation()!;
		execAsyncRemote.mockImplementation(
			async (serverId: string, command: string) => {
				if (command.includes("nvidia-smi -q | grep")) {
					return { stdout: "", stderr: "" };
				}
				return baseImplementation(serverId, command);
			},
		);

		await expect(setupGPUSupport("server-1")).rejects.toThrow(
			"CUDA support not detected",
		);
	});

	it("propagates remote connectivity failures", async () => {
		execAsyncRemote.mockRejectedValueOnce(new Error("SSH connection error"));
		await expect(checkGPUStatus("server-1")).rejects.toThrow(
			"SSH connection error",
		);
	});
});

describe("daemon.json merging", () => {
	it("preserves unrelated Docker settings and non-GPU generic resources", () => {
		const existing = JSON.stringify({
			"data-root": "/data/docker",
			"registry-mirrors": ["https://mirror.example"],
			"log-driver": "local",
			runtimes: {
				runc: { path: "runc" },
			},
			"node-generic-resources": ["ssd=1", "GPU=1"],
		});
		const merged = mergeDaemonConfig(existing, createDaemonConfig(2));

		expect(merged).toEqual({
			"data-root": "/data/docker",
			"registry-mirrors": ["https://mirror.example"],
			"log-driver": "local",
			runtimes: {
				runc: { path: "runc" },
				nvidia: {
					path: "nvidia-container-runtime",
					runtimeArgs: [],
				},
			},
			"node-generic-resources": ["ssd=1", "GPU=2"],
			"default-runtime": "nvidia",
		});
	});

	it("advertises each detected GPU UUID in named-resource mode", () => {
		const gpus = parseNvidiaGpuDevices(
			"0, GPU-aaaa1111, Tesla P100-PCIE-16GB, 16384 MiB\n1, GPU-bbbb2222, Tesla P100-PCIE-16GB, 16384 MiB\n",
		);
		expect(resolveGpuSchedulingMode(gpus, 2)).toBe("uuid");
		expect(createDaemonConfig(2, gpus)["node-generic-resources"]).toEqual([
			"GPU=GPU-aaaa1111",
			"GPU=GPU-bbbb2222",
		]);
		expect(resolveGpuSchedulingMode([{ index: 0 }], 1)).toBe("count");
		expect(
			resolveGpuSchedulingMode(
				[
					{ index: 0, uuid: "GPU-same" },
					{ index: 1, uuid: "GPU-same" },
				],
				2,
			),
		).toBe("count");
	});

	it("replaces legacy GPU resources with UUID-based entries", () => {
		const existing = JSON.stringify({
			"node-generic-resources": ["ssd=1", "GPU=2", "GPU=GPU-old"],
		});
		const merged = mergeDaemonConfig(
			existing,
			createDaemonConfig(2, [
				{ index: 0, uuid: "GPU-aaaa1111" },
				{ index: 1, uuid: "GPU-bbbb2222" },
			]),
		);
		expect(merged["node-generic-resources"]).toEqual([
			"ssd=1",
			"GPU=GPU-aaaa1111",
			"GPU=GPU-bbbb2222",
		]);
	});

	it("treats a missing config as an empty object", () => {
		expect(parseDaemonConfig(undefined)).toEqual({});
		expect(serializeDaemonConfig(parseDaemonConfig("  \n"))).toBe("{}\n");
	});

	it("rejects malformed daemon configs instead of overwriting them", () => {
		expect(() => parseDaemonConfig("{not-json")).toThrow("is not valid JSON");
		expect(() => parseDaemonConfig("[]")).toThrow("must contain a JSON object");
		expect(() =>
			mergeDaemonConfig(
				JSON.stringify({ "node-generic-resources": "GPU=1" }),
				createDaemonConfig(1),
			),
		).toThrow('invalid "node-generic-resources"');
	});
});

describe("setupGPUSupport", () => {
	beforeEach(() => {
		execAsync.mockReset();
		execAsyncRemote.mockReset();
		sleep.mockClear();
	});

	it("does not rewrite configs or restart when setup is already applied", async () => {
		mockRemoteGpuCommands();
		const baseImplementation = execAsyncRemote.getMockImplementation()!;
		execAsyncRemote.mockImplementation(
			async (serverId: string, command: string) => {
				if (command.includes("__DOKPLOY_FILE_PRESENT__")) {
					if (command.includes("/etc/docker/daemon.json")) {
						return {
							stdout: `__DOKPLOY_FILE_PRESENT__\n${GPU_DAEMON_JSON}`,
							stderr: "",
						};
					}
					return {
						stdout: `__DOKPLOY_FILE_PRESENT__\nswarm-resource = "DOCKER_RESOURCE_GPU"\n`,
						stderr: "",
					};
				}
				return baseImplementation(serverId, command);
			},
		);

		const result = await setupGPUSupport("server-1");
		expect(result).toEqual({
			changed: false,
			restartScheduled: false,
			restartRequired: false,
			gpuSchedulingMode: "uuid",
		});
		const commands = execAsyncRemote.mock.calls.map(
			([, command]) => command as string,
		);
		expect(commands.some((command) => command.includes("systemctl"))).toBe(
			false,
		);
		expect(
			commands.some((command) =>
				command.includes("docker node update --label-add"),
			),
		).toBe(false);
	});

	it("restores a missing node label without restarting Docker", async () => {
		mockRemoteGpuCommands();
		const baseImplementation = execAsyncRemote.getMockImplementation()!;
		execAsyncRemote.mockImplementation(
			async (serverId: string, command: string) => {
				if (command.includes("__DOKPLOY_FILE_PRESENT__")) {
					if (command.includes("/etc/docker/daemon.json")) {
						return {
							stdout: `__DOKPLOY_FILE_PRESENT__\n${GPU_DAEMON_JSON}`,
							stderr: "",
						};
					}
					return {
						stdout: `__DOKPLOY_FILE_PRESENT__\nswarm-resource = "DOCKER_RESOURCE_GPU"\n`,
						stderr: "",
					};
				}
				if (command.includes("Spec.Labels")) {
					return { stdout: "{}\n", stderr: "" };
				}
				return baseImplementation(serverId, command);
			},
		);

		const result = await setupGPUSupport("server-1");
		expect(result).toEqual({
			changed: true,
			restartScheduled: false,
			restartRequired: false,
			gpuSchedulingMode: "uuid",
		});
		const commands = execAsyncRemote.mock.calls.map(
			([, command]) => command as string,
		);
		expect(
			commands.some((command) =>
				command.includes("docker node update --label-add gpu=true"),
			),
		).toBe(true);
		expect(commands.some((command) => command.includes("systemctl"))).toBe(
			false,
		);
	});

	it("validates the merged daemon config before touching host files", async () => {
		mockRemoteGpuCommands();
		const baseImplementation = execAsyncRemote.getMockImplementation()!;
		execAsyncRemote.mockImplementation(
			async (serverId: string, command: string) => {
				if (command.includes("__DOKPLOY_FILE_PRESENT__")) {
					return { stdout: "__DOKPLOY_FILE_MISSING__\n", stderr: "" };
				}
				if (command.includes("dockerd --validate")) {
					throw new Error("invalid JSON");
				}
				return baseImplementation(serverId, command);
			},
		);

		await expect(setupGPUSupport("server-1")).rejects.toThrow(
			"Docker rejected the merged /etc/docker/daemon.json",
		);
		const commands = execAsyncRemote.mock.calls.map(
			([, command]) => command as string,
		);
		expect(
			commands.some((command) => command.includes("dockerd --validate")),
		).toBe(true);
		expect(
			commands.some((command) => command.includes("/var/backups/dokploy")),
		).toBe(false);
	});
});

describe("GPU config validation, backups, and restore", () => {
	beforeEach(() => {
		execAsync.mockReset();
		execAsyncRemote.mockReset();
		sleep.mockClear();
	});

	it("surfaces dockerd validation failures", async () => {
		execAsyncRemote.mockRejectedValueOnce(new Error("configuration OK? no"));
		await expect(validateDaemonConfig("server-1", "{}")).rejects.toThrow(
			"Docker rejected the merged /etc/docker/daemon.json",
		);
	});

	it("accepts only generated backup directories", async () => {
		expect(
			isValidGPUConfigBackupDirectory(
				"/var/backups/dokploy/gpu-setup-2026-12-27T20-00-00-000Z",
			),
		).toBe(true);
		expect(isValidGPUConfigBackupDirectory("/etc/docker")).toBe(false);
		expect(
			isValidGPUConfigBackupDirectory("/var/backups/dokploy/gpu-setup-../etc"),
		).toBe(false);
		await expect(restoreGPUSupport("server-1", "/etc")).rejects.toThrow(
			"Invalid GPU configuration backup directory",
		);
	});

	it("lists only valid backup directories, newest first", async () => {
		execAsyncRemote.mockResolvedValueOnce({
			stdout:
				"/var/backups/dokploy/gpu-setup-2026-12-27T10-00-00-000Z\n/var/backups/dokploy/gpu-setup-2026-12-27T12-00-00-000Z\n/tmp/not-a-backup\n",
			stderr: "",
		});
		await expect(listGPUConfigBackups("server-1")).resolves.toEqual([
			"/var/backups/dokploy/gpu-setup-2026-12-27T12-00-00-000Z",
			"/var/backups/dokploy/gpu-setup-2026-12-27T10-00-00-000Z",
		]);
	});

	it("validates the backup daemon config before restoring files", async () => {
		const backupDirectory =
			"/var/backups/dokploy/gpu-setup-2026-12-27T20-00-00-000Z";
		mockRemoteGpuCommands();
		const baseImplementation = execAsyncRemote.getMockImplementation()!;
		execAsyncRemote.mockImplementation(
			async (serverId: string, command: string) => {
				if (command.includes("__DOKPLOY_FILE_PRESENT__")) {
					if (command.includes(`${backupDirectory}/daemon.json`)) {
						return {
							stdout: "__DOKPLOY_FILE_PRESENT__\n{}\n",
							stderr: "",
						};
					}
					if (command.includes(`${backupDirectory}/config.toml`)) {
						return {
							stdout: "__DOKPLOY_FILE_PRESENT__\n",
							stderr: "",
						};
					}
				}
				if (command.includes("dockerd --validate")) {
					throw new Error("invalid backing config");
				}
				return baseImplementation(serverId, command);
			},
		);

		await expect(
			restoreGPUSupport("server-1", backupDirectory),
		).rejects.toThrow("Docker rejected the merged /etc/docker/daemon.json");
		const commands = execAsyncRemote.mock.calls.map(
			([, command]) => command as string,
		);
		expect(commands.some((command) => command.includes(".dokploy-tmp"))).toBe(
			false,
		);
	});

	it("restores backed-up files and restarts Docker", async () => {
		const backupDirectory =
			"/var/backups/dokploy/gpu-setup-2026-12-27T20-00-00-000Z";
		mockRemoteGpuCommands();
		const baseImplementation = execAsyncRemote.getMockImplementation()!;
		execAsyncRemote.mockImplementation(
			async (serverId: string, command: string) => {
				if (command.includes("__DOKPLOY_FILE_PRESENT__")) {
					if (command.includes(`${backupDirectory}/daemon.json`)) {
						return {
							stdout: `__DOKPLOY_FILE_PRESENT__\n${GPU_DAEMON_JSON}`,
							stderr: "",
						};
					}
					if (command.includes(`${backupDirectory}/config.toml`)) {
						return {
							stdout:
								'__DOKPLOY_FILE_PRESENT__\nswarm-resource = "DOCKER_RESOURCE_GPU"\n',
							stderr: "",
						};
					}
					if (command.includes("/etc/docker/daemon.json")) {
						return { stdout: "__DOKPLOY_FILE_PRESENT__\n{}\n", stderr: "" };
					}
					if (command.includes("/etc/nvidia-container-runtime/config.toml")) {
						return { stdout: "__DOKPLOY_FILE_PRESENT__\n\n", stderr: "" };
					}
				}
				if (command.includes("dockerd --validate")) {
					return { stdout: "", stderr: "" };
				}
				if (command.includes("docker info >/dev/null")) {
					return { stdout: "ok\n", stderr: "" };
				}
				if (command.includes("systemctl")) {
					return { stdout: "", stderr: "" };
				}
				if (command.includes(".dokploy-tmp-")) {
					return { stdout: "", stderr: "" };
				}
				return baseImplementation(serverId, command);
			},
		);

		const result = await restoreGPUSupport("server-1", backupDirectory);
		expect(result).toEqual({
			restored: true,
			restartScheduled: false,
			restartRequired: false,
			backupDirectory,
		});
		const commands = execAsyncRemote.mock.calls.map(
			([, command]) => command as string,
		);
		const daemonWrite = commands.find((command) =>
			command.includes("/etc/docker/daemon.json.dokploy-tmp"),
		);
		expect(daemonWrite).toContain("/etc/docker/daemon.json");
		expect(daemonWrite).toContain("nvidia-container-runtime");
		expect(daemonWrite).toContain("umask 077");
		expect(daemonWrite).toContain("stat -c '%u:%g'");
		expect(daemonWrite).toContain("stat -c '%a'");
		expect(daemonWrite).not.toContain("umask 022");
		expect(commands.some((command) => command.includes("systemctl"))).toBe(
			true,
		);
	});
});

describe("nvidia-container-runtime config", () => {
	it("adds the UUID swarm resource line while keeping existing settings", () => {
		expect(updateSwarmResourceConfig("disable-require = false\n")).toBe(
			'disable-require = false\nswarm-resource = "DOCKER_RESOURCE_GPU"\n',
		);
		expect(
			updateSwarmResourceConfig(
				'swarm-resource = "OLD"\n# keep me\ndisable-require = false\n',
			),
		).toBe(
			'# keep me\ndisable-require = false\nswarm-resource = "DOCKER_RESOURCE_GPU"\n',
		);
	});

	it("is idempotent when the swarm resource is already configured", () => {
		const content =
			'disable-require = false\nswarm-resource = "DOCKER_RESOURCE_GPU"\n';
		expect(hasNvidiaSwarmResource(content)).toBe(true);
		expect(updateSwarmResourceConfig(content)).toBe(content);
		expect(updateSwarmResourceConfig(undefined)).toBe(
			'swarm-resource = "DOCKER_RESOURCE_GPU"\n',
		);
	});

	it("preserves an existing count-mode swarm resource line", () => {
		const legacy =
			'disable-require = false\nswarm-resource = "DOCKER_RESOURCE_GPU"\n';
		expect(hasNvidiaSwarmResource(legacy)).toBe(true);
		expect(updateSwarmResourceConfig(legacy)).toBe(legacy);
	});
});

describe("application GPU schema", () => {
	it("accepts bounded integer GPU counts and rejects invalid ones", () => {
		expect(
			apiUpdateApplication.safeParse({
				applicationId: "app-1",
				gpuCount: 0,
			}).success,
		).toBe(true);
		expect(
			apiUpdateApplication.safeParse({
				applicationId: "app-1",
				gpuCount: 2,
			}).success,
		).toBe(true);
		for (const gpuCount of [-1, 1.5, 65, "2", null]) {
			expect(
				apiUpdateApplication.safeParse({
					applicationId: "app-1",
					gpuCount,
				}).success,
			).toBe(false);
		}
	});
});

describe("application GPU generic resources", () => {
	it("builds discrete GPU reservations only for positive counts", () => {
		expect(buildGpuGenericResources(2)).toEqual([
			{ DiscreteResourceSpec: { Kind: "GPU", Value: 2 } },
		]);
		expect(buildGpuGenericResources(0)).toBeUndefined();
		expect(buildGpuGenericResources(null)).toBeUndefined();
		expect(buildGpuGenericResources(-1)).toBeUndefined();
	});

	it("adds GPU reservations without dropping existing resources", () => {
		const base = { Reservations: { MemoryBytes: 1024 } };
		expect(applyGpuGenericResources(base, 2)).toEqual({
			Reservations: {
				MemoryBytes: 1024,
				GenericResources: [{ DiscreteResourceSpec: { Kind: "GPU", Value: 2 } }],
			},
		});
		expect(applyGpuGenericResources(base, 0)).toBe(base);
	});
});

describe("eligible Swarm GPU capacity", () => {
	beforeEach(() => {
		execAsync.mockReset();
		execAsyncRemote.mockReset();
	});

	it("counts GPUs on eligible worker nodes without requiring a GPU on the manager", async () => {
		const nodes = [
			{
				ID: "manager-1",
				Spec: { Role: "manager", Availability: "active", Labels: {} },
				Description: {
					Hostname: "manager",
					Platform: { OS: "linux", Architecture: "x86_64" },
				},
				Status: { State: "ready" },
			},
			{
				ID: "worker-1",
				Spec: { Role: "worker", Availability: "active", Labels: {} },
				Description: {
					Hostname: "gpu-worker-1",
					Platform: { OS: "linux", Architecture: "x86_64" },
					Resources: {
						GenericResources: [
							{ NamedResourceSpec: { Kind: "GPU", Value: "GPU-aaaa1111" } },
							{ NamedResourceSpec: { Kind: "GPU", Value: "GPU-bbbb2222" } },
						],
					},
				},
				Status: { State: "ready" },
			},
			{
				ID: "worker-drained",
				Spec: { Role: "worker", Availability: "drain", Labels: {} },
				Description: {
					Hostname: "gpu-worker-2",
					Platform: { OS: "linux", Architecture: "x86_64" },
					Resources: {
						GenericResources: [
							{ DiscreteResourceSpec: { Kind: "GPU", Value: 8 } },
						],
					},
				},
				Status: { State: "ready" },
			},
		];
		execAsyncRemote.mockImplementation(
			async (_serverId: string, command: string) => {
				if (command.includes("docker node ls -q")) {
					return {
						stdout: `${nodes.map((node) => JSON.stringify(node)).join("\n")}\n`,
						stderr: "",
					};
				}
				throw new Error(`Unexpected remote command: ${command}`);
			},
		);

		await expect(
			getEligibleSwarmGpuCapacity("server-1", ["node.role==worker"]),
		).resolves.toEqual({
			maxGpusPerNode: 2,
			totalGpus: 2,
			matchingNodes: 1,
			gpuNodes: 1,
		});
	});
});

describe("NVIDIA Container Toolkit installation", () => {
	beforeEach(() => {
		execAsync.mockReset();
		execAsyncRemote.mockReset();
		sleep.mockClear();
	});

	it("detects supported distro families and package managers", () => {
		expect(
			parseToolkitInstallSupport(
				"ID=ubuntu\nID_LIKE=debian\nVERSION_ID=24.04\nPM=apt-get\n",
			),
		).toEqual({
			supported: true,
			packageManager: "apt",
			distro: "ubuntu 24.04",
		});
		expect(
			parseToolkitInstallSupport(
				'ID=fedora\nID_LIKE="rhel centos"\nVERSION_ID=41\nPM=dnf\n',
			),
		).toEqual({
			supported: true,
			packageManager: "dnf",
			distro: "fedora 41",
		});
		expect(
			parseToolkitInstallSupport(
				'ID="centos"\nID_LIKE="rhel fedora"\nVERSION_ID=7\nPM=yum\n',
			),
		).toEqual({
			supported: true,
			packageManager: "yum",
			distro: "centos 7",
		});
		expect(
			parseToolkitInstallSupport("ID=alpine\nVERSION_ID=3.21\nPM=apk\n"),
		).toMatchObject({
			supported: false,
			distro: "alpine 3.21",
		});
		expect(parseToolkitInstallSupport("ID=debian\nVERSION_ID=12\n")).toEqual({
			supported: false,
			distro: "debian 12",
			reason:
				"apt-get is required for automatic installation on this distribution.",
		});
		expect(parseToolkitInstallSupport("")).toEqual({
			supported: false,
			reason: "Could not identify a supported Linux distribution.",
		});
	});

	it("builds fixed official-repository install scripts", () => {
		const aptScript = buildToolkitInstallScript("apt");
		expect(aptScript).toContain("apt-get install -y nvidia-container-toolkit");
		expect(aptScript).toContain(
			"https://nvidia.github.io/libnvidia-container/gpgkey",
		);
		expect(aptScript).toContain("nvidia-container-runtime >/dev/null 2>&1");

		const dnfScript = buildToolkitInstallScript("dnf");
		expect(dnfScript).toContain("dnf install -y nvidia-container-toolkit");
		expect(dnfScript).toContain(
			"https://nvidia.github.io/libnvidia-container/stable/rpm/nvidia-container-toolkit.repo",
		);
		const yumScript = buildToolkitInstallScript("yum");
		expect(yumScript).toContain("yum install -y nvidia-container-toolkit");
	});

	it("refuses to install without a working driver and GPU", async () => {
		execAsyncRemote.mockImplementation(
			async (_serverId: string, command: string) => {
				if (command === "true") return { stdout: "", stderr: "" };
				if (command.includes("nvidia-smi")) {
					throw new Error("sh: 1: nvidia-smi: not found");
				}
				if (command.includes("command -v nvidia-container-runtime")) {
					return { stdout: "no\n", stderr: "" };
				}
				if (command.includes("{{json .Runtimes}}")) {
					return { stdout: "{}\n", stderr: "" };
				}
				if (command.includes("{{.DefaultRuntime}}")) {
					return { stdout: "runc\n", stderr: "" };
				}
				if (command.includes("docker node inspect self")) {
					return { stdout: "null\n", stderr: "" };
				}
				if (command.includes("PM=") && command.includes("/etc/os-release")) {
					return {
						stdout: "ID=ubuntu\nVERSION_ID=24.04\nPM=apt-get\n",
						stderr: "",
					};
				}
				throw new Error(`Unexpected remote command: ${command}`);
			},
		);

		await expect(installGPUContainerToolkit("server-1")).rejects.toThrow(
			"working NVIDIA GPU driver",
		);
	});

	it("returns already installed without running package commands", async () => {
		mockRemoteGpuCommands();
		const result = await installGPUContainerToolkit("server-1");
		expect(result).toEqual({
			installed: true,
			alreadyInstalled: true,
			packageManager: "apt",
			distro: "ubuntu 24.04",
		});
		const commands = execAsyncRemote.mock.calls.map(
			([, command]) => command as string,
		);
		expect(
			commands.some((command) => command.includes("apt-get install")),
		).toBe(false);
	});

	it("reports manual guidance on unsupported distributions", async () => {
		mockRemoteGpuCommands();
		const baseImplementation = execAsyncRemote.getMockImplementation()!;
		execAsyncRemote.mockImplementation(
			async (serverId: string, command: string) => {
				if (command.includes("command -v nvidia-container-runtime")) {
					return { stdout: "no\n", stderr: "" };
				}
				if (command.includes("PM=") && command.includes("/etc/os-release")) {
					return {
						stdout: "ID=alpine\nVERSION_ID=3.21\nPM=apk\n",
						stderr: "",
					};
				}
				return baseImplementation(serverId, command);
			},
		);

		await expect(installGPUContainerToolkit("server-1")).rejects.toThrow(
			"https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html",
		);
		const commands = execAsyncRemote.mock.calls.map(
			([, command]) => command as string,
		);
		expect(
			commands.some((command) => command.includes("install -y curl")),
		).toBe(false);
	});

	it("installs the toolkit and verifies the runtime binary", async () => {
		mockRemoteGpuCommands();
		const baseImplementation = execAsyncRemote.getMockImplementation()!;
		let installed = false;
		execAsyncRemote.mockImplementation(
			async (serverId: string, command: string) => {
				if (command.includes("apt-get install -y nvidia-container-toolkit")) {
					installed = true;
					return { stdout: "installed\n", stderr: "" };
				}
				if (command.includes("command -v nvidia-container-runtime")) {
					return { stdout: installed ? "yes\n" : "no\n", stderr: "" };
				}
				return baseImplementation(serverId, command);
			},
		);

		const result = await installGPUContainerToolkit("server-1");
		expect(result).toEqual({
			installed: true,
			alreadyInstalled: false,
			packageManager: "apt",
			distro: "ubuntu 24.04",
		});
		const commands = execAsyncRemote.mock.calls.map(
			([, command]) => command as string,
		);
		expect(
			commands.some((command) =>
				command.includes("apt-get install -y nvidia-container-toolkit"),
			),
		).toBe(true);
	});
});

describe("NVIDIA Container Toolkit updates", () => {
	beforeEach(() => {
		execAsync.mockReset();
		execAsyncRemote.mockReset();
		sleep.mockClear();
	});

	it("parses apt update probes", () => {
		expect(
			parseToolkitUpdateProbe(
				"apt",
				"INSTALLED=1.17.7-1\nAVAILABLE=1.17.9-1\nUPDATE=yes\n",
			),
		).toEqual({
			supported: true,
			updateAvailable: true,
			packageManager: "apt",
			installedVersion: "1.17.7-1",
			availableVersion: "1.17.9-1",
		});
		expect(
			parseToolkitUpdateProbe(
				"apt",
				"INSTALLED=1.17.9-1\nAVAILABLE=1.17.9-1\nUPDATE=no\n",
			),
		).toMatchObject({
			supported: true,
			updateAvailable: false,
			installedVersion: "1.17.9-1",
			availableVersion: "1.17.9-1",
		});
		expect(
			parseToolkitUpdateProbe(
				"apt",
				"INSTALLED=\nAVAILABLE=1.17.9-1\nUPDATE=no\n",
			),
		).toMatchObject({
			supported: false,
			updateAvailable: false,
			reason:
				"Installed NVIDIA Container Toolkit package version could not be determined.",
		});
		expect(
			parseToolkitUpdateProbe(
				"apt",
				"INSTALLED=1.17.9-1\nAVAILABLE=(none)\nUPDATE=no\n",
			),
		).toMatchObject({
			supported: false,
			updateAvailable: false,
		});
	});

	it("parses dnf and yum update probes", () => {
		expect(
			parseToolkitUpdateProbe(
				"dnf",
				[
					"INSTALLED=1.17.7-1",
					"CHECK_EXIT=100",
					"CHECK_OUTPUT_BEGIN",
					"nvidia-container-toolkit.x86_64 1.17.9-1 nvidia-container-toolkit",
					"CHECK_OUTPUT_END",
				].join("\n"),
			),
		).toEqual({
			supported: true,
			updateAvailable: true,
			packageManager: "dnf",
			installedVersion: "1.17.7-1",
			availableVersion: "1.17.9-1",
		});
		expect(
			parseToolkitUpdateProbe(
				"yum",
				"INSTALLED=1.17.9-1\nCHECK_EXIT=0\nCHECK_OUTPUT_BEGIN\nCHECK_OUTPUT_END\n",
			),
		).toEqual({
			supported: true,
			updateAvailable: false,
			packageManager: "yum",
			installedVersion: "1.17.9-1",
		});
		expect(
			parseToolkitUpdateProbe(
				"dnf",
				"INSTALLED=1.17.7-1\nCHECK_EXIT=1\nCHECK_OUTPUT_BEGIN\nCHECK_OUTPUT_END\n",
			),
		).toMatchObject({
			supported: false,
			updateAvailable: false,
			reason:
				"Could not check for NVIDIA Container Toolkit updates with cached package metadata.",
		});
	});

	it("builds fixed update scripts for supported package managers", () => {
		expect(buildToolkitUpdateScript("apt")).toContain(
			"apt-get install -y --only-upgrade nvidia-container-toolkit",
		);
		expect(buildToolkitUpdateScript("dnf")).toContain(
			"dnf upgrade -y nvidia-container-toolkit",
		);
		expect(buildToolkitUpdateScript("yum")).toContain(
			"yum upgrade -y nvidia-container-toolkit",
		);
	});

	it("reports available toolkit updates", async () => {
		execAsyncRemote.mockImplementation(
			async (_serverId: string, command: string) => {
				if (command.includes("command -v nvidia-container-runtime")) {
					return { stdout: "yes\n", stderr: "" };
				}
				if (command.includes("PM=") && command.includes("/etc/os-release")) {
					return {
						stdout: "ID=ubuntu\nVERSION_ID=24.04\nPM=apt-get\n",
						stderr: "",
					};
				}
				if (command.includes("apt-cache policy nvidia-container-toolkit")) {
					return {
						stdout: "INSTALLED=1.17.7-1\nAVAILABLE=1.17.9-1\nUPDATE=yes\n",
						stderr: "",
					};
				}
				throw new Error(`Unexpected remote command: ${command}`);
			},
		);

		await expect(checkGPUContainerToolkitUpdate("server-1")).resolves.toEqual({
			supported: true,
			updateAvailable: true,
			packageManager: "apt",
			distro: "ubuntu 24.04",
			installedVersion: "1.17.7-1",
			availableVersion: "1.17.9-1",
		});
	});

	it("reports when the toolkit is not installed", async () => {
		execAsyncRemote.mockImplementation(
			async (_serverId: string, command: string) => {
				if (command.includes("command -v nvidia-container-runtime")) {
					return { stdout: "no\n", stderr: "" };
				}
				if (command.includes("PM=") && command.includes("/etc/os-release")) {
					return {
						stdout: "ID=ubuntu\nVERSION_ID=24.04\nPM=apt-get\n",
						stderr: "",
					};
				}
				throw new Error(`Unexpected remote command: ${command}`);
			},
		);

		await expect(
			checkGPUContainerToolkitUpdate("server-1"),
		).resolves.toMatchObject({
			supported: false,
			updateAvailable: false,
			reason: "NVIDIA Container Toolkit is not installed.",
		});
	});

	it("does not run the update script when already up to date", async () => {
		execAsyncRemote.mockImplementation(
			async (_serverId: string, command: string) => {
				if (command.includes("command -v nvidia-container-runtime")) {
					return { stdout: "yes\n", stderr: "" };
				}
				if (command.includes("PM=") && command.includes("/etc/os-release")) {
					return {
						stdout: "ID=ubuntu\nVERSION_ID=24.04\nPM=apt-get\n",
						stderr: "",
					};
				}
				if (command.includes("apt-cache policy nvidia-container-toolkit")) {
					return {
						stdout: "INSTALLED=1.17.9-1\nAVAILABLE=1.17.9-1\nUPDATE=no\n",
						stderr: "",
					};
				}
				throw new Error(`Unexpected remote command: ${command}`);
			},
		);

		await expect(updateGPUContainerToolkit("server-1")).resolves.toEqual({
			updated: false,
			alreadyUpToDate: true,
			packageManager: "apt",
			distro: "ubuntu 24.04",
		});
		const commands = execAsyncRemote.mock.calls.map(
			([, command]) => command as string,
		);
		expect(commands.some((command) => command.includes("--only-upgrade"))).toBe(
			false,
		);
	});

	it("updates the toolkit and verifies the runtime afterward", async () => {
		let updateRan = false;
		execAsyncRemote.mockImplementation(
			async (_serverId: string, command: string) => {
				if (
					command.includes(
						"apt-get install -y --only-upgrade nvidia-container-toolkit",
					)
				) {
					updateRan = true;
					return { stdout: "", stderr: "" };
				}
				if (command.includes("command -v nvidia-container-runtime")) {
					return { stdout: "yes\n", stderr: "" };
				}
				if (command.includes("PM=") && command.includes("/etc/os-release")) {
					return {
						stdout: "ID=ubuntu\nVERSION_ID=24.04\nPM=apt-get\n",
						stderr: "",
					};
				}
				if (command.includes("apt-cache policy nvidia-container-toolkit")) {
					return {
						stdout: "INSTALLED=1.17.7-1\nAVAILABLE=1.17.9-1\nUPDATE=yes\n",
						stderr: "",
					};
				}
				throw new Error(`Unexpected remote command: ${command}`);
			},
		);

		await expect(updateGPUContainerToolkit("server-1")).resolves.toEqual({
			updated: true,
			alreadyUpToDate: false,
			packageManager: "apt",
			distro: "ubuntu 24.04",
		});
		expect(updateRan).toBe(true);
	});

	it("refuses automatic updates on unsupported distributions", async () => {
		execAsyncRemote.mockImplementation(
			async (_serverId: string, command: string) => {
				if (command.includes("command -v nvidia-container-runtime")) {
					return { stdout: "yes\n", stderr: "" };
				}
				if (command.includes("PM=") && command.includes("/etc/os-release")) {
					return { stdout: "ID=alpine\nVERSION_ID=3.21\nPM=apk\n", stderr: "" };
				}
				throw new Error(`Unexpected remote command: ${command}`);
			},
		);

		await expect(updateGPUContainerToolkit("server-1")).rejects.toThrow(
			"https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html",
		);
	});
});

describe("host command builders", () => {
	it("runs host commands through a privileged helper container", () => {
		const command = buildContainerHostCommand("nvidia-smi -L");
		expect(command).toContain("docker run --rm --network\\=host --privileged");
		expect(command).toMatch(/--pid\\?=host/);
		expect(command).toMatch(/alpine.*sha256/);
		expect(command).toContain("nsenter -t 1 -m -u -i -n -p --");
		expect(command).toContain("nvidia-smi -L");
	});

	it("quotes scripts passed to the root shell wrapper", () => {
		const command = buildRootShellCommand("echo 'hello world'\nrm -f /tmp/x");
		expect(command).toContain("id -u");
		expect(command).toContain("sudo -n sh -c");
		expect(command).toContain("hello world");
	});
});
