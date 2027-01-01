import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	execAsync: vi.fn(),
	execAsyncRemote: vi.fn(),
	updateApplicationStatus: vi.fn(),
	findApplicationById: vi.fn(),
}));

vi.mock("@dokploy/server/utils/process/execAsync", () => ({
	execAsync: mocks.execAsync,
	execAsyncRemote: mocks.execAsyncRemote,
}));

vi.mock("@dokploy/server/services/permission", () => ({
	checkServicePermissionAndAccess: vi.fn(async () => undefined),
}));

// The router gets its helpers from the package index: keep the real stop helpers so the
// test covers what happens when `docker service scale` fails.
vi.mock("@dokploy/server/index", async () => {
	const docker = await vi.importActual<
		typeof import("@dokploy/server/utils/docker/utils")
	>("@dokploy/server/utils/docker/utils");
	return {
		IS_CLOUD: false,
		stopService: docker.stopService,
		stopServiceRemote: docker.stopServiceRemote,
		findApplicationById: mocks.findApplicationById,
		updateApplicationStatus: mocks.updateApplicationStatus,
	};
});

vi.mock("@dokploy/server/lib/auth", () => ({
	validateRequest: vi.fn(),
}));

vi.mock("@/server/api/utils/audit", () => ({
	audit: vi.fn(async () => undefined),
}));

const { ExecError } = await import("@dokploy/server/utils/process/ExecError");
const { stopService, stopServiceRemote } = await import(
	"@dokploy/server/utils/docker/utils"
);
const { applicationRouter } = await import("@/server/api/routers/application");

const caller = applicationRouter.createCaller({
	session: { activeOrganizationId: "org-1" },
	user: { id: "user-1", email: "user@example.com", role: "owner" },
} as Parameters<typeof applicationRouter.createCaller>[0]);

const scaleFailed = () =>
	new ExecError("Remote command failed with exit code 1", {
		command: "docker service scale example-app=0 ",
		exitCode: 1,
	});

beforeEach(() => {
	vi.clearAllMocks();
	vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("stopService / stopServiceRemote", () => {
	it("rejects when the local scale command fails", async () => {
		mocks.execAsync.mockRejectedValue(scaleFailed());
		await expect(stopService("example-app")).rejects.toThrow("exit code 1");
	});

	it("rejects when the remote scale command fails", async () => {
		mocks.execAsyncRemote.mockRejectedValue(scaleFailed());
		await expect(stopServiceRemote("server-1", "example-app")).rejects.toThrow(
			"exit code 1",
		);
	});

	it("resolves when the scale command succeeds", async () => {
		mocks.execAsyncRemote.mockResolvedValue({ stdout: "", stderr: "" });
		await expect(
			stopServiceRemote("server-1", "example-app"),
		).resolves.toBeUndefined();
		expect(mocks.execAsyncRemote).toHaveBeenCalledWith(
			"server-1",
			"docker service scale example-app=0 ",
		);
	});
});

describe("application.stop", () => {
	beforeEach(() => {
		mocks.findApplicationById.mockResolvedValue({
			applicationId: "app-1",
			appName: "example-app",
			serverId: "server-1",
		});
	});

	it("fails and leaves the status alone when the service could not be stopped", async () => {
		mocks.execAsyncRemote.mockRejectedValue(scaleFailed());

		await expect(caller.stop({ applicationId: "app-1" })).rejects.toThrow();
		expect(mocks.updateApplicationStatus).not.toHaveBeenCalled();
	});

	it("marks the application idle once the service is stopped", async () => {
		mocks.execAsyncRemote.mockResolvedValue({ stdout: "", stderr: "" });

		await caller.stop({ applicationId: "app-1" });
		expect(mocks.updateApplicationStatus).toHaveBeenCalledWith("app-1", "idle");
	});
});
