import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	findDeploymentById: vi.fn(),
	findApplicationById: vi.fn(),
	getRemoteDocker: vi.fn(),
	calculateServiceResources: vi.fn(),
	withResolvedVaultRefs: vi.fn(),
	resolveServiceNetworks: vi.fn(),
	generateConfigContainer: vi.fn(),
	generateVolumeMounts: vi.fn(),
	generateBindMounts: vi.fn(),
	prepareEnvironmentVariables: vi.fn(),
	findRollback: vi.fn(),
}));

vi.mock("@dokploy/server/db", () => ({
	db: {
		query: {
			rollbacks: {
				findFirst: mocks.findRollback,
			},
		},
	},
}));

vi.mock("@dokploy/server/services/application", () => ({
	findApplicationById: mocks.findApplicationById,
}));

vi.mock("@dokploy/server/services/deployment", () => ({
	findDeploymentById: mocks.findDeploymentById,
}));

vi.mock("@dokploy/server/services/registry", () => ({
	dockerLogin: vi.fn(),
	findRegistryByIdWithCredentials: vi.fn(),
}));

vi.mock("@dokploy/server/services/resource-limit-profile", () => ({
	calculateServiceResources: mocks.calculateServiceResources,
}));

vi.mock("@dokploy/server/services/network", () => ({
	resolveServiceNetworks: mocks.resolveServiceNetworks,
}));

vi.mock("@dokploy/server/utils/cluster/upload", () => ({
	getRegistryTag: vi.fn(),
}));

vi.mock("@dokploy/server/utils/docker/utils", () => ({
	generateBindMounts: mocks.generateBindMounts,
	generateConfigContainer: mocks.generateConfigContainer,
	generateVolumeMounts: mocks.generateVolumeMounts,
	prepareEnvironmentVariables: mocks.prepareEnvironmentVariables,
}));

vi.mock("@dokploy/server/utils/servers/remote-docker", () => ({
	getRemoteDocker: mocks.getRemoteDocker,
}));

vi.mock("@dokploy/server/utils/vault", () => ({
	withResolvedVaultRefs: mocks.withResolvedVaultRefs,
}));

import { rollback } from "@dokploy/server/services/rollbacks";

describe("application rollback GPU resources", () => {
	beforeEach(() => {
		for (const mock of Object.values(mocks)) mock.mockReset();
		mocks.calculateServiceResources.mockResolvedValue({
			Reservations: { MemoryBytes: 1024 },
		});
		mocks.withResolvedVaultRefs.mockImplementation(async (value) => value);
		mocks.resolveServiceNetworks.mockResolvedValue({});
		mocks.generateConfigContainer.mockReturnValue({});
		mocks.generateVolumeMounts.mockReturnValue([]);
		mocks.generateBindMounts.mockReturnValue([]);
		mocks.prepareEnvironmentVariables.mockReturnValue([]);
	});

	it("keeps reserved GPUs when rolling back to a snapshot", async () => {
		const fullContext = {
			appName: "gpu-app",
			env: "",
			mounts: [],
			ports: [],
			gpuCount: 2,
			environment: {
				env: "",
				project: { env: "", organizationId: "org-1" },
			},
		};
		mocks.findRollback.mockResolvedValue({
			deploymentId: "deployment-1",
			image: "image:tag",
			fullContext,
		});
		mocks.findDeploymentById.mockResolvedValue({ applicationId: "app-1" });
		mocks.findApplicationById.mockResolvedValue({
			appName: "gpu-app",
			serverId: "server-1",
			resourceLimitsOverride: false,
			memoryLimit: null,
			memoryReservation: null,
			cpuLimit: null,
			cpuReservation: null,
		});
		const update = vi.fn(
			async (_options: {
				TaskTemplate?: {
					Resources?: {
						Reservations?: Record<string, unknown>;
					};
				};
			}) => undefined,
		);
		const inspect = vi.fn(async () => ({
			Version: { Index: "1" },
			Spec: { TaskTemplate: { ForceUpdate: 0 } },
		}));
		mocks.getRemoteDocker.mockResolvedValue({
			getService: vi.fn(() => ({ inspect, update })),
			createService: vi.fn(),
		});

		await rollback("rollback-1");

		expect(update).toHaveBeenCalledTimes(1);
		const spec = update.mock.calls[0]?.[0];
		expect(spec?.TaskTemplate?.Resources?.Reservations).toEqual({
			MemoryBytes: 1024,
			GenericResources: [{ DiscreteResourceSpec: { Kind: "GPU", Value: 2 } }],
		});
	});
});
