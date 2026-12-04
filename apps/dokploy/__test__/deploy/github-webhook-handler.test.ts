import type { NextApiRequest, NextApiResponse } from "next";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	eq: vi.fn((field: string, value: unknown) => ({ field, value })),
	and: vi.fn((...conditions: Array<{ field: string; value: unknown }>) => ({
		conditions,
	})),
	githubFindFirst: vi.fn(),
	applicationsFindMany: vi.fn(),
	composeFindMany: vi.fn(),
	queueAdd: vi.fn(),
	verify: vi.fn(),
	shouldDeploy: vi.fn(),
	createPreviewDeployment: vi.fn(),
	findPreviewDeploymentByApplicationId: vi.fn(),
	findPreviewDeploymentsByPullRequestIdForGithub: vi.fn(),
	removePreviewDeployment: vi.fn(),
}));

vi.mock("drizzle-orm", () => ({
	eq: mocks.eq,
	and: mocks.and,
}));

vi.mock("@/server/db/schema", () => ({
	applications: {
		sourceType: "application.sourceType",
		autoDeploy: "application.autoDeploy",
		triggerType: "application.triggerType",
		branch: "application.branch",
		repository: "application.repository",
		owner: "application.owner",
		githubId: "application.githubId",
		isPreviewDeploymentsActive: "application.isPreviewDeploymentsActive",
	},
	compose: {
		sourceType: "compose.sourceType",
		autoDeploy: "compose.autoDeploy",
		triggerType: "compose.triggerType",
		branch: "compose.branch",
		repository: "compose.repository",
		owner: "compose.owner",
		githubId: "compose.githubId",
	},
	github: {
		githubInstallationId: "github.githubInstallationId",
	},
}));

vi.mock("@dokploy/server/db", () => ({
	db: {
		query: {
			github: {
				findFirst: mocks.githubFindFirst,
			},
			applications: {
				findMany: mocks.applicationsFindMany,
			},
			compose: {
				findMany: mocks.composeFindMany,
			},
		},
	},
}));

vi.mock("@dokploy/server", () => ({
	IS_CLOUD: false,
	shouldDeploy: mocks.shouldDeploy,
	checkUserRepositoryPermissions: vi.fn(),
	createPreviewDeployment: mocks.createPreviewDeployment,
	createSecurityBlockedComment: vi.fn(),
	findGithubById: vi.fn(),
	findPreviewDeploymentByApplicationId:
		mocks.findPreviewDeploymentByApplicationId,
	findPreviewDeploymentsByPullRequestIdForGithub:
		mocks.findPreviewDeploymentsByPullRequestIdForGithub,
	getBitbucketHeaders: vi.fn(() => ({})),
	removePreviewDeployment: mocks.removePreviewDeployment,
}));

vi.mock("@octokit/webhooks", () => ({
	Webhooks: vi.fn().mockImplementation(function Webhooks() {
		return {
			verify: mocks.verify,
		};
	}),
}));

vi.mock("@/server/queues/queueSetup", () => ({
	myQueue: {
		add: mocks.queueAdd,
	},
}));

vi.mock("@/server/utils/deploy", () => ({
	deploy: vi.fn(),
}));

import {
	checkUserRepositoryPermissions,
	createPreviewDeployment,
	createSecurityBlockedComment,
} from "@dokploy/server";
import handler from "@/pages/api/deploy/github";

const getConditionValue = (
	where: { conditions?: Array<{ field: string; value: unknown }> } | undefined,
	field: string,
) => where?.conditions?.find((condition) => condition.field === field)?.value;

const createResponse = () => {
	const res = {
		status: vi.fn(),
		json: vi.fn(),
	} as unknown as NextApiResponse & {
		status: ReturnType<typeof vi.fn>;
		json: ReturnType<typeof vi.fn>;
	};

	res.status.mockImplementation(() => res);
	res.json.mockImplementation(() => res);

	return res;
};

const createPushRequest = (
	branch: string,
	owner: { login?: string; name?: string } = { login: "agentHits" },
) =>
	({
		headers: {
			"x-hub-signature-256": "sha256=test-signature",
			"x-github-event": "push",
		},
		body: {
			installation: {
				id: 12345,
			},
			ref: `refs/heads/${branch}`,
			after: "abc123",
			head_commit: {
				message: "fix: trigger deployment",
			},
			commits: [
				{
					modified: ["src/index.ts"],
				},
			],
			repository: {
				name: "dokploy",
				full_name: "agentHits/dokploy",
				clone_url: "https://github.com/agentHits/dokploy.git",
				html_url: "https://github.com/agentHits/dokploy",
				owner,
			},
		},
	}) as unknown as NextApiRequest;

