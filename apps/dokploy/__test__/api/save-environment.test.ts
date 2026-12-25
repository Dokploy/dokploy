import { beforeEach, describe, expect, it, vi } from "vitest";

const mockUpdateApplication = vi.hoisted(() => vi.fn());
const mockFindApplicationById = vi.hoisted(() => vi.fn());
const mockCheckServicePermissionAndAccess = vi.hoisted(() => vi.fn());

const noop = vi.fn();

vi.mock("@dokploy/server", () => ({
	__esModule: true,
	assertPreviewMatchesAuthSettings: noop,
	assertRepositorySourceAllowed: noop,
	assertServiceCredentialAccess: noop,
	checkServicePermissionAndAccess: mockCheckServicePermissionAndAccess,
	clearOldDeployments: noop,
	createApplication: noop,
	createDomain: noop,
	deleteAllMiddlewares: noop,
	disableHighAvailability: noop,
	enableHighAvailability: noop,
	findApplicationById: mockFindApplicationById,
	findEnvironmentById: noop,
	findPreviewDeploymentsByApplicationId: noop,
	findProjectById: noop,
	generateTraefikMeDomain: noop,
	getAccessibleServerIds: noop,
	getContainerLogs: noop,
	getForwardAuthSettings: noop,
	getHighAvailabilityReplicas: noop,
	getHighAvailabilityStatus: noop,
	getWebServerSettings: noop,
	IS_CLOUD: false,
	mechanizeDockerContainer: noop,
	readConfig: noop,
	readRemoteConfig: noop,
	rebalanceHighAvailability: noop,
	removeDeployments: noop,
	removeDirectoryCode: noop,
	removePreviewDeployment: noop,
	removeService: noop,
	removeTraefikConfig: noop,
	startService: noop,
	startServiceRemote: noop,
	stopService: noop,
	stopServiceRemote: noop,
	unzipDrop: noop,
	updateApplication: mockUpdateApplication,
	updateApplicationStatus: noop,
	updateDeploymentStatus: noop,
	writeConfig: noop,
	writeConfigRemote: noop,
}));

vi.mock("@dokploy/server/db", () => ({
	__esModule: true,
	db: {},
}));

vi.mock("@dokploy/server/services/git-provider", () => ({
	__esModule: true,
	canEditDeployGitSource: noop,
}));

vi.mock("@dokploy/server/services/permission", () => ({
	__esModule: true,
	checkServicePermissionAndAccess: mockCheckServicePermissionAndAccess,
}));

vi.mock("@/server/queues/queueSetup", () => ({
	__esModule: true,
	myQueue: { add: noop },
	cleanQueuesByApplication: noop,
	killDockerBuild: noop,
}));

vi.mock("@/server/utils/deploy", () => ({
	__esModule: true,
	deploy: noop,
	cancelDeployment: noop,
}));

vi.mock("@/server/api/utils/audit", () => ({
	__esModule: true,
	audit: noop,
}));

const { applicationRouter } = await import("@/server/api/routers/application");

const caller = applicationRouter.createCaller({
	session: { activeOrganizationId: "org-1" },
	user: { id: "user-1", email: "user@example.com", role: "owner" },
} as Parameters<typeof applicationRouter.createCaller>[0]);

describe("application.saveEnvironment", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mockFindApplicationById.mockResolvedValue({
			applicationId: "app-1",
			appName: "app",
		});
	});

	it("skips the update when no environment field is supplied", async () => {
		await expect(
			caller.saveEnvironment({ applicationId: "app-1" }),
		).resolves.toBe(true);

		expect(mockUpdateApplication).not.toHaveBeenCalled();
	});

	it("writes only the fields that were supplied", async () => {
		await expect(
			caller.saveEnvironment({ applicationId: "app-1", env: "A=1" }),
		).resolves.toBe(true);

		expect(mockUpdateApplication).toHaveBeenCalledWith("app-1", {
			env: "A=1",
		});
	});
});
