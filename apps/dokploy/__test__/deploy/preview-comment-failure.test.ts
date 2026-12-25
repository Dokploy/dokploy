import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@dokploy/server/db", () => ({
	db: {
		query: {
			applications: { findFirst: vi.fn() },
			github: {
				findFirst: async () => ({
					githubAppId: 1,
					githubPrivateKey: "key",
					githubInstallationId: "1",
				}),
			},
		},
	},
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

const { updateComment, createComment } = vi.hoisted(() => ({
	updateComment: vi.fn(),
	createComment: vi.fn(),
}));

vi.mock("octokit", () => ({
	Octokit: class {
		rest = { issues: { updateComment, createComment } };
	},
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
			mounts: [],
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
		updateComment.mockRejectedValue(githubDown);
		vi.mocked(execAsync).mockResolvedValue({ stdout: "", stderr: "" });
	});

	it("keeps a deployed build as done", async () => {
		await expect(run(input)).resolves.toBe(true);

		expect(updateDeploymentStatus).toHaveBeenCalledWith("dep-1", "done");
		expect(updateDeploymentStatus).not.toHaveBeenCalledWith("dep-1", "error");
		expect(updateComment).toHaveBeenCalledTimes(2);
		expect(previewStatuses()).toEqual(["done"]);
	});

	it("marks a failed build as error", async () => {
		vi.mocked(execAsync).mockRejectedValue(new Error("docker build failed"));
		await expect(run(input)).rejects.toThrow("docker build failed");

		expect(updateDeploymentStatus).toHaveBeenCalledWith("dep-1", "error");
		expect(previewStatuses()).toEqual(["error"]);
	});

	it("recreates a deleted comment once and keeps using it", async () => {
		updateComment
			.mockRejectedValueOnce(
				Object.assign(new Error("Not Found"), { status: 404 }),
			)
			.mockResolvedValue(undefined);
		createComment.mockResolvedValue({ data: { id: 100 } });

		await expect(run(input)).resolves.toBe(true);

		expect(createComment).toHaveBeenCalledTimes(1);
		expect(updateComment).toHaveBeenLastCalledWith(
			expect.objectContaining({ comment_id: 100 }),
		);
	});
});