const createTagRequest = (tagName: string) => {
	const req = createPushRequest("main") as unknown as {
		body: { ref: string; head_commit: { message: string } };
	};

	req.body.ref = `refs/tags/${tagName}`;
	req.body.head_commit.message = `release: ${tagName}`;

	return req as unknown as NextApiRequest;
};

describe("GitHub app webhook auto-deploy", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mocks.githubFindFirst.mockResolvedValue({
			githubId: "github-provider-id",
			githubInstallationId: 12345,
			githubWebhookSecret: "webhook-secret",
		});
		mocks.verify.mockResolvedValue(true);
		mocks.shouldDeploy.mockReturnValue(true);
		mocks.composeFindMany.mockResolvedValue([]);
		mocks.queueAdd.mockResolvedValue({ id: "job-id" });

		mocks.applicationsFindMany.mockImplementation(({ where }) => {
			const matches =
				getConditionValue(where, "application.sourceType") === "github" &&
				getConditionValue(where, "application.autoDeploy") === true &&
				getConditionValue(where, "application.triggerType") === "push" &&
				getConditionValue(where, "application.branch") === "main" &&
				getConditionValue(where, "application.repository") === "dokploy" &&
				getConditionValue(where, "application.owner") === "agentHits" &&
				getConditionValue(where, "application.githubId") ===
					"github-provider-id";

			return Promise.resolve(
				matches
					? [
							{
								applicationId: "application-id",
								serverId: null,
								watchPaths: null,
							},
						]
					: [],
			);
		});
	});

	it("matches push events using repository owner name when available", async () => {
		const res = createResponse();

		await handler(
			createPushRequest("main", {
				login: "agentHits-login",
				name: "agentHits",
			}),
			res,
		);

		expect(mocks.queueAdd).toHaveBeenCalledWith(
			"deployments",
			expect.objectContaining({
				applicationId: "application-id",
				applicationType: "application",
				type: "deploy",
			}),
			expect.objectContaining({
				removeOnComplete: true,
				removeOnFail: true,
			}),
		);
		expect(res.status).toHaveBeenCalledWith(200);
		expect(res.json).toHaveBeenCalledWith({ message: "Deployed 1 apps" });
	});

	it("matches compose push events using repository owner login fallback", async () => {
		mocks.applicationsFindMany.mockResolvedValue([]);
		mocks.composeFindMany.mockImplementation(({ where }) => {
			const matches =
				getConditionValue(where, "compose.sourceType") === "github" &&
				getConditionValue(where, "compose.autoDeploy") === true &&
				getConditionValue(where, "compose.triggerType") === "push" &&
				getConditionValue(where, "compose.branch") === "main" &&
				getConditionValue(where, "compose.repository") === "dokploy" &&
				getConditionValue(where, "compose.owner") === "agentHits" &&
				getConditionValue(where, "compose.githubId") === "github-provider-id";

			return Promise.resolve(
				matches
					? [
							{
								composeId: "compose-id",
								serverId: null,
								watchPaths: null,
							},
						]
					: [],
			);
		});
		const res = createResponse();

		await handler(createPushRequest("main"), res);

		expect(mocks.queueAdd).toHaveBeenCalledWith(
			"deployments",
			expect.objectContaining({
				applicationType: "compose",
				composeId: "compose-id",
				type: "deploy",
			}),
			expect.objectContaining({
				removeOnComplete: true,
				removeOnFail: true,
			}),
		);
		expect(res.status).toHaveBeenCalledWith(200);
		expect(res.json).toHaveBeenCalledWith({ message: "Deployed 1 apps" });
	});

	it("matches tag events using repository owner login fallback", async () => {
		mocks.applicationsFindMany.mockImplementation(({ where }) => {
			const matches =
				getConditionValue(where, "application.sourceType") === "github" &&
				getConditionValue(where, "application.autoDeploy") === true &&
				getConditionValue(where, "application.triggerType") === "tag" &&
				getConditionValue(where, "application.repository") === "dokploy" &&
				getConditionValue(where, "application.owner") === "agentHits" &&
				getConditionValue(where, "application.githubId") ===
					"github-provider-id";

			return Promise.resolve(
				matches
					? [
							{
								applicationId: "application-id",
								serverId: null,
							},
						]
					: [],
			);
		});
		const res = createResponse();

		await handler(createTagRequest("v1.0.0"), res);

		expect(mocks.queueAdd).toHaveBeenCalledWith(
			"deployments",
			expect.objectContaining({
				applicationId: "application-id",
				applicationType: "application",
				titleLog: "Tag created: v1.0.0",
				type: "deploy",
			}),
			expect.objectContaining({
				removeOnComplete: true,
				removeOnFail: true,
			}),
		);
		expect(res.status).toHaveBeenCalledWith(200);
		expect(res.json).toHaveBeenCalledWith({
			message: "Deployed 1 apps based on tag v1.0.0",
		});
	});

	it("does not deploy when the pushed branch does not match", async () => {
		const res = createResponse();

		await handler(createPushRequest("feature"), res);

		expect(mocks.queueAdd).not.toHaveBeenCalled();
		expect(res.status).toHaveBeenCalledWith(200);
		expect(res.json).toHaveBeenCalledWith({ message: "No apps to deploy" });
	});

	it("passes serverId to queued jobs for remote servers", async () => {
		mocks.applicationsFindMany.mockImplementation(({ where }) => {
			const matches =
				getConditionValue(where, "application.sourceType") === "github" &&
				getConditionValue(where, "application.autoDeploy") === true &&
				getConditionValue(where, "application.triggerType") === "push" &&
				getConditionValue(where, "application.branch") === "main";

			return Promise.resolve(
				matches
					? [
							{
								applicationId: "remote-app-id",
								serverId: "remote-server-id",
								watchPaths: null,
							},
						]
					: [],
			);
		});
		const res = createResponse();

		await handler(createPushRequest("main"), res);

		expect(mocks.queueAdd).toHaveBeenCalledWith(
			"deployments",
			expect.objectContaining({
				applicationId: "remote-app-id",
				applicationType: "application",
				server: true,
				serverId: "remote-server-id",
			}),
			expect.anything(),
		);
		expect(res.status).toHaveBeenCalledWith(200);
	});
});

