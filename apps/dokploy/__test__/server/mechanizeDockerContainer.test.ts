import type { ApplicationNested } from "@dokploy/server/utils/builders";
import { mechanizeDockerContainer } from "@dokploy/server/utils/builders";
import { beforeEach, describe, expect, it, vi } from "vitest";

type MockCreateServiceOptions = {
	TaskTemplate?: {
		LogDriver?: { Name: string; Options?: Record<string, string> };
		ContainerSpec?: {
			Image?: string;
			HealthCheck?: {
				Test?: string[];
			};
			StopGracePeriod?: number;
			Ulimits?: Array<{ Name: string; Soft: number; Hard: number }>;
			Mounts?: Array<{
				Target: string;
				Source?: string;
				Type: string;
				TmpfsOptions?: { SizeBytes: number; Mode: number };
			}>;
		};
	};
	[key: string]: unknown;
};

const {
	inspectMock,
	getServiceMock,
	createServiceMock,
	listTasksMock,
	imageInspectMock,
	imageTagMock,
	getImageMock,
	containerInspectMock,
	getContainerMock,
	getRemoteDockerMock,
	waitForSwarmServiceUpdateMock,
} = vi.hoisted(() => {
	const inspect = vi.fn<() => Promise<never>>();
	const getService = vi.fn(() => ({ inspect }));
	const createService = vi.fn<
		(opts: MockCreateServiceOptions) => Promise<void>
	>(async () => undefined);
	const listTasks = vi.fn(async (): Promise<unknown[]> => []);
	const imageInspect = vi.fn<() => Promise<{ Id?: string }>>(async () => ({
		Id: "sha256:111111111111aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
	}));
	const imageTag = vi.fn<
		(opts: { repo: string; tag: string }) => Promise<void>
	>(async () => undefined);
	const getImage = vi.fn(() => ({
		inspect: imageInspect,
		tag: imageTag,
	}));
	const containerInspect = vi.fn<() => Promise<{ Image?: string }>>(
		async () => ({
			Image:
				"sha256:000000000000aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
		}),
	);
	const getContainer = vi.fn(() => ({
		inspect: containerInspect,
	}));
	const getRemoteDocker = vi.fn(async () => ({
		getService,
		createService,
		listTasks,
		getImage,
		getContainer,
	}));
	return {
		inspectMock: inspect,
		getServiceMock: getService,
		createServiceMock: createService,
		listTasksMock: listTasks,
		imageInspectMock: imageInspect,
		imageTagMock: imageTag,
		getImageMock: getImage,
		containerInspectMock: containerInspect,
		getContainerMock: getContainer,
		getRemoteDockerMock: getRemoteDocker,
		waitForSwarmServiceUpdateMock: vi.fn(async () => undefined),
	};
});

vi.mock("@dokploy/server/utils/servers/remote-docker", () => ({
	getRemoteDocker: getRemoteDockerMock,
}));

vi.mock("@dokploy/server/utils/docker/swarm-update", () => ({
	getSwarmServiceUpdateTimeoutMs: vi.fn(() => 120_000),
	waitForSwarmServiceUpdate: waitForSwarmServiceUpdateMock,
}));

vi.mock("@dokploy/server/utils/process/execAsync", async (importOriginal) => ({
	...(await importOriginal<
		typeof import("@dokploy/server/utils/process/execAsync")
	>()),
	sleep: vi.fn(async () => undefined),
}));

const createApplication = (
	overrides: Partial<ApplicationNested> = {},
): ApplicationNested =>
	({
		appName: "test-app",
		buildType: "dockerfile",
		env: null,
		mounts: [],
		cpuLimit: null,
		memoryLimit: null,
		memoryReservation: null,
		cpuReservation: null,
		command: null,
		ports: [],
		sourceType: "docker",
		dockerImage: "example:latest",
		registry: null,
		environment: {
			project: { env: null },
			env: null,
		},
		replicas: 1,
		stopGracePeriodSwarm: 0,
		shmSize: null,
		ulimitsSwarm: null,
		logDriverSwarm: null,
		serverId: "server-id",
		...overrides,
	}) as unknown as ApplicationNested;

