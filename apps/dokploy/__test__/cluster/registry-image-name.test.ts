import { db } from "@dokploy/server/db";
import { apiUpdateApplication } from "@dokploy/server/db/schema";
import {
	getRegistryRepositoryImageName,
	getRegistryTag,
	getRollbackRegistryImageName,
	uploadImageRemoteCommand,
} from "@dokploy/server/utils/cluster/upload";
import { describe, expect, it, vi } from "vitest";

const gitlabRegistry = {
	registryId: "test-registry-id",
	registryName: "GitLab",
	username: "oauth2",
	password: "test-password",
	registryUrl: "registry.gitlab.com",
	registryType: "cloud" as const,
	imagePrefix: "mygroup",
	createdAt: new Date().toISOString(),
	organizationId: "test-org-id",
};

const uploadApplication = (registryImageName: string | null) =>
	({
		applicationId: "test-application-id",
		appName: "app-shiny-happy-node-a1b2c3",
		sourceType: "gitlab",
		dockerImage: null,
		registryImageName,
		registry: gitlabRegistry,
		buildRegistry: null,
		rollbackRegistry: null,
		rollbackActive: false,
	}) as never;

describe("GitLab Container Registry image name (#4293)", () => {
	it("uses the app name (with its random suffix) by default", () => {
		const imageName = getRegistryRepositoryImageName({
			appName: "app-shiny-happy-node-a1b2c3",
			sourceType: "gitlab",
			dockerImage: null,
			registryImageName: null,
		});
		expect(imageName).toBe("app-shiny-happy-node-a1b2c3:latest");
		expect(getRegistryTag(gitlabRegistry, imageName)).toBe(
			"registry.gitlab.com/mygroup/app-shiny-happy-node-a1b2c3:latest",
		);
	});

	it("pushes to the explicit repository name instead of the suffixed app name", () => {
		const imageName = getRegistryRepositoryImageName({
			appName: "app-shiny-happy-node-a1b2c3",
			sourceType: "gitlab",
			dockerImage: null,
			registryImageName: "my-project",
		});
		expect(imageName).toBe("my-project:latest");
		expect(getRegistryTag(gitlabRegistry, imageName)).toBe(
			"registry.gitlab.com/mygroup/my-project:latest",
		);
	});

	it("keeps the requested tag for rollback images", () => {
		const imageName = getRegistryRepositoryImageName(
			{
				appName: "app-shiny-happy-node-a1b2c3",
				sourceType: "github",
				dockerImage: null,
				registryImageName: "my-project",
			},
			"v3",
		);
		expect(imageName).toBe("my-project:v3");
	});

	it("leaves docker source images untouched", () => {
		const imageName = getRegistryRepositoryImageName({
			appName: "app-shiny-happy-node-a1b2c3",
			sourceType: "docker",
			dockerImage: "nginx:1.27",
			registryImageName: "my-project",
		});
		expect(imageName).toBe("nginx:1.27");
	});

	it("keeps the saved rollback image for docker source apps", () => {
		const imageName = getRollbackRegistryImageName(
			{
				appName: "app-shiny-happy-node-a1b2c3",
				sourceType: "docker",
				dockerImage: "nginx:1.27",
				registryImageName: "my-project",
			},
			"app-shiny-happy-node-a1b2c3:v3",
		);
		expect(imageName).toBe("app-shiny-happy-node-a1b2c3:v3");
	});

	it("rolls a built app back through its overridden repository", () => {
		const imageName = getRollbackRegistryImageName(
			{
				appName: "app-shiny-happy-node-a1b2c3",
				sourceType: "github",
				dockerImage: null,
				registryImageName: "my-project",
			},
			"app-shiny-happy-node-a1b2c3:v3",
		);
		expect(imageName).toBe("my-project:v3");
		expect(getRegistryTag(gitlabRegistry, imageName)).toBe(
			"registry.gitlab.com/mygroup/my-project:v3",
		);
	});

	it("rolls a built app back through its app name without an override", () => {
		const imageName = getRollbackRegistryImageName(
			{
				appName: "app-shiny-happy-node-a1b2c3",
				sourceType: "github",
				dockerImage: null,
				registryImageName: null,
			},
			"app-shiny-happy-node-a1b2c3:v3",
		);
		expect(imageName).toBe("app-shiny-happy-node-a1b2c3:v3");
	});

	it("ignores a blank registry image name", () => {
		const imageName = getRegistryRepositoryImageName({
			appName: "app-shiny-happy-node-a1b2c3",
			sourceType: "github",
			dockerImage: null,
			registryImageName: "   ",
		});
		expect(imageName).toBe("app-shiny-happy-node-a1b2c3:latest");
	});

	it("accepts a repository name through apiUpdateApplication", () => {
		const result = apiUpdateApplication.safeParse({
			applicationId: "app-id",
			registryImageName: "my-project",
		});
		expect(result.success).toBe(true);
	});

	it("accepts clearing the override", () => {
		const result = apiUpdateApplication.safeParse({
			applicationId: "app-id",
			registryImageName: null,
		});
		expect(result.success).toBe(true);
	});

	it("rejects repository names that are not valid docker repository names", () => {
		for (const value of [
			"MyProject",
			"group/project",
			"my project",
			"project:tag",
			"$(whoami)",
		]) {
			const result = apiUpdateApplication.safeParse({
				applicationId: "app-id",
				registryImageName: value,
			});
			expect(result.success).toBe(false);
		}
	});

	it("rejects repeated or mixed separators", () => {
		for (const value of [
			"my..project",
			"my._project",
			"my_.project",
			"my___project",
			"my-_project",
		]) {
			const result = apiUpdateApplication.safeParse({
				applicationId: "app-id",
				registryImageName: value,
			});
			expect(result.success).toBe(false);
		}
	});

	it("accepts the separators docker allows", () => {
		for (const value of [
			"my.project",
			"my_project",
			"my__project",
			"my-project",
			"my---project",
		]) {
			const result = apiUpdateApplication.safeParse({
				applicationId: "app-id",
				registryImageName: value,
			});
			expect(result.success).toBe(true);
		}
	});

	it("tags the built app image and pushes it to the overridden repository", async () => {
		vi.mocked(db.query.registry.findFirst).mockResolvedValue(
			gitlabRegistry as never,
		);
		const commands = await uploadImageRemoteCommand(
			uploadApplication("my-project"),
		);
		expect(commands).toContain(
			"docker tag app-shiny-happy-node-a1b2c3\\:latest registry.gitlab.com/mygroup/my-project\\:latest",
		);
		expect(commands).toContain(
			"docker push registry.gitlab.com/mygroup/my-project\\:latest",
		);
		expect(commands).not.toContain(
			"docker push registry.gitlab.com/mygroup/app-shiny-happy-node-a1b2c3",
		);
	});

	it("keeps pushing to the app name when no override is set", async () => {
		vi.mocked(db.query.registry.findFirst).mockResolvedValue(
			gitlabRegistry as never,
		);
		const commands = await uploadImageRemoteCommand(uploadApplication(null));
		expect(commands).toContain(
			"docker push registry.gitlab.com/mygroup/app-shiny-happy-node-a1b2c3\\:latest",
		);
	});
});