describe("GitHub app webhook preview deployments", () => {
	const createApplication = (
		overrides: Record<string, unknown> = {},
	): Record<string, unknown> => ({
		applicationId: "application-id",
		name: "my-app",
		serverId: null,
		previewLabels: [],
		previewLimit: 3,
		previewDeployments: [],
		previewRequireCollaboratorPermissions: false,
		...overrides,
	});

	const createPreviewDeployments = (total: number) =>
		Array.from({ length: total }, (_, index) => ({
			previewDeploymentId: `existing-preview-${index}`,
		}));

	const createPullRequestRequest = (action: string) =>
		({
			headers: {
				"x-hub-signature-256": "sha256=test-signature",
				"x-github-event": "pull_request",
			},
			body: {
				installation: {
					id: 12345,
				},
				action,
				pull_request: {
					id: 987,
					number: 42,
					title: "feat: add preview",
					html_url: "https://github.com/agentHits/dokploy/pull/42",
					labels: [],
					user: {
						login: "agentHits",
					},
					head: {
						ref: "feature",
						sha: "abc123",
					},
					base: {
						ref: "main",
					},
				},
				repository: {
					name: "dokploy",
					owner: {
						login: "agentHits",
					},
				},
			},
		}) as unknown as NextApiRequest;

	beforeEach(() => {
		vi.clearAllMocks();
		mocks.githubFindFirst.mockResolvedValue({
			githubId: "github-provider-id",
			githubInstallationId: 12345,
			githubWebhookSecret: "webhook-secret",
		});
		mocks.verify.mockResolvedValue(true);
		mocks.queueAdd.mockResolvedValue({ id: "job-id" });
		mocks.createPreviewDeployment.mockResolvedValue({
			previewDeploymentId: "new-preview-id",
		});
		mocks.findPreviewDeploymentByApplicationId.mockResolvedValue(undefined);
	});

	it("reports failed close cleanup and still attempts the remaining previews", async () => {
		mocks.findPreviewDeploymentsByPullRequestIdForGithub.mockResolvedValue(
			createPreviewDeployments(2),
		);
		mocks.removePreviewDeployment
			.mockRejectedValueOnce(new Error("Docker unavailable"))
			.mockResolvedValueOnce(undefined);

		const response = createResponse();
		await handler(createPullRequestRequest("closed"), response);

		expect(mocks.removePreviewDeployment.mock.calls).toEqual([
			["existing-preview-0"],
			["existing-preview-1"],
		]);
		expect(response.status).toHaveBeenCalledWith(500);
		expect(response.json).toHaveBeenCalledWith({
			message: "Error removing preview deployments",
		});
	});

	it("redeploys an existing preview even when the limit is reached", async () => {
		mocks.applicationsFindMany.mockResolvedValue([
			createApplication({
				previewLimit: 2,
				previewDeployments: createPreviewDeployments(3),
			}),
		]);
		mocks.findPreviewDeploymentByApplicationId.mockResolvedValue({
			previewDeploymentId: "existing-preview-0",
		});
		const res = createResponse();

		await handler(createPullRequestRequest("synchronize"), res);

		expect(mocks.createPreviewDeployment).not.toHaveBeenCalled();
		expect(mocks.queueAdd).toHaveBeenCalledWith(
			"deployments",
			expect.objectContaining({
				applicationId: "application-id",
				applicationType: "application-preview",
				previewDeploymentId: "existing-preview-0",
				type: "deploy",
			}),
			expect.objectContaining({
				removeOnComplete: true,
				removeOnFail: true,
			}),
		);
		expect(res.status).toHaveBeenCalledWith(200);
	});

	it("does not create a new preview once the limit is reached", async () => {
		mocks.applicationsFindMany.mockResolvedValue([
			createApplication({
				previewLimit: 2,
				previewDeployments: createPreviewDeployments(2),
			}),
		]);
		const res = createResponse();

		await handler(createPullRequestRequest("opened"), res);

		expect(mocks.createPreviewDeployment).not.toHaveBeenCalled();
		expect(mocks.queueAdd).not.toHaveBeenCalled();
		expect(res.status).toHaveBeenCalledWith(200);
	});

	it("creates one preview when deliveries for the same pull request race", async () => {
		mocks.applicationsFindMany.mockResolvedValue([createApplication()]);
		let created: { previewDeploymentId: string } | undefined;
		mocks.findPreviewDeploymentByApplicationId.mockImplementation(() =>
			Promise.resolve(created),
		);
		mocks.createPreviewDeployment.mockImplementation(async () => {
			await new Promise((resolve) => setTimeout(resolve, 20));
			created = { previewDeploymentId: "new-preview-id" };
			return created;
		});

		await Promise.all(
			["opened", "labeled", "labeled"].map((action) =>
				handler(createPullRequestRequest(action), createResponse()),
			),
		);

		expect(mocks.createPreviewDeployment).toHaveBeenCalledTimes(1);
		expect(mocks.queueAdd).toHaveBeenCalledTimes(1);
	});

	it("does not rebuild an existing preview on a label event", async () => {
		mocks.applicationsFindMany.mockResolvedValue([createApplication()]);
		mocks.findPreviewDeploymentByApplicationId.mockResolvedValue({
			previewDeploymentId: "existing-preview-0",
		});
		const res = createResponse();

		await handler(createPullRequestRequest("labeled"), res);

		expect(mocks.createPreviewDeployment).not.toHaveBeenCalled();
		expect(mocks.queueAdd).not.toHaveBeenCalled();
		expect(res.status).toHaveBeenCalledWith(200);
	});

	it("creates a preview when a label event opts a pull request in", async () => {
		mocks.applicationsFindMany.mockResolvedValue([createApplication()]);
		const res = createResponse();

		await handler(createPullRequestRequest("labeled"), res);

		expect(mocks.createPreviewDeployment).toHaveBeenCalledTimes(1);
		expect(mocks.queueAdd).toHaveBeenCalledTimes(1);
	});

	it("builds each commit once when a label delivery creates the preview before opened", async () => {
		mocks.applicationsFindMany.mockResolvedValue([createApplication()]);
		let preview: { previewDeploymentId: string } | undefined;
		mocks.findPreviewDeploymentByApplicationId.mockImplementation(() =>
			Promise.resolve(preview),
		);
		mocks.createPreviewDeployment.mockImplementation(async () => {
			preview = { previewDeploymentId: "label-first-preview" };
			return preview;
		});
		const synchronize = createPullRequestRequest("synchronize") as unknown as {
			body: { pull_request: { head: { sha: string } } };
		};
		synchronize.body.pull_request.head.sha = "def456";

		await handler(createPullRequestRequest("labeled"), createResponse());
		await handler(createPullRequestRequest("opened"), createResponse());
		expect(mocks.queueAdd).toHaveBeenCalledTimes(1);

		await handler(synchronize as unknown as NextApiRequest, createResponse());
		expect(mocks.createPreviewDeployment).toHaveBeenCalledTimes(1);
		expect(mocks.queueAdd).toHaveBeenCalledTimes(2);
	});

	it("recreates a preview whose creation failed after saving the row", async () => {
		mocks.applicationsFindMany.mockResolvedValue([createApplication()]);
		let preview: { previewDeploymentId: string } | undefined;
		mocks.findPreviewDeploymentByApplicationId.mockImplementation(() =>
			Promise.resolve(preview),
		);
		let attempts = 0;
		mocks.createPreviewDeployment.mockImplementation(async () => {
			attempts++;
			if (attempts === 1) {
				preview = { previewDeploymentId: "partial-preview" };
				throw new Error("domain setup failed");
			}
			preview = { previewDeploymentId: "retried-preview" };
			return preview;
		});
		mocks.removePreviewDeployment.mockImplementation(async () => {
			preview = undefined;
		});

		const results = await Promise.allSettled(
			["opened", "labeled"].map((action) =>
				handler(createPullRequestRequest(action), createResponse()),
			),
		);

		expect(results.map((result) => result.status).sort()).toEqual([
			"fulfilled",
			"rejected",
		]);
		expect(mocks.removePreviewDeployment).toHaveBeenCalledWith(
			"partial-preview",
		);
		expect(mocks.createPreviewDeployment).toHaveBeenCalledTimes(2);
		expect(mocks.queueAdd).toHaveBeenCalledTimes(1);
		expect(mocks.queueAdd).toHaveBeenCalledWith(
			"deployments",
			expect.objectContaining({ previewDeploymentId: "retried-preview" }),
			expect.anything(),
		);
	});

	it("falls back to the default limit when none is configured", async () => {
		mocks.applicationsFindMany.mockResolvedValue([
			createApplication({
				previewLimit: null,
				previewDeployments: createPreviewDeployments(2),
			}),
		]);
		const res = createResponse();

		await handler(createPullRequestRequest("opened"), res);

		expect(mocks.createPreviewDeployment).toHaveBeenCalledWith(
			expect.objectContaining({
				applicationId: "application-id",
				branch: "feature",
				pullRequestId: 987,
				pullRequestNumber: 42,
			}),
		);
		expect(mocks.queueAdd).toHaveBeenCalledWith(
			"deployments",
			expect.objectContaining({
				applicationId: "application-id",
				applicationType: "application-preview",
				previewDeploymentId: "new-preview-id",
				type: "deploy",
			}),
			expect.objectContaining({
				removeOnComplete: true,
				removeOnFail: true,
			}),
		);
		expect(res.status).toHaveBeenCalledWith(200);
	});

	it("deploys the other apps and still fails the delivery when one app fails", async () => {
		mocks.applicationsFindMany.mockResolvedValue([
			createApplication({
				applicationId: "failing-app-id",
				name: "failing-app",
				serverId: "remote-server-1",
			}),
			createApplication({
				applicationId: "healthy-app-id",
				name: "healthy-app",
				serverId: null,
			}),
		]);
		mocks.createPreviewDeployment
			.mockRejectedValueOnce(new Error("SSH write failed"))
			.mockResolvedValueOnce({
				previewDeploymentId: "healthy-preview-id",
			});
		const consoleErrorSpy = vi
			.spyOn(console, "error")
			.mockImplementation(() => undefined);
		const res = createResponse();

		await expect(
			handler(createPullRequestRequest("opened"), res),
		).rejects.toThrow("SSH write failed");

		expect(mocks.createPreviewDeployment).toHaveBeenCalledTimes(2);
		expect(mocks.queueAdd).toHaveBeenCalledTimes(1);
		expect(mocks.queueAdd).toHaveBeenCalledWith(
			"deployments",
			expect.objectContaining({
				applicationId: "healthy-app-id",
				applicationType: "application-preview",
				previewDeploymentId: "healthy-preview-id",
			}),
			expect.anything(),
		);
		expect(res.status).not.toHaveBeenCalledWith(200);
		consoleErrorSpy.mockRestore();
	});
});

