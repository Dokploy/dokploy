import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@dokploy/server/db", () => {
	const chain: Record<string, unknown> = {};
	Object.assign(chain, {
		set: () => chain,
		where: () => chain,
		returning: async () => [],
	});
	return {
		db: {
			update: () => chain,
			query: { applications: { findFirst: vi.fn() } },
		},
	};
});

vi.mock("@dokploy/server/services/admin", () => ({
	getDokployUrl: vi.fn().mockResolvedValue("http://localhost:3000"),
}));

vi.mock("@dokploy/server/services/deployment", async () => {
	const actual = await vi.importActual<
		typeof import("@dokploy/server/services/deployment")
	>("@dokploy/server/services/deployment");
	return {
		...actual,
		createDeployment: vi.fn(),
		updateDeploymentStatus: vi.fn(),
		writeDeploymentErrorLog: vi.fn(),
	};
});

vi.mock("@dokploy/server/utils/providers/docker", () => ({
	buildRemoteDocker: vi.fn().mockResolvedValue("docker pull nginx;"),
}));

vi.mock("@dokploy/server/utils/notifications/build-success", () => ({
	sendBuildSuccessNotifications: vi.fn(),
}));

vi.mock("@dokploy/server/utils/notifications/build-error", () => ({
	sendBuildErrorNotifications: vi.fn(),
}));

vi.mock("@dokploy/server/utils/process/execAsync", async () => {
	const actual = await vi.importActual<
		typeof import("@dokploy/server/utils/process/execAsync")
	>("@dokploy/server/utils/process/execAsync");
	return { ...actual, execAsync: vi.fn(), execAsyncRemote: vi.fn() };
});

vi.mock("@dokploy/server/utils/builders", async () => {
	const actual = await vi.importActual<
		typeof import("@dokploy/server/utils/builders")
	>("@dokploy/server/utils/builders");
	return {
		...actual,
		getBuildCommand: vi.fn().mockResolvedValue(""),
		mechanizeDockerContainer: vi.fn(),
	};
});

import { db } from "@dokploy/server/db";
import { deployApplication } from "@dokploy/server/services/application";
import { createDeployment } from "@dokploy/server/services/deployment";
import { mechanizeDockerContainer } from "@dokploy/server/utils/builders";
import { execAsync } from "@dokploy/server/utils/process/execAsync";

const application = {
	applicationId: "app-1",
	name: "web",
	appName: "web-abc",
	sourceType: "docker",
	serverId: null,
	buildServerId: null,
	environmentId: "env-1",
	environment: {
		name: "production",
		projectId: "proj-1",
		project: { name: "proj", organizationId: "org-1" },
	},
	domains: [],
};

describe("deployApplication racing with application.delete", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.mocked(db.query.applications.findFirst).mockResolvedValue(
			application as never,
		);
		vi.mocked(createDeployment).mockResolvedValue({
			deploymentId: "dep-1",
			logPath: "/tmp/app.log",
		} as never);
	});

	it("does not create the service of an application that was deleted during the build", async () => {
		// application.delete removes the row and the swarm service; it only drops WAITING jobs, so this active job keeps going.
		vi.mocked(execAsync).mockImplementation((async () => {
			vi.mocked(db.query.applications.findFirst).mockResolvedValue(undefined);
			return { stdout: "", stderr: "" };
		}) as never);

		await deployApplication({
			applicationId: "app-1",
			titleLog: "Manual deployment",
			descriptionLog: "",
		}).catch(() => undefined);

		expect(execAsync).toHaveBeenCalledTimes(1);
		expect(mechanizeDockerContainer).not.toHaveBeenCalled();
	});

	it("creates the service when the application still exists (control)", async () => {
		vi.mocked(execAsync).mockResolvedValue({ stdout: "", stderr: "" } as never);

		await deployApplication({
			applicationId: "app-1",
			titleLog: "Manual deployment",
			descriptionLog: "",
		});

		expect(mechanizeDockerContainer).toHaveBeenCalledTimes(1);
	});
});
