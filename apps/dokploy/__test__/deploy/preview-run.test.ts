import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@dokploy/server/db", () => ({
	db: { query: { applications: { findFirst: vi.fn() } } },
}));
vi.mock("@dokploy/server/services/deployment", async (importOriginal) => ({
	...(await importOriginal<
		typeof import("@dokploy/server/services/deployment")
	>()),
	createDeploymentPreview: async () => ({
		deploymentId: "dep-1",
		logPath: "/tmp/preview.log",
	}),
	updateDeploymentStatus: vi.fn(),
	writeDeploymentErrorLog: vi.fn(),
}));
vi.mock("@dokploy/server/services/preview-deployment", () => ({
	assertPreviewSource: vi.fn(),
	findPreviewDeploymentById: vi.fn(),
	updatePreviewDeployment: vi.fn(),
	withPreviewDeploymentLock: vi.fn(),
}));
vi.mock("@dokploy/server/services/github", () => ({
	commentPreviewStatus: vi.fn(),
	findGithubById: vi.fn(),
}));
vi.mock("@dokploy/server/utils/providers/gitlab", async (importOriginal) => ({
	...(await importOriginal<object>()),
	cloneGitlabRepository: vi.fn(async () => "git clone;"),
}));
vi.mock("@dokploy/server/utils/builders", async (importOriginal) => ({
	...(await importOriginal<object>()),
	getBuildCommand: vi.fn(async () => "docker build .;"),
}));
vi.mock("@dokploy/server/utils/builders/preview", () => ({
	mechanizePreviewDockerContainer: vi.fn(async () => true),
}));
vi.mock("@dokploy/server/utils/process/execAsync", async (importOriginal) => ({
	...(await importOriginal<object>()),
	execAsync: vi.fn(),
}));

import { db } from "@dokploy/server/db";
import {
	deployPreviewApplication,
	rebuildPreviewApplication,
} from "@dokploy/server/services/application";
import { findPreviewDeploymentById } from "@dokploy/server/services/preview-deployment";
import { mechanizePreviewDockerContainer } from "@dokploy/server/utils/builders/preview";
import { withImageTag } from "@dokploy/server/utils/image-tag";
import { execAsync } from "@dokploy/server/utils/process/execAsync";
import { cloneGitlabRepository } from "@dokploy/server/utils/providers/gitlab";

const job = {
	applicationId: "app-1",
	titleLog: "",
	descriptionLog: "",
	previewDeploymentId: "preview-1",
};

const mounts = [
	{ type: "volume", volumeName: "data", mountPath: "/data" },
	{ type: "bind", hostPath: "/srv/prod", mountPath: "/srv" },
	{ type: "file", filePath: "app.conf", mountPath: "/app.conf" },
];

const setup = (previewIsolatedVolumes: boolean, overrides = {}) =>
	vi.mocked(db.query.applications.findFirst).mockResolvedValue({
		applicationId: "app-1",
		appName: "web-abc",
		sourceType: "gitlab",
		gitlabBranch: "main",
		serverId: null,
		buildServerId: null,
		previewIsolatedVolumes,
		previewEnv: null,
		ports: [{ publishedPort: 8080 }],
		mounts,
		...overrides,
	} as never);

const deployed = () =>
	vi.mocked(mechanizePreviewDockerContainer).mock.calls[0]?.[0];

const commands = () =>
	vi.mocked(execAsync).mock.calls.map(([command]) => command);

describe("branch previews", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.mocked(execAsync).mockResolvedValue({ stdout: "", stderr: "" });
		vi.mocked(findPreviewDeploymentById).mockResolvedValue({
			previewDeploymentId: "preview-1",
			appName: "preview-web-abc-x1",
			branch: "feature",
			domain: { host: "preview.example.com" },
		} as never);
		setup(true);
	});

	it("clones the preview branch with the application's own provider", async () => {
		await deployPreviewApplication(job);

		expect(cloneGitlabRepository).toHaveBeenCalledWith(
			expect.objectContaining({
				appName: "preview-web-abc-x1",
				gitlabBranch: "feature",
			}),
		);
		expect(deployed()).toMatchObject({
			env: "\nDOKPLOY_DEPLOY_URL=preview.example.com",
			ports: [],
		});
	});

	it("keeps production data out of isolated previews", async () => {
		await deployPreviewApplication(job);

		expect(deployed()?.mounts).toEqual([
			{ ...mounts[0], volumeName: "preview-web-abc-x1-data" },
			mounts[2],
		]);
		expect(
			commands().some((command) =>
				/cp -a .*web-abc\/files\/\. .*preview-web-abc-x1\/files/.test(command),
			),
		).toBe(true);
	});

	it("shares the application's mounts when isolation is off", async () => {
		setup(false);
		await deployPreviewApplication(job);

		expect(deployed()?.mounts).toEqual(mounts);
	});

	it("doesn't publish the ports of the Swarm endpoint", async () => {
		setup(true, {
			endpointSpecSwarm: { Mode: "vip", Ports: [{ PublishedPort: 8080 }] },
		});
		await deployPreviewApplication(job);

		expect(deployed()?.endpointSpecSwarm).toEqual({ Mode: "vip", Ports: [] });
	});

	it("rebuilds without cloning when the code is there", async () => {
		await rebuildPreviewApplication(job);

		expect(cloneGitlabRepository).not.toHaveBeenCalled();
	});

	it("clones on rebuild when the first clone never finished", async () => {
		vi.mocked(execAsync).mockRejectedValueOnce(new Error("not a repository"));
		await rebuildPreviewApplication(job);

		expect(cloneGitlabRepository).toHaveBeenCalledTimes(1);
	});

	it.each([deployPreviewApplication, rebuildPreviewApplication])(
		"pulls and runs the preview tag of a Docker image",
		async (run) => {
			setup(true, { sourceType: "docker", dockerImage: "acme/web:latest" });
			vi.mocked(findPreviewDeploymentById).mockResolvedValue({
				previewDeploymentId: "preview-1",
				appName: "preview-web-abc-x1",
				imageTag: "pr-42",
				domain: { host: "preview.example.com" },
			} as never);
			await run(job);

			expect(commands()[0]).toContain("docker pull acme/web\\:pr-42");
			expect(deployed()?.dockerImage).toBe("acme/web:pr-42");
		},
	);
});

describe("withImageTag", () => {
	it.each([
		["nginx", "nginx:pr-1"],
		["ghcr.io/acme/web:latest", "ghcr.io/acme/web:pr-1"],
		["registry:5000/web", "registry:5000/web:pr-1"],
		["registry:5000/acme/web:1.2", "registry:5000/acme/web:pr-1"],
		["acme/web@sha256:abc", "acme/web:pr-1"],
		["registry:5000/web:1.2@sha256:abc", "registry:5000/web:pr-1"],
	])("%s", (image, expected) => {
		expect(withImageTag(image, "pr-1")).toBe(expected);
	});
});