const createPullRequestRequest = ({
	action = "opened",
	labels = [],
	author = "renovate[bot]",
}: {
	action?: string;
	labels?: Array<{ name: string }>;
	author?: string;
} = {}) =>
	({
		headers: {
			"x-hub-signature-256": "sha256=test-signature",
			"x-github-event": "pull_request",
		},
		body: {
			installation: { id: 12345 },
			action,
			pull_request: {
				id: 987,
				number: 371,
				title: "chore(deps): update dependency",
				html_url: "https://github.com/agentHits/dokploy/pull/371",
				user: { login: author },
				labels,
				head: { ref: "renovate/some-dep", sha: "deadbeef" },
				base: { ref: "main" },
			},
			repository: {
				name: "dokploy",
				owner: { login: "agentHits", name: "agentHits" },
			},
		},
	}) as unknown as NextApiRequest;

describe("GitHub app webhook preview deployments (issue #4902)", () => {
	const previewApp = (overrides: Record<string, unknown> = {}) => ({
		applicationId: "application-id",
		name: "preview-app",
		serverId: null,
		previewLimit: 3,
		previewLabels: ["preview"],
		previewRequireCollaboratorPermissions: true,
		previewDeployments: [],
		...overrides,
	});

	const givenPreviewApp = (overrides: Record<string, unknown> = {}) =>
		mocks.applicationsFindMany.mockResolvedValue([previewApp(overrides)]);

	const givenAuthorPermission = (permission: {
		hasWriteAccess: boolean;
		permission: string | null;
	}) => vi.mocked(checkUserRepositoryPermissions).mockResolvedValue(permission);

	beforeEach(() => {
		vi.clearAllMocks();
		mocks.githubFindFirst.mockResolvedValue({
			githubId: "github-provider-id",
			githubInstallationId: 12345,
			githubWebhookSecret: "webhook-secret",
		});
		mocks.verify.mockResolvedValue(true);
		mocks.queueAdd.mockResolvedValue({ id: "job-id" });
		vi.mocked(createPreviewDeployment).mockResolvedValue({
			previewDeploymentId: "preview-deployment-id",
		} as unknown as Awaited<ReturnType<typeof createPreviewDeployment>>);
	});

	it("neither checks permissions nor comments when a bot PR fails the label filter", async () => {
		givenPreviewApp(); // requires the "preview" label
		const res = createResponse();

		await handler(
			createPullRequestRequest({
				labels: [{ name: "dependencies" }, { name: "renovate" }],
			}),
			res,
		);

		expect(checkUserRepositoryPermissions).not.toHaveBeenCalled();
		expect(createSecurityBlockedComment).not.toHaveBeenCalled();
		expect(mocks.queueAdd).not.toHaveBeenCalled();
		expect(res.status).toHaveBeenCalledWith(200);
	});

	it("posts the security comment when a label-matched PR author lacks write access", async () => {
		givenPreviewApp();
		givenAuthorPermission({ hasWriteAccess: false, permission: "none" });
		const res = createResponse();

		await handler(
			createPullRequestRequest({ labels: [{ name: "preview" }] }),
			res,
		);

		expect(createSecurityBlockedComment).toHaveBeenCalledTimes(1);
		expect(mocks.queueAdd).not.toHaveBeenCalled();
	});

	it("queues a preview deployment when the PR matches labels and the author has write access", async () => {
		givenPreviewApp();
		givenAuthorPermission({ hasWriteAccess: true, permission: "write" });
		const res = createResponse();

		await handler(
			createPullRequestRequest({ labels: [{ name: "preview" }] }),
			res,
		);

		expect(createSecurityBlockedComment).not.toHaveBeenCalled();
		expect(mocks.queueAdd).toHaveBeenCalledWith(
			"deployments",
			expect.objectContaining({
				applicationId: "application-id",
				applicationType: "application-preview",
				previewDeploymentId: "preview-deployment-id",
				type: "deploy",
			}),
			expect.objectContaining({
				removeOnComplete: true,
				removeOnFail: true,
			}),
		);
	});
});
