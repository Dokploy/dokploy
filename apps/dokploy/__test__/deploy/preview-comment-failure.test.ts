import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@dokploy/server/db", () => ({
	db: { query: { applications: { findFirst: vi.fn() } } },
}));

vi.mock("@dokploy/server/services/deployment", async (importOriginal) => ({
	...(await importOriginal<
		typeof import("@dokploy/server/services/deployment")
	>()),
	createDeploymentPreview: vi.fn(),
	updateDeploymentStatus: vi.fn(),
	writeDeploymentErrorLog: vi.fn(),
}));

vi.mock(
	"@dokploy/server/services/preview-deployment",
	async (importOriginal) => ({
		...(await importOriginal<
			typeof import("@dokploy/server/services/preview-deployment")
		>()),
		findPreviewDeploymentById: vi.fn(),
		updatePreviewDeployment: vi.fn(),
	}),
);

vi.mock("@dokploy/server/services/github", async (importOriginal) => ({
	...(await importOriginal<typeof import("@dokploy/server/services/github")>()),
	issueCommentExists: vi.fn(),
	updateIssueComment: vi.fn(),
}));

vi.mock("@dokploy/server/utils/providers/github", async (importOriginal) => ({
	...(await importOriginal<
		typeof import("@dokploy/server/utils/providers/github")
	>()),
	cloneGithubRepository: vi.fn(async () => "git clone;"),
}));

vi.mock("@dokploy/server/utils/builders", async (importOriginal) => ({
	...(await importOriginal<typeof import("@dokploy/server/utils/builders")>()),
	getBuildCommand: vi.fn(async () => "docker build ."),
}));

vi.mock("@dokploy/server/utils/builders/preview", () => ({
	mechanizePreviewDockerContainer: vi.fn(async () => true),
}));

vi.mock("@dokploy/server/utils/process/execAsync", async (importOriginal) => ({
	...(await importOriginal<
		typeof import("@dokploy/server/utils/process/execAsync")
	>()),
	execAsync: vi.fn(),
	execAsyncRemote: vi.fn(),
}));

import { db } from "@dokploy/server/db";
import {
	deployPreviewApplication,
	rebuildPreviewApplication,
} from "@dokploy/server/services/application";
import {
	createDeploymentPreview,
	updateDeploymentStatus,
} from "@dokploy/server/services/deployment";
import {
	issueCommentExists,
	updateIssueComment,
} from "@dokploy/server/services/github";
import {
	findPreviewDeploymentById,
	updatePreviewDeployment,
} from "@dokploy/server/services/preview-deployment";
import { execAsync } from "@dokploy/server/utils/process/execAsync";

const githubDown = new Error("connect ETIMEDOUT api.github.com");

const previewStatuses = () =>
	vi
		.mocked(updatePreviewDeployment)
		.mock.calls.map(([, data]) => data.previewStatus)
		.filter(Boolean);

const input = {
	applicationId: "app-1",
	titleLog: "Preview Deployment",
	descriptionLog: "",
	previewDeploymentId: "preview-1",
};

describe.each([
	["deployPreviewApplication", deployPreviewApplication],
	["rebuildPreviewApplication", rebuildPreviewApplication],
])("%s when the pull request comment cannot be updated", (_name, run) => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.spyOn(console, "error").mockImplementation(() => undefined);
		vi.mocked(db.query.applications.findFirst).mockResolvedValue({
			applicationId: "app-1",
			name: "web",
			appName: "web-abc",
			sourceType: "github",
			owner: "acme",
			repository: "web",
			githubId: "gh-1",
			serverId: null,
			buildServerId: null,
			previewEnv: "",
			previewBuildArgs: "",
			previewBuildSecrets: "",
		} as never);
		vi.mocked(createDeploymentPreview).mockResolvedValue({
			deploymentId: "dep-1",
			logPath: "/tmp/preview.log",
		} as never);
		vi.mocked(findPreviewDeploymentById).mockResolvedValue({
			previewDeploymentId: "preview-1",
			appName: "preview-web-abc",
			branch: "feature",
			pullRequestNumber: "7",
			pullRequestCommentId: "99",
			domain: { host: "pr-7.example.com", https: false, path: "/" },
		} as never);
		vi.mocked(issueCommentExists).mockResolvedValue(true);
		vi.mocked(execAsync).mockResolvedValue({ stdout: "", stderr: "" });
	});

	it("keeps a deployed build as done", async () => {
		vi.mocked(updateIssueComment)
			.mockResolvedValueOnce(undefined)
			.mockRejectedValue(githubDown);

		await expect(run(input)).resolves.toBe(true);

		expect(updateDeploymentStatus).toHaveBeenCalledWith("dep-1", "done");
		expect(updateDeploymentStatus).not.toHaveBeenCalledWith("dep-1", "error");
		expect(previewStatuses()).toEqual(["done"]);
	});

	it("marks a failed build as error", async () => {
		vi.mocked(execAsync).mockRejectedValue(new Error("docker build failed"));
		vi.mocked(updateIssueComment)
			.mockResolvedValueOnce(undefined)
			.mockRejectedValue(githubDown);

		await expect(run(input)).rejects.toThrow("docker build failed");

		expect(updateDeploymentStatus).toHaveBeenCalledWith("dep-1", "error");
		expect(previewStatuses()).toEqual(["error"]);
	});
});
