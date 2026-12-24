import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	findApplicationById: vi.fn(),
	commentPreviewStatus: vi.fn(),
	previewFindFirst: vi.fn(),
	countPreviews: vi.fn(),
	createDomain: vi.fn(),
	manageDomain: vi.fn(),
	createRedirectMiddleware: vi.fn(),
	insertReturning: vi.fn(),
	updateWhere: vi.fn(),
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
				findFirst: mocks.previewFindFirst,
				findMany: vi.fn(),
			},
		},
		transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
			cb({
				select: () => ({ from: () => ({ where: () => ({ for: vi.fn() }) }) }),
				$count: mocks.countPreviews,
				insert: vi.fn(() => ({
					values: vi.fn(() => ({
						returning: mocks.insertReturning,
						onConflictDoNothing: () => ({ returning: mocks.insertReturning }),
					})),
				})),
			}),
		),
		insert: vi.fn(() => ({
			values: vi.fn(() => ({
				onConflictDoNothing: vi.fn(() => ({
					returning: mocks.insertReturning,
				})),
			})),
		})),
		update: vi.fn(() => ({
			set: vi.fn(() => ({
				where: mocks.updateWhere,
			})),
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
	commentPreviewStatus: mocks.commentPreviewStatus,
}));

vi.mock("@dokploy/server/services/web-server-settings", () => ({
	getWebServerSettings: mocks.getWebServerSettings,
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

const { createPreviewDeployment, upsertPreviewDeployment } = await import(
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
		mocks.countPreviews.mockResolvedValue(0);
		mocks.organizationFindFirst.mockResolvedValue({ ownerId: "user-1" });
		mocks.applicationFindFirst.mockResolvedValue(undefined);
		mocks.insertReturning.mockResolvedValue([
			{ previewDeploymentId: "preview-1" },
		]);
		mocks.createDomain.mockResolvedValue({
			domainId: "domain-1",
			uniqueConfigKey: 1,
		});
		mocks.updateWhere.mockResolvedValue(undefined);
	});

	const preview = {
		applicationId: "app-1",
		branch: "feat/test",
		pullRequestId: "123",
		pullRequestNumber: "42",
		pullRequestTitle: "Add test feature",
		pullRequestURL: "https://github.com/acme/web/pull/42",
	};

	it("cleans up the partial preview and rethrows when manageDomain throws", async () => {
		mocks.manageDomain.mockRejectedValue(
			new Error("Failed to write remote traefik config"),
		);

		await expect(createPreviewDeployment(preview)).rejects.toThrow(
			"Failed to write remote traefik config",
		);

		expect(mocks.previewFindFirst).toHaveBeenCalled();
		expect(mocks.updateWhere).not.toHaveBeenCalled();
		expect(mocks.commentPreviewStatus).not.toHaveBeenCalled();
	});

	it("comments on the pull request when the preview is created", async () => {
		mocks.manageDomain.mockResolvedValue(undefined);

		await expect(createPreviewDeployment(preview)).resolves.toMatchObject({
			previewDeploymentId: "preview-1",
			domain: { domainId: "domain-1" },
		});

		expect(mocks.commentPreviewStatus).toHaveBeenCalledWith(
			expect.anything(),
			expect.objectContaining({ previewDeploymentId: "preview-1" }),
			"initializing",
		);
	});

	it("keeps the service name and DNS label within 63 characters", async () => {
		mocks.findApplicationById.mockResolvedValue({
			applicationId: "app-1",
			appName: "a".repeat(63),
			server: { ipAddress: "192.168.100.100" },
			environment: { project: { organizationId: "org-1" } },
		});
		mocks.manageDomain.mockResolvedValue(undefined);

		await createPreviewDeployment(preview);

		const [{ host }] = mocks.createDomain.mock.lastCall as [{ host: string }];
		expect(host.split(".")[0]?.length).toBeLessThanOrEqual(63);
		expect(host).toMatch(/-192-168-100-100\.sslip\.io$/);
	});

	describe("previews by branch", () => {
		const input = { applicationId: "app-1", branch: "feat/test" };
		const application = (overrides: Record<string, unknown>) =>
			mocks.findApplicationById.mockResolvedValue({
				sourceType: "gitlab",
				previewLimit: 1,
				...overrides,
			});

		it("reuses the preview the branch already has, even at the limit", async () => {
			application({});
			const existing = { previewDeploymentId: "existing", domain: {} };
			mocks.previewFindFirst.mockResolvedValueOnce(existing);

			await expect(upsertPreviewDeployment(input)).resolves.toEqual(existing);
			expect(mocks.insertReturning).not.toHaveBeenCalled();
		});

		it("rejects a preview whose domain is still being created", async () => {
			application({});
			mocks.previewFindFirst.mockResolvedValueOnce({
				previewDeploymentId: "existing",
				domain: null,
			});

			await expect(upsertPreviewDeployment(input)).rejects.toThrow(
				"already being created",
			);
		});

		it("rejects a new branch over the limit", async () => {
			application({
				appName: "my-app",
				previewWildcard: "*.example.com",
				environment: { project: { organizationId: "org-1" } },
			});
			mocks.countPreviews.mockResolvedValue(1);

			await expect(upsertPreviewDeployment(input)).rejects.toThrow(
				"limit of 1",
			);
			expect(mocks.insertReturning).not.toHaveBeenCalled();
		});

		it.each([
			["docker", { branch: "main" }, "need a tag"],
			["docker", { branch: "main", tag: "pr-1" }, "need a tag"],
			["docker", {}, "need a tag"],
			["gitlab", { tag: "pr-1" }, "need a branch"],
			["gitlab", { branch: "main", tag: "pr-1" }, "need a branch"],
			["gitlab", {}, "need a branch"],
			["drop", { branch: "main" }, "Git repository or a Docker image"],
		])("rejects a %s application with %o", async (sourceType, ref, message) => {
			application({ sourceType });

			await expect(
				upsertPreviewDeployment({ applicationId: "app-1", ...ref }),
			).rejects.toThrow(message);
			expect(mocks.insertReturning).not.toHaveBeenCalled();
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
