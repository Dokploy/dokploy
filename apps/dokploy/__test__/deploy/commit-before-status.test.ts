import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@dokploy/server/db", () => {
	const chain: any = {
		set: () => chain,
		where: () => chain,
		returning: async () => [{}],
	};
	return {
		db: {
			update: () => chain,
			query: {
				applications: { findFirst: vi.fn() },
				compose: { findFirst: vi.fn() },
				patch: { findMany: async () => [] },
			},
		},
	};
});

vi.mock("@dokploy/server/services/admin", () => ({
	getDokployUrl: async () => "http://localhost:3000",
}));

vi.mock("@dokploy/server/services/deployment", () => ({
	appendDeploymentLog: vi.fn(),
	createDeployment: vi.fn(),
	createDeploymentCompose: vi.fn(),
	updateDeployment: vi.fn(),
	updateDeploymentStatus: vi.fn(),
	writeDeploymentErrorLog: vi.fn(),
}));

vi.mock("@dokploy/server/services/registry", async (importOriginal) => ({
	...(await importOriginal<
		typeof import("@dokploy/server/services/registry")
	>()),
	loginOrganizationRegistries: vi.fn(),
}));

vi.mock("@dokploy/server/services/resource-limit-profile", () => ({
	assertComposeCommandAllowed: vi.fn(),
	enforceComposeResourceLimits: async () => [],
	resolveServiceResources: async () => ({ adjustments: [] }),
}));

vi.mock("@dokploy/server/utils/builders", () => ({
	getBuildCommand: async () => "build",
	mechanizeDockerContainer: vi.fn(),
}));

vi.mock("@dokploy/server/utils/builders/compose", () => ({
	getBuildComposeCommand: async () => "build",
}));

vi.mock("@dokploy/server/utils/notifications/build-error", () => ({
	sendBuildErrorNotifications: vi.fn(),
}));

vi.mock("@dokploy/server/utils/notifications/build-success", () => ({
	sendBuildSuccessNotifications: vi.fn(),
}));

vi.mock("@dokploy/server/utils/process/execAsync", async (importOriginal) => ({
	...(await importOriginal<
		typeof import("@dokploy/server/utils/process/execAsync")
	>()),
	execAsync: vi.fn(),
}));

vi.mock("@dokploy/server/utils/providers/git", () => ({
	cloneGitRepository: async () => "clone;",
	getGitCommitInfo: vi.fn(),
}));

import { db } from "@dokploy/server/db";
import { deployApplication } from "@dokploy/server/services/application";
import { deployCompose } from "@dokploy/server/services/compose";
import {
	createDeployment,
	createDeploymentCompose,
	updateDeployment,
	updateDeploymentStatus,
} from "@dokploy/server/services/deployment";
import { sendBuildErrorNotifications } from "@dokploy/server/utils/notifications/build-error";
import { sendBuildSuccessNotifications } from "@dokploy/server/utils/notifications/build-success";
import { execAsync } from "@dokploy/server/utils/process/execAsync";
import { getGitCommitInfo } from "@dokploy/server/utils/providers/git";

const service = {
	applicationId: "app-1",
	composeId: "compose-1",
	name: "Web",
	appName: "web-abc",
	sourceType: "git",
	composeType: "docker-compose",
	serverId: null,
	buildServerId: null,
	environmentId: "env-1",
	environment: {
		projectId: "project-1",
		name: "production",
		project: {
			projectId: "project-1",
			name: "Project",
			organizationId: "org-1",
		},
	},
	domains: [],
};

const deployments = [
	{
		type: "application",
		deploy: () =>
			deployApplication({
				applicationId: "app-1",
				titleLog: "Manual deployment",
				descriptionLog: "",
			}),
	},
	{
		type: "compose",
		deploy: () =>
			deployCompose({
				composeId: "compose-1",
				titleLog: "Manual deployment",
				descriptionLog: "",
			}),
	},
];

let events: string[] = [];

const mockService = (overrides = {}) => {
	const row = { ...service, ...overrides } as any;
	vi.mocked(db.query.applications.findFirst).mockResolvedValue(row);
	vi.mocked(db.query.compose.findFirst).mockResolvedValue(row);
};

const failBuild = () =>
	vi.mocked(execAsync).mockRejectedValue(new Error("Build failed"));

describe.each(deployments)("$type deployment commit", ({ deploy }) => {
	beforeEach(() => {
		vi.clearAllMocks();
		events = [];
		mockService();
		const deployment = {
			deploymentId: "deployment-1",
			logPath: "/tmp/deploy.log",
		} as any;
		vi.mocked(createDeployment).mockResolvedValue(deployment);
		vi.mocked(createDeploymentCompose).mockResolvedValue(deployment);
		vi.mocked(execAsync).mockResolvedValue({ stdout: "", stderr: "" });
		vi.mocked(getGitCommitInfo).mockResolvedValue({
			hash: "abc123",
			message: "Ship it",
		});
		vi.mocked(updateDeployment).mockImplementation(async (_, data) => {
			events.push(`${data.title} | ${data.description}`);
			return [];
		});
		vi.mocked(updateDeploymentStatus).mockImplementation(async (_, status) => {
			events.push(`status ${status}`);
			return [];
		});
		vi.mocked(sendBuildSuccessNotifications).mockImplementation(async () => {
			events.push("notify success");
		});
		vi.mocked(sendBuildErrorNotifications).mockImplementation(async () => {
			events.push("notify error");
		});
	});

	it("is saved before the deployment is marked as done", async () => {
		await deploy();

		expect(events).toEqual([
			"Ship it | Commit: abc123",
			"status done",
			"notify success",
		]);
	});

	it("is saved before the deployment is marked as failed", async () => {
		failBuild();

		await expect(deploy()).rejects.toThrow("Build failed");

		expect(events).toEqual([
			"Ship it | Commit: abc123",
			"status error",
			"notify error",
		]);
	});

	it("does not keep the deployment from finishing when it cannot be read", async () => {
		vi.mocked(getGitCommitInfo).mockResolvedValue(null);

		await deploy();

		expect(events).toEqual(["status done", "notify success"]);
	});
});

describe("sources without a commit", () => {
	it.each([
		{ ...deployments[0]!, sourceType: "docker" },
		{ ...deployments[0]!, sourceType: "drop" },
		{ ...deployments[1]!, sourceType: "raw" },
	])("are not read for $type from $sourceType", async (source) => {
		vi.clearAllMocks();
		mockService({
			sourceType: source.sourceType,
			dockerImage: "nginx",
			composeFile: "services: {}",
		});

		await source.deploy();

		expect(getGitCommitInfo).not.toHaveBeenCalled();
		expect(updateDeploymentStatus).toHaveBeenCalledWith("deployment-1", "done");
	});
});
