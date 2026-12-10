import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	findApplicationById: vi.fn(),
	findGithubById: vi.fn(),
	authGithub: vi.fn(),
	createComment: vi.fn(),
	updateComment: vi.fn(),
	createDomain: vi.fn(),
	manageDomain: vi.fn(),
	createRedirectMiddleware: vi.fn(),
	insertReturning: vi.fn(),
	insertValues: vi.fn(),
	updateSet: vi.fn(),
	updateWhere: vi.fn(),
	ensurePullRequestComment: vi.fn(),
	syncPullRequestComment: vi.fn(),
	organizationFindFirst: vi.fn(),
	applicationFindFirst: vi.fn(),
	getWebServerSettings: vi.fn(),
}));

vi.mock("@dokploy/server/db", () => ({
	db: {
		query: {
			organization: {
				findFirst: mocks.organizationFindFirst,
			},
			applications: {
				findFirst: mocks.applicationFindFirst,
			},
			previewDeployments: {
				findFirst: vi.fn(),
				findMany: vi.fn(),
			},
		},
		transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
			cb({
				insert: vi.fn(() => ({
					values: vi.fn(() => ({
						returning: mocks.insertReturning,
					})),
				})),
			}),
		),
		insert: vi.fn(() => ({
			values: vi.fn((values: unknown) => {
				mocks.insertValues(values);
				return { returning: mocks.insertReturning };
			}),
		})),
		update: vi.fn(() => ({
			set: vi.fn((values: unknown) => {
				mocks.updateSet(values);
				return { where: mocks.updateWhere };
			}),
		})),
	},
}));

vi.mock("@dokploy/server/services/application", () => ({
	findApplicationById: mocks.findApplicationById,
}));

vi.mock("@dokploy/server/services/domain", () => ({
	createDomain: mocks.createDomain,
	findDomainById: vi.fn(),
	updateDomainById: vi.fn(),
}));

vi.mock("@dokploy/server/services/github", () => ({
	findGithubById: mocks.findGithubById,
}));

vi.mock("@dokploy/server/services/preview-pull-request-comment", () => ({
	ensurePullRequestComment: mocks.ensurePullRequestComment,
	syncPullRequestComment: mocks.syncPullRequestComment,
}));

vi.mock("@dokploy/server/services/web-server-settings", () => ({
	getWebServerSettings: mocks.getWebServerSettings,
}));

vi.mock("@dokploy/server/utils/providers/github", () => ({
	authGithub: mocks.authGithub,
}));

vi.mock("@dokploy/server/utils/traefik/domain", () => ({
	manageDomain: mocks.manageDomain,
	removeDomain: vi.fn(),
}));

vi.mock("@dokploy/server/utils/traefik/forward-auth", () => ({
	removeForwardAuthMiddleware: vi.fn(),
}));

vi.mock("@dokploy/server/utils/traefik/redirect", () => ({
	createRedirectMiddleware: mocks.createRedirectMiddleware,
	removeRedirectMiddleware: vi.fn(),
	updateRedirectMiddleware: vi.fn(),
}));

vi.mock("@dokploy/server/utils/traefik/application", () => ({
	removeTraefikConfig: vi.fn(),
}));

const { createPreviewDeployment } = await import(
	"@dokploy/server/services/preview-deployment"
);
const { createRedirect } = await import("@dokploy/server/services/redirect");

