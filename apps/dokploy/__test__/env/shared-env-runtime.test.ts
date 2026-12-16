import type { ApplicationNested } from "@dokploy/server/utils/builders";
import { mechanizeDockerContainer } from "@dokploy/server/utils/builders";
import { getDockerCommand } from "@dokploy/server/utils/builders/docker-file";
import { getNixpacksCommand } from "@dokploy/server/utils/builders/nixpacks";
import { mechanizePreviewDockerContainer } from "@dokploy/server/utils/builders/preview";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { createServiceMock, getRemoteDockerMock } = vi.hoisted(() => {
	const inspect = vi.fn(async () => {
		throw new Error("service not found");
	});
	const createService = vi.fn(async (_opts: unknown) => undefined);
	const getRemoteDocker = vi.fn(async () => ({
		getService: vi.fn(() => ({ inspect })),
		createService,
		listTasks: vi.fn(async () => []),
	}));
	return {
		createServiceMock: createService,
		getRemoteDockerMock: getRemoteDocker,
	};
});

vi.mock("@dokploy/server/utils/servers/remote-docker", () => ({
	getRemoteDocker: getRemoteDockerMock,
}));

vi.mock("@dokploy/server/utils/docker/swarm-update", () => ({
	getSwarmServiceUpdateTimeoutMs: vi.fn(() => 120_000),
	waitForSwarmServiceUpdate: vi.fn(async () => undefined),
}));

vi.mock("@dokploy/server/services/preview-deployment", () => ({
	withPreviewDeploymentLock: async (
		_previewDeploymentId: string,
		mutate: () => Promise<true>,
	) => mutate(),
}));

const createApplication = (
	overrides: Partial<ApplicationNested> = {},
): ApplicationNested =>
	({
		applicationId: "app-1",
		appName: "test-app",
		buildType: "dockerfile",
		env: "LOG_LEVEL=debug\nPORT=3000",
		buildArgs: "NPM_TOKEN=abc",
		buildSecrets: "NPM_SECRET=xyz",
		createEnvFile: false,
		dockerfile: "Dockerfile",
		dockerContextPath: "",
		dockerBuildStage: "",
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
			env: "DB_HOST=db.internal",
			project: { env: null },
		},
		replicas: 1,
		stopGracePeriodSwarm: 0,
		shmSize: null,
		ulimitsSwarm: null,
		logDriverSwarm: null,
		serverId: "server-id",
		sharedEnvs: [
			"DATABASE_URL=postgres://${{environment.DB_HOST}}/app\nLOG_LEVEL=info",
		],
		...overrides,
	}) as unknown as ApplicationNested;

const containerEnv = () => {
	const [settings] = createServiceMock.mock.calls[0] as [
		{ TaskTemplate?: { ContainerSpec?: { Env?: string[] } } },
	];
	return settings.TaskTemplate?.ContainerSpec?.Env ?? [];
};

beforeEach(() => {
	createServiceMock.mockClear();
});

describe("shared env groups at runtime", () => {
	it("adds linked group vars to the container env", async () => {
		await mechanizeDockerContainer(createApplication());

		expect(containerEnv()).toEqual([
			"DATABASE_URL=postgres://db.internal/app",
			"LOG_LEVEL=debug",
			"PORT=3000",
		]);
	});

	it("keeps the container env the same when no group is linked", async () => {
		await mechanizeDockerContainer(createApplication({ sharedEnvs: [] }));

		expect(containerEnv()).toEqual(["LOG_LEVEL=debug", "PORT=3000"]);
	});

	it("keeps group vars out of preview containers", async () => {
		await mechanizePreviewDockerContainer(createApplication(), "preview-1");

		expect(containerEnv()).toEqual(["LOG_LEVEL=debug", "PORT=3000"]);
	});
});

const decodeEnvFile = (command: string) => {
	const encoded = /echo "([^"]*)" \| base64 -d >/.exec(command)?.[1] ?? "";
	return Buffer.from(encoded, "base64").toString("utf8");
};

describe("shared env groups at build time", () => {
	it("keeps group vars out of Dockerfile build args and secrets", () => {
		const command = getDockerCommand(createApplication());

		expect(command).toContain("--build-arg NPM_TOKEN\\=abc");
		expect(command).toContain("NPM_SECRET");
		expect(command).not.toContain("DATABASE_URL");
	});

	it("writes group vars to the Dockerfile .env file", () => {
		const command = getDockerCommand(
			createApplication({ createEnvFile: true }),
		);

		expect(decodeEnvFile(command).split("\n")).toEqual([
			"DATABASE_URL=postgres://db.internal/app",
			"LOG_LEVEL=debug",
			"PORT=3000",
		]);
	});

	it("passes group vars to Nixpacks as build env", () => {
		const command = getNixpacksCommand(
			createApplication({ buildType: "nixpacks" }),
		);

		expect(command).toContain("--env DATABASE_URL\\=");
		expect(command).toContain("db.internal");
		expect(command).toContain("--env LOG_LEVEL\\=debug");
		expect(command).not.toContain("LOG_LEVEL\\=info");
	});
});