describe("mechanizeDockerContainer", () => {
	beforeEach(() => {
		inspectMock.mockReset();
		inspectMock.mockRejectedValue(new Error("service not found"));
		getServiceMock.mockClear();
		createServiceMock.mockClear();
		getRemoteDockerMock.mockClear();
		waitForSwarmServiceUpdateMock.mockReset();
		imageInspectMock.mockReset();
		imageInspectMock.mockResolvedValue({
			Id: "sha256:111111111111aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
		});
		imageTagMock.mockReset();
		imageTagMock.mockResolvedValue(undefined);
		getImageMock.mockClear();
		containerInspectMock.mockReset();
		containerInspectMock.mockResolvedValue({
			Image:
				"sha256:000000000000aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
		});
		getContainerMock.mockClear();
		listTasksMock.mockReset();
		listTasksMock.mockResolvedValue([
			{ Spec: { ForceUpdate: 0 }, Status: { State: "running" } },
			{ Spec: { ForceUpdate: 3 }, Status: { State: "running" } },
		]);
		getRemoteDockerMock.mockResolvedValue({
			getService: getServiceMock,
			createService: createServiceMock,
			listTasks: listTasksMock,
			getImage: getImageMock,
			getContainer: getContainerMock,
		});
	});

	it("fails when Swarm can't schedule the new task", async () => {
		listTasksMock.mockResolvedValue([
			{ Status: { State: "running" } },
			{
				Status: {
					State: "pending",
					Err: "no suitable node (insufficient resources on 1 node)",
				},
			},
		]);

		await expect(mechanizeDockerContainer(createApplication())).rejects.toThrow(
			/insufficient resources/,
		);
	});

	it("passes stopGracePeriodSwarm as a number and keeps zero values", async () => {
		const application = createApplication({ stopGracePeriodSwarm: 0 });

		await mechanizeDockerContainer(application);

		expect(createServiceMock).toHaveBeenCalledTimes(1);
		const call = createServiceMock.mock.calls[0] as
			| [MockCreateServiceOptions]
			| undefined;
		if (!call) {
			throw new Error("createServiceMock should have been called once");
		}
		const [settings] = call;
		expect(settings.TaskTemplate?.ContainerSpec?.StopGracePeriod).toBe(0);
		expect(typeof settings.TaskTemplate?.ContainerSpec?.StopGracePeriod).toBe(
			"number",
		);
	});

	it("omits StopGracePeriod when stopGracePeriodSwarm is null", async () => {
		const application = createApplication({ stopGracePeriodSwarm: null });

		await mechanizeDockerContainer(application);

		expect(createServiceMock).toHaveBeenCalledTimes(1);
		const call = createServiceMock.mock.calls[0] as
			| [MockCreateServiceOptions]
			| undefined;
		if (!call) {
			throw new Error("createServiceMock should have been called once");
		}
		const [settings] = call;
		expect(settings.TaskTemplate?.ContainerSpec).not.toHaveProperty(
			"StopGracePeriod",
		);
	});

	it("passes ulimits to ContainerSpec when ulimitsSwarm is defined", async () => {
		const ulimits = [
			{ Name: "nofile", Soft: 10000, Hard: 20000 },
			{ Name: "nproc", Soft: 4096, Hard: 8192 },
		];
		const application = createApplication({ ulimitsSwarm: ulimits });

		await mechanizeDockerContainer(application);

		expect(createServiceMock).toHaveBeenCalledTimes(1);
		const call = createServiceMock.mock.calls[0];
		if (!call) {
			throw new Error("createServiceMock should have been called once");
		}
		const [settings] = call;
		expect(settings.TaskTemplate?.ContainerSpec?.Ulimits).toEqual(ulimits);
	});

	it("omits Ulimits when ulimitsSwarm is null", async () => {
		const application = createApplication({ ulimitsSwarm: null });

		await mechanizeDockerContainer(application);

		expect(createServiceMock).toHaveBeenCalledTimes(1);
		const call = createServiceMock.mock.calls[0];
		if (!call) {
			throw new Error("createServiceMock should have been called once");
		}
		const [settings] = call;
		expect(settings.TaskTemplate?.ContainerSpec).not.toHaveProperty("Ulimits");
	});

	it("omits Ulimits when ulimitsSwarm is an empty array", async () => {
		const application = createApplication({ ulimitsSwarm: [] });

		await mechanizeDockerContainer(application);

		expect(createServiceMock).toHaveBeenCalledTimes(1);
		const call = createServiceMock.mock.calls[0];
		if (!call) {
			throw new Error("createServiceMock should have been called once");
		}
		const [settings] = call;
		expect(settings.TaskTemplate?.ContainerSpec).not.toHaveProperty("Ulimits");
	});

	it("passes LogDriver to TaskTemplate when logDriverSwarm is defined", async () => {
		const logDriver = {
			Name: "json-file",
			Options: { "max-size": "10m", "max-file": "3" },
		};
		const application = createApplication({ logDriverSwarm: logDriver });

		await mechanizeDockerContainer(application);

		const call = createServiceMock.mock.calls[0];
		if (!call) {
			throw new Error("createServiceMock should have been called once");
		}
		const [settings] = call;
		expect(settings.TaskTemplate?.LogDriver).toEqual(logDriver);
	});

	it("omits LogDriver when logDriverSwarm has no driver name", async () => {
		const application = createApplication({
			logDriverSwarm: { Options: { "max-size": "10m" } },
		});

		await mechanizeDockerContainer(application);

		const call = createServiceMock.mock.calls[0];
		if (!call) {
			throw new Error("createServiceMock should have been called once");
		}
		const [settings] = call;
		expect(settings.TaskTemplate).not.toHaveProperty("LogDriver");
	});

	it("normalizes pasted health check JSON before creating a service", async () => {
		const application = createApplication({
			healthCheckSwarm: {
				Test: ['["CMD","wget","-q","http://localhost/"]'],
			},
		});

		await mechanizeDockerContainer(application);

		expect(createServiceMock).toHaveBeenCalledTimes(1);
		const call = createServiceMock.mock.calls[0];
		if (!call) {
			throw new Error("createServiceMock should have been called once");
		}
		const [settings] = call;
		expect(settings.TaskTemplate?.ContainerSpec?.HealthCheck?.Test).toEqual([
			"CMD",
			"wget",
			"-q",
			"http://localhost/",
		]);
	});

	describe("when the service already exists", () => {
		const updateMock = vi.fn<(opts: MockCreateServiceOptions) => Promise<void>>(
			async () => undefined,
		);

		const mockExistingService = (spec: Record<string, unknown>) => {
			updateMock.mockClear();
			inspectMock.mockResolvedValue({
				Version: { Index: 7 },
				Spec: { TaskTemplate: { ForceUpdate: 2 }, ...spec },
			} as never);
			getServiceMock.mockReturnValue({
				inspect: inspectMock,
				update: updateMock,
			} as never);
		};

		it("keeps service labels that were added outside Dokploy", async () => {
			const labels = {
				"traefik.enable": "true",
				"traefik.http.routers.app-web.rule": "Host(`app.example.com`)",
			};
			mockExistingService({ Labels: labels });

			await mechanizeDockerContainer(createApplication());

			expect(createServiceMock).not.toHaveBeenCalled();
			expect(updateMock).toHaveBeenCalledTimes(1);
			expect(updateMock.mock.calls[0]?.[0].Labels).toEqual(labels);
		});
		it("adds a tmpfs mount at /dev/shm when shmSize is set", async () => {
			const application = createApplication({ shmSize: "6442450944" });

			await mechanizeDockerContainer(application);

			expect(createServiceMock).toHaveBeenCalledTimes(1);
			const call = createServiceMock.mock.calls[0];
			if (!call) {
				throw new Error("createServiceMock should have been called once");
			}
			const [settings] = call;
			const shmMount = settings.TaskTemplate?.ContainerSpec?.Mounts?.find(
				(m) => m.Target === "/dev/shm",
			);
			expect(shmMount).toBeDefined();
			expect(shmMount?.Type).toBe("tmpfs");
			expect(shmMount?.TmpfsOptions?.SizeBytes).toBe(6442450944);
			expect(shmMount?.TmpfsOptions?.Mode).toBe(0o1777);
		});

		it("does not add a /dev/shm mount when shmSize is null", async () => {
			const application = createApplication({ shmSize: null });

			await mechanizeDockerContainer(application);

			expect(createServiceMock).toHaveBeenCalledTimes(1);
			const call = createServiceMock.mock.calls[0];
			if (!call) {
				throw new Error("createServiceMock should have been called once");
			}
			const [settings] = call;
			const shmMount = settings.TaskTemplate?.ContainerSpec?.Mounts?.find(
				(m) => m.Target === "/dev/shm",
			);
			expect(shmMount).toBeUndefined();
		});

		it("keeps a user-configured /dev/shm mount instead of adding a duplicate", async () => {
			const application = createApplication({
				shmSize: "6442450944",
				mounts: [
					{
						mountId: "mount-id",
						type: "volume",
						hostPath: null,
						volumeName: "shared-memory",
						filePath: null,
						content: null,
						mountPath: "/dev/shm",
						serviceType: "application",
						applicationId: "application-id",
						composeId: null,
						libsqlId: null,
						mariadbId: null,
						mongoId: null,
						mysqlId: null,
						postgresId: null,
						redisId: null,
					},
				],
			});

			await mechanizeDockerContainer(application);

			const [settings] = createServiceMock.mock.calls[0] ?? [];
			const shmMounts = settings?.TaskTemplate?.ContainerSpec?.Mounts?.filter(
				(m) => m.Target === "/dev/shm",
			);
			expect(shmMounts).toHaveLength(1);
			expect(shmMounts?.[0]).toMatchObject({
				Type: "volume",
				Source: "shared-memory",
			});
		});

		it.each(["invalid", "0", "-1", "1.5", "12bytes"])(
			"rejects invalid shmSize %s before calling Docker",
			async (shmSize) => {
				await expect(
					mechanizeDockerContainer(createApplication({ shmSize })),
				).rejects.toThrow("SHM size must be a positive safe integer in bytes");
				expect(createServiceMock).not.toHaveBeenCalled();
			},
		);

		it("sends empty labels when the service has none", async () => {
			mockExistingService({});

			await mechanizeDockerContainer(createApplication());

			expect(updateMock).toHaveBeenCalledTimes(1);
			expect(updateMock.mock.calls[0]?.[0].Labels).toEqual({});
		});

		const oldTask = { Spec: { ForceUpdate: 2 }, Status: { State: "running" } };

		it("waits for the new task and fails when Swarm can't place it", async () => {
			mockExistingService({});
			listTasksMock.mockResolvedValueOnce([oldTask]).mockResolvedValue([
				oldTask,
				{
					Spec: { ForceUpdate: 3 },
					Status: {
						State: "pending",
						Err: "no suitable node (insufficient resources on 1 node)",
					},
				},
			]);

			await expect(
				mechanizeDockerContainer(createApplication()),
			).rejects.toThrow(/insufficient resources/);
			expect(listTasksMock).toHaveBeenCalledTimes(2);
			expect(waitForSwarmServiceUpdateMock).not.toHaveBeenCalled();
		});

		it("stops checking as soon as the new task is placed on a node", async () => {
			mockExistingService({});
			listTasksMock.mockResolvedValue([
				oldTask,
				{ Spec: { ForceUpdate: 3 }, Status: { State: "assigned" } },
			]);

			await mechanizeDockerContainer(createApplication());

			expect(listTasksMock).toHaveBeenCalledTimes(2);
		});

		it("waits for the rollout to finish", async () => {
			mockExistingService({});

			await mechanizeDockerContainer(createApplication());

			expect(updateMock).toHaveBeenCalledWith(
				expect.objectContaining({
					version: 7,
					TaskTemplate: expect.objectContaining({ ForceUpdate: 3 }),
				}),
			);
			expect(waitForSwarmServiceUpdateMock).toHaveBeenCalledWith(
				expect.anything(),
				expect.anything(),
				{ expectedForceUpdate: 3, previousVersion: 7, timeoutMs: 120_000 },
			);
			expect(createServiceMock).not.toHaveBeenCalled();
		});

		it("fails the deploy when the rollout is rolled back", async () => {
			mockExistingService({});
			waitForSwarmServiceUpdateMock.mockRejectedValue(
				new Error("Swarm service update rolled back"),
			);

			await expect(
				mechanizeDockerContainer(createApplication()),
			).rejects.toThrow("Swarm service update rolled back");
			expect(createServiceMock).not.toHaveBeenCalled();
		});

		it("does not create a replacement service when the update fails", async () => {
			mockExistingService({});
			updateMock.mockRejectedValueOnce(new Error("update failed"));

			await expect(
				mechanizeDockerContainer(createApplication()),
			).rejects.toThrow("update failed");
			expect(createServiceMock).not.toHaveBeenCalled();
			expect(waitForSwarmServiceUpdateMock).not.toHaveBeenCalled();
		});

		it("does not wait when no task was running before the update", async () => {
			mockExistingService({});
			listTasksMock.mockResolvedValueOnce([]);

			await mechanizeDockerContainer(createApplication());

			expect(updateMock).toHaveBeenCalledTimes(1);
			expect(waitForSwarmServiceUpdateMock).not.toHaveBeenCalled();
		});

		it("still waits when the running tasks cannot be listed", async () => {
			mockExistingService({});
			listTasksMock.mockRejectedValueOnce(new Error("listing failed"));

			await mechanizeDockerContainer(createApplication());

			expect(waitForSwarmServiceUpdateMock).toHaveBeenCalledTimes(1);
		});

		it("does not wait for job services", async () => {
			mockExistingService({});

			await mechanizeDockerContainer(
				createApplication({
					modeSwarm: { ReplicatedJob: { TotalCompletions: 1 } },
				}),
			);

			expect(updateMock).toHaveBeenCalledTimes(1);
			expect(waitForSwarmServiceUpdateMock).not.toHaveBeenCalled();
		});
	});

	it("does not wait for the rollout on a first deploy", async () => {
		await mechanizeDockerContainer(createApplication());

		expect(createServiceMock).toHaveBeenCalledTimes(1);
		expect(waitForSwarmServiceUpdateMock).not.toHaveBeenCalled();
	});

	describe("local image pinning for Swarm rollbacks", () => {
		const updateMock = vi.fn<(opts: MockCreateServiceOptions) => Promise<void>>(
			async () => undefined,
		);

		const createLocalBuildApp = (overrides: Partial<ApplicationNested> = {}) =>
			createApplication({
				sourceType: "github",
				dockerImage: null,
				registry: null,
				buildRegistry: null,
				...overrides,
			});

		it("pins locally built images to an immutable sha tag using the inspected image ID", async () => {
			const imageId =
				"sha256:ABCDEF1234567890abcdef1234567890abcdef1234567890abcdef1234567890";
			imageInspectMock.mockResolvedValueOnce({
				Id: imageId,
			});

			await mechanizeDockerContainer(createLocalBuildApp());

			expect(getImageMock).toHaveBeenNthCalledWith(1, "test-app:latest");
			expect(getImageMock).toHaveBeenNthCalledWith(2, imageId);
			expect(imageTagMock).toHaveBeenCalledWith({
				repo: "test-app",
				tag: "sha-abcdef123456",
			});
			const [settings] = createServiceMock.mock.calls[0] ?? [];
			expect(settings?.TaskTemplate?.ContainerSpec?.Image).toBe(
				"test-app:sha-abcdef123456",
			);
		});

		it("does not inspect or retag docker-source images", async () => {
			await mechanizeDockerContainer(
				createApplication({
					sourceType: "docker",
					dockerImage: "nginx:alpine",
				}),
			);

			expect(getImageMock).not.toHaveBeenCalled();
			const [settings] = createServiceMock.mock.calls[0] ?? [];
			expect(settings?.TaskTemplate?.ContainerSpec?.Image).toBe("nginx:alpine");
		});

		it("falls back to :latest when local image inspection fails", async () => {
			const warnSpy = vi
				.spyOn(console, "warn")
				.mockImplementation(() => undefined);
			imageInspectMock.mockRejectedValueOnce(new Error("image inspect failed"));

			try {
				await mechanizeDockerContainer(createLocalBuildApp());
			} finally {
				warnSpy.mockRestore();
			}

			const [settings] = createServiceMock.mock.calls[0] ?? [];
			expect(settings?.TaskTemplate?.ContainerSpec?.Image).toBe(
				"test-app:latest",
			);
		});

		it("restores :latest to the rolled-back image when Swarm completes a rollback", async () => {
			updateMock.mockClear();
			inspectMock
				.mockResolvedValueOnce({
					Version: { Index: 7 },
					Spec: {
						TaskTemplate: {
							ForceUpdate: 2,
							ContainerSpec: { Image: "test-app:sha-111111111111" },
						},
					},
				} as never)
				.mockResolvedValueOnce({
					Version: { Index: 9 },
					UpdateStatus: { State: "rollback_completed" },
					Spec: {
						TaskTemplate: {
							ForceUpdate: 2,
							ContainerSpec: { Image: "test-app:sha-111111111111" },
						},
					},
				} as never);
			getServiceMock.mockReturnValue({
				inspect: inspectMock,
				update: updateMock,
			} as never);
			imageInspectMock.mockResolvedValueOnce({
				Id: "sha256:222222222222bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
			});
			waitForSwarmServiceUpdateMock.mockRejectedValueOnce(
				new Error("Swarm service update rolled back"),
			);

			await expect(
				mechanizeDockerContainer(createLocalBuildApp()),
			).rejects.toThrow("Swarm service update rolled back");

			expect(updateMock).toHaveBeenCalledWith(
				expect.objectContaining({
					TaskTemplate: expect.objectContaining({
						ContainerSpec: expect.objectContaining({
							Image: "test-app:sha-222222222222",
						}),
					}),
				}),
			);
			expect(getImageMock).toHaveBeenCalledWith("test-app:sha-111111111111");
			expect(imageTagMock).toHaveBeenCalledWith({
				repo: "test-app",
				tag: "latest",
			});
		});

		it("falls back to stripping the digest suffix when restoring :latest after rollback", async () => {
			updateMock.mockClear();
			inspectMock
				.mockResolvedValueOnce({
					Version: { Index: 7 },
					Spec: {
						TaskTemplate: {
							ForceUpdate: 2,
							ContainerSpec: {
								Image: "test-app:sha-111111111111@sha256:deadbeef",
							},
						},
					},
				} as never)
				.mockResolvedValueOnce({
					Version: { Index: 9 },
					UpdateStatus: { State: "rollback_completed" },
					Spec: {
						TaskTemplate: {
							ForceUpdate: 2,
							ContainerSpec: {
								Image: "test-app:sha-111111111111@sha256:deadbeef",
							},
						},
					},
				} as never);
			getServiceMock.mockReturnValue({
				inspect: inspectMock,
				update: updateMock,
			} as never);
			imageInspectMock.mockResolvedValueOnce({
				Id: "sha256:222222222222bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
			});
			imageTagMock
				.mockResolvedValueOnce(undefined)
				.mockRejectedValueOnce(new Error("no such image"))
				.mockResolvedValueOnce(undefined);
			waitForSwarmServiceUpdateMock.mockRejectedValueOnce(
				new Error("Swarm service update rolled back"),
			);

			await expect(
				mechanizeDockerContainer(createLocalBuildApp()),
			).rejects.toThrow("Swarm service update rolled back");

			expect(getImageMock).toHaveBeenCalledWith(
				"test-app:sha-111111111111@sha256:deadbeef",
			);
			expect(getImageMock).toHaveBeenCalledWith("test-app:sha-111111111111");
			expect(imageTagMock).toHaveBeenLastCalledWith({
				repo: "test-app",
				tag: "latest",
			});
		});

		it("does not retag :latest when the update fails without a completed rollback", async () => {
			updateMock.mockClear();
			inspectMock
				.mockResolvedValueOnce({
					Version: { Index: 7 },
					Spec: {
						TaskTemplate: {
							ForceUpdate: 2,
							ContainerSpec: { Image: "test-app:sha-111111111111" },
						},
					},
				} as never)
				.mockResolvedValueOnce({
					Version: { Index: 8 },
					UpdateStatus: { State: "paused" },
					Spec: {
						TaskTemplate: {
							ForceUpdate: 3,
							ContainerSpec: { Image: "test-app:sha-222222222222" },
						},
					},
				} as never);
			getServiceMock.mockReturnValue({
				inspect: inspectMock,
				update: updateMock,
			} as never);
			imageInspectMock.mockResolvedValueOnce({
				Id: "sha256:222222222222bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
			});
			waitForSwarmServiceUpdateMock.mockRejectedValueOnce(
				new Error("Swarm service update paused"),
			);

			await expect(
				mechanizeDockerContainer(createLocalBuildApp()),
			).rejects.toThrow("Swarm service update paused");

			expect(imageTagMock).toHaveBeenCalledTimes(1);
			expect(imageTagMock).toHaveBeenCalledWith({
				repo: "test-app",
				tag: "sha-222222222222",
			});
		});

		it("preserves :latest for an existing :latest service before updating and keeps it on rollback", async () => {
			const previousImageId =
				"sha256:111111111111aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
			const newImageId =
				"sha256:222222222222bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
			updateMock.mockClear();
			inspectMock.mockResolvedValueOnce({
				Version: { Index: 7 },
				Spec: {
					TaskTemplate: {
						ForceUpdate: 2,
						ContainerSpec: { Image: "test-app:latest" },
					},
				},
			} as never);
			getServiceMock.mockReturnValue({
				inspect: inspectMock,
				update: updateMock,
			} as never);
			listTasksMock
				.mockResolvedValueOnce([
					{
						Spec: { ForceUpdate: 2 },
						Status: {
							State: "running",
							ContainerStatus: { ContainerID: "running-container-id" },
						},
					},
				])
				.mockResolvedValueOnce([
					{ Spec: { ForceUpdate: 3 }, Status: { State: "running" } },
				]);
			containerInspectMock.mockResolvedValueOnce({ Image: previousImageId });
			imageInspectMock.mockResolvedValueOnce({ Id: newImageId });
			waitForSwarmServiceUpdateMock.mockRejectedValueOnce(
				new Error("Swarm service update rolled back"),
			);

			const callOrder: string[] = [];
			imageTagMock.mockImplementation(async (opts) => {
				callOrder.push(`tag:${opts.tag}`);
			});
			updateMock.mockImplementation(async () => {
				callOrder.push("service.update");
			});

			await expect(
				mechanizeDockerContainer(createLocalBuildApp()),
			).rejects.toThrow("Swarm service update rolled back");

			expect(getContainerMock).toHaveBeenCalledWith("running-container-id");
			expect(callOrder).toEqual([
				"tag:sha-222222222222",
				"tag:latest",
				"service.update",
			]);
			expect(getImageMock).toHaveBeenCalledWith(previousImageId);
			expect(imageTagMock).toHaveBeenLastCalledWith({
				repo: "test-app",
				tag: "latest",
			});
		});

		it("retags :latest to the new image after a legacy :latest service rollout succeeds", async () => {
			const previousImageId =
				"sha256:111111111111aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
			const newImageId =
				"sha256:222222222222bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
			updateMock.mockClear();
			inspectMock.mockResolvedValueOnce({
				Version: { Index: 7 },
				Spec: {
					TaskTemplate: {
						ForceUpdate: 2,
						ContainerSpec: { Image: "test-app:latest" },
					},
				},
			} as never);
			getServiceMock.mockReturnValue({
				inspect: inspectMock,
				update: updateMock,
			} as never);
			listTasksMock
				.mockResolvedValueOnce([
					{
						Spec: { ForceUpdate: 2 },
						Status: {
							State: "running",
							ContainerStatus: { ContainerID: "running-container-id" },
						},
					},
				])
				.mockResolvedValueOnce([
					{ Spec: { ForceUpdate: 3 }, Status: { State: "running" } },
				]);
			containerInspectMock.mockResolvedValueOnce({ Image: previousImageId });
			imageInspectMock.mockResolvedValueOnce({ Id: newImageId });

			await mechanizeDockerContainer(createLocalBuildApp());

			expect(getImageMock).toHaveBeenLastCalledWith(newImageId);
			expect(imageTagMock).toHaveBeenLastCalledWith({
				repo: "test-app",
				tag: "latest",
			});
		});
	});
});
