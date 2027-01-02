import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	createService: vi.fn(),
	updateService: vi.fn(),
	inspectService: vi.fn(),
}));

vi.mock("@dokploy/server/services/resource-limit-profile", () => ({
	calculateServiceResources: vi.fn(async () => ({})),
}));
vi.mock("@dokploy/server/services/network", () => ({
	resolveServiceNetworks: vi.fn(async () => []),
}));
vi.mock("@dokploy/server/utils/docker/dokploy-labels", () => ({
	buildDokployLabels: vi.fn(() => ({})),
}));
vi.mock("@dokploy/server/utils/docker/utils", () => ({
	generateBindMounts: vi.fn(() => []),
	generateConfigContainer: vi.fn(() => ({
		HealthCheck: undefined,
		RestartPolicy: undefined,
		Placement: undefined,
		Labels: {},
		Mode: undefined,
		RollbackConfig: undefined,
		UpdateConfig: undefined,
		StopGracePeriod: undefined,
		EndpointSpec: undefined,
		Ulimits: undefined,
		LogDriver: undefined,
	})),
	generateFileMounts: vi.fn(() => []),
	generateShmMount: vi.fn(() => []),
	generateVolumeMounts: vi.fn(() => []),
	prepareEnvironmentVariables: vi.fn(() => []),
}));
vi.mock("@dokploy/server/utils/servers/remote-docker", () => ({
	getRemoteDocker: vi.fn(async () => ({
		getService: vi.fn(() => ({
			inspect: mocks.inspectService,
			update: mocks.updateService,
		})),
		createService: mocks.createService,
	})),
}));
vi.mock("@dokploy/server/utils/vault", () => ({
	withResolvedVaultRefs: vi.fn(async (redis: unknown) => redis),
}));

const { buildRedis } = await import("@dokploy/server/utils/databases/redis");

const PASSWORD = "s3cret-password";

const makeRedis = (overrides: Record<string, unknown> = {}) =>
	({
		appName: "redis-test",
		env: null,
		externalPort: null,
		dockerImage: "redis:7",
		databasePassword: PASSWORD,
		command: null,
		args: null,
		mounts: [],
		shmSize: null,
		serverId: null,
		redisId: "redis-1",
		name: "redis",
		environmentId: "env-1",
		projectId: "project-1",
		updateConfigSwarm: null,
		environment: {
			env: null,
			project: {
				env: null,
				name: "project",
				organizationId: "org-1",
			},
		},
		...overrides,
	}) as unknown as Parameters<typeof buildRedis>[0];

const buildContainerSpec = async (overrides: Record<string, unknown> = {}) => {
	await buildRedis(makeRedis(overrides));
	expect(mocks.createService).toHaveBeenCalledTimes(1);
	return mocks.createService.mock.calls[0]?.[0]?.TaskTemplate
		?.ContainerSpec as {
		Command?: string[];
		Args?: string[];
	};
};

beforeEach(() => {
	for (const mock of Object.values(mocks)) mock.mockReset();
	mocks.inspectService.mockRejectedValue(new Error("service not found"));
	mocks.updateService.mockResolvedValue(undefined);
	mocks.createService.mockResolvedValue(undefined);
});

describe("buildRedis startup command", () => {
	it("execs redis-server as PID 1 for the default command", async () => {
		const spec = await buildContainerSpec();

		expect(spec.Command).toEqual(["/bin/sh"]);
		expect(spec.Args).toEqual([
			"-c",
			`exec redis-server --requirepass ${PASSWORD}`,
		]);
	});

	it("keeps a custom command unchanged without the default exec wrapper", async () => {
		const spec = await buildContainerSpec({
			command: "redis-server --appendonly yes",
		});

		expect(spec.Command).toEqual(["redis-server", "--appendonly", "yes"]);
		expect(spec.Args).toBeUndefined();
		expect(spec.Command).not.toContain("/bin/sh");
		expect(JSON.stringify(spec)).not.toContain("exec redis-server");
	});

	it("keeps custom args unchanged without the default exec wrapper", async () => {
		const spec = await buildContainerSpec({
			args: ["--appendonly", "yes"],
		});

		expect(spec.Command).toBeUndefined();
		expect(spec.Args).toEqual(["--appendonly", "yes"]);
		expect(JSON.stringify(spec)).not.toContain("exec redis-server");
	});

	it("preserves both custom command and custom args", async () => {
		const spec = await buildContainerSpec({
			command: "redis-server --port 6380",
			args: ["--appendonly", "yes"],
		});

		expect(spec.Command).toEqual(["redis-server", "--port", "6380"]);
		expect(spec.Args).toEqual(["--appendonly", "yes"]);
		expect(JSON.stringify(spec)).not.toContain("exec redis-server");
	});
});