describe("Traefik write failures", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mocks.findApplicationById.mockResolvedValue({
			applicationId: "app-1",
			name: "my-app",
			appName: "my-app-abc",
			serverId: "server-1",
			server: { ipAddress: "1.2.3.4" },
			environment: { project: { organizationId: "org-1" } },
			previewWildcard: "*.example.com",
			previewPath: "/",
			previewPort: 3000,
			previewHttps: true,
			previewCertificateType: "none",
			previewCustomCertResolver: null,
			githubId: "gh-1",
			owner: "acme",
			repository: "web",
		});
		mocks.organizationFindFirst.mockResolvedValue({ ownerId: "user-1" });
		mocks.applicationFindFirst.mockResolvedValue(undefined);
		mocks.findGithubById.mockResolvedValue({ githubId: "gh-1" });
		mocks.authGithub.mockReturnValue({
			rest: {
				issues: {
					createComment: mocks.createComment,
					updateComment: mocks.updateComment,
				},
			},
		});
		mocks.createComment.mockResolvedValue({ data: { id: 999 } });
		mocks.updateComment.mockResolvedValue({});
		mocks.insertReturning.mockResolvedValue([
			{ previewDeploymentId: "preview-1" },
		]);
		mocks.createDomain.mockResolvedValue({
			domainId: "domain-1",
			uniqueConfigKey: 1,
		});
		mocks.updateWhere.mockImplementation(() =>
			Object.assign(Promise.resolve(undefined), {
				returning: vi.fn().mockResolvedValue([]),
			}),
		);
		mocks.ensurePullRequestComment.mockResolvedValue("999");
		mocks.syncPullRequestComment.mockResolvedValue(undefined);
	});

	const key = {
		githubId: "gh-1",
		owner: "acme",
		repository: "web",
		pullRequestNumber: "42",
	};

	const preview = {
		applicationId: "app-1",
		branch: "feat/test",
		pullRequestId: "123",
		pullRequestNumber: "42",
		pullRequestTitle: "Add test feature",
		pullRequestURL: "https://github.com/acme/web/pull/42",
	};

	it("marks the preview failed, then syncs the shared comment, when manageDomain throws", async () => {
		mocks.manageDomain.mockRejectedValue(
			new Error("Failed to write remote traefik config"),
		);

		await expect(createPreviewDeployment(preview)).rejects.toThrow(
			"Failed to write remote traefik config",
		);

		expect(mocks.updateSet).toHaveBeenCalledWith({ previewStatus: "error" });
		expect(mocks.syncPullRequestComment).toHaveBeenCalledWith(key);
		expect(mocks.updateSet.mock.invocationCallOrder.at(-1)).toBeLessThan(
			mocks.syncPullRequestComment.mock.invocationCallOrder[0] as number,
		);
		expect(mocks.createComment).not.toHaveBeenCalled();
	});

	it("keeps the original error when marking the preview failed fails too", async () => {
		mocks.manageDomain.mockRejectedValue(
			new Error("Failed to write remote traefik config"),
		);
		mocks.updateWhere.mockImplementation(() => {
			throw new Error("Database is down");
		});
		const consoleErrorSpy = vi
			.spyOn(console, "error")
			.mockImplementation(() => undefined);

		await expect(createPreviewDeployment(preview)).rejects.toThrow(
			"Failed to write remote traefik config",
		);
		expect(mocks.syncPullRequestComment).toHaveBeenCalledWith(key);

		consoleErrorSpy.mockRestore();
	});

	it("records the shared comment id on the new preview", async () => {
		mocks.manageDomain.mockResolvedValue(undefined);

		await createPreviewDeployment(preview);

		expect(mocks.ensurePullRequestComment).toHaveBeenCalledWith(key);
		expect(mocks.insertValues).toHaveBeenCalledWith(
			expect.objectContaining({ pullRequestCommentId: "999" }),
		);
	});

	it("creates nothing when the shared comment cannot be made", async () => {
		mocks.ensurePullRequestComment.mockRejectedValue(new Error("Forbidden"));

		await expect(createPreviewDeployment(preview)).rejects.toThrow("Forbidden");

		expect(mocks.insertReturning).not.toHaveBeenCalled();
		expect(mocks.syncPullRequestComment).not.toHaveBeenCalled();
	});

	it("syncs the shared comment once the preview is created", async () => {
		mocks.manageDomain.mockResolvedValue(undefined);

		await expect(createPreviewDeployment(preview)).resolves.toEqual({
			previewDeploymentId: "preview-1",
		});

		expect(mocks.syncPullRequestComment).toHaveBeenCalledTimes(1);
		expect(mocks.syncPullRequestComment).toHaveBeenCalledWith(key);
		expect(mocks.updateSet).not.toHaveBeenCalledWith({
			previewStatus: "error",
		});
	});

	it("awaits createRedirectMiddleware inside createRedirect transaction so write failures reject and roll back", async () => {
		mocks.insertReturning.mockResolvedValueOnce([
			{
				redirectId: "redirect-1",
				applicationId: "app-1",
				regex: "^/old/(.*)",
				replacement: "/new/$1",
				permanent: true,
				uniqueConfigKey: 1,
			},
		]);
		mocks.createRedirectMiddleware.mockRejectedValueOnce(
			new Error("SSH SFTP write failed"),
		);

		await expect(
			createRedirect({
				applicationId: "app-1",
				regex: "^/old/(.*)",
				replacement: "/new/$1",
				permanent: true,
			}),
		).rejects.toThrow("Error creating this redirect");

		expect(mocks.createRedirectMiddleware).toHaveBeenCalledOnce();
	});
});
