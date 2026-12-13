import { beforeEach, describe, expect, it, vi } from "vitest";
import {
	createNodeRequest,
	createNodeResponse,
	type RequestDescriptor,
} from "../utils/node-http";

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
	listCheckSuites: vi.fn(),
	areCheckSuitesPassing: vi.fn(),
	getChangedFiles: vi.fn(),
	deploy: vi.fn(),
	isCloud: false,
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
		waitForChecks: "application.waitForChecks",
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
		waitForChecks: "compose.waitForChecks",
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
	get IS_CLOUD() {
		return mocks.isCloud;
	},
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
	listCheckSuites: mocks.listCheckSuites,
	areCheckSuitesPassing: mocks.areCheckSuitesPassing,
	getChangedFiles: mocks.getChangedFiles,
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
	deploy: mocks.deploy,
}));

import {
	checkUserRepositoryPermissions,
	createPreviewDeployment,
	createSecurityBlockedComment,
} from "@dokploy/server";
import handler from "@/server/routes/deploy/github";

const getConditionValue = (
	where: { conditions?: Array<{ field: string; value: unknown }> } | undefined,
	field: string,
) => where?.conditions?.find((condition) => condition.field === field)?.value;

const createResponse = () => createNodeResponse();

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
				id: "abc123",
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
	}) satisfies RequestDescriptor;

const createTagRequest = (tagName: string) => {
	const req = createPushRequest("main") as unknown as {
		body: { ref: string; head_commit: { message: string } };
	};

	req.body.ref = `refs/tags/${tagName}`;
	req.body.head_commit.message = `release: ${tagName}`;

	return req satisfies RequestDescriptor;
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

		await callHandler(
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

		await callHandler(createPushRequest("main"), res);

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

		await callHandler(createTagRequest("v1.0.0"), res);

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

		await callHandler(createPushRequest("feature"), res);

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

		await callHandler(createPushRequest("main"), res);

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
		}) satisfies RequestDescriptor;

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
		await callHandler(createPullRequestRequest("closed"), response);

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

		await callHandler(createPullRequestRequest("synchronize"), res);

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

		await callHandler(createPullRequestRequest("opened"), res);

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
				callHandler(createPullRequestRequest(action), createResponse()),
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

		await callHandler(createPullRequestRequest("labeled"), res);

		expect(mocks.createPreviewDeployment).not.toHaveBeenCalled();
		expect(mocks.queueAdd).not.toHaveBeenCalled();
		expect(res.status).toHaveBeenCalledWith(200);
	});

	it("creates a preview when a label event opts a pull request in", async () => {
		mocks.applicationsFindMany.mockResolvedValue([createApplication()]);
		const res = createResponse();

		await callHandler(createPullRequestRequest("labeled"), res);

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

		await callHandler(createPullRequestRequest("labeled"), createResponse());
		await callHandler(createPullRequestRequest("opened"), createResponse());
		expect(mocks.queueAdd).toHaveBeenCalledTimes(1);

		await callHandler(
			synchronize satisfies RequestDescriptor,
			createResponse(),
		);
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
				callHandler(createPullRequestRequest(action), createResponse()),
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

		await callHandler(createPullRequestRequest("opened"), res);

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
			callHandler(createPullRequestRequest("opened"), res),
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
	}) satisfies RequestDescriptor;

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

		await callHandler(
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

		await callHandler(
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

		await callHandler(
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

describe("GitHub app webhook wait for checks", () => {
	const githubProvider = {
		githubId: "github-provider-id",
		githubInstallationId: 12345,
		githubWebhookSecret: "webhook-secret",
	};

	const passingSuite = {
		head_sha: "abc123",
		status: "completed",
		conclusion: "success",
		latest_check_runs_count: 1,
	};

	const createCheckSuiteRequest = (
		action: string,
		checkSuite: Record<string, unknown> = {},
	) =>
		({
			headers: {
				"x-hub-signature-256": "sha256=test-signature",
				"x-github-event": "check_suite",
			},
			body: {
				installation: {
					id: 12345,
				},
				action,
				check_suite: {
					head_sha: "abc123",
					head_branch: "main",
					before: "before123",
					after: "abc123",
					status: action === "completed" ? "completed" : "queued",
					conclusion: action === "completed" ? "success" : null,
					head_commit: {
						id: "abc123",
						message: "fix: trigger deployment",
					},
					...checkSuite,
				},
				repository: {
					name: "dokploy",
					owner: {
						login: "agentHits",
					},
				},
			},
		}) satisfies RequestDescriptor;

	const waitingApplication = {
		applicationId: "application-id",
		serverId: null,
		watchPaths: null,
		waitForChecks: true,
	};

	const waitingCompose = {
		composeId: "compose-id",
		serverId: null,
		watchPaths: null,
		waitForChecks: true,
	};

	beforeEach(() => {
		vi.clearAllMocks();
		mocks.githubFindFirst.mockResolvedValue(githubProvider);
		mocks.verify.mockResolvedValue(true);
		mocks.shouldDeploy.mockReturnValue(true);
		mocks.applicationsFindMany.mockResolvedValue([]);
		mocks.composeFindMany.mockResolvedValue([]);
		mocks.queueAdd.mockResolvedValue({ id: "job-id" });
		mocks.listCheckSuites.mockResolvedValue([passingSuite]);
		mocks.areCheckSuitesPassing.mockReturnValue(true);
		mocks.getChangedFiles.mockResolvedValue(["src/index.ts"]);
		mocks.isCloud = false;
		mocks.deploy.mockResolvedValue({});
	});

	it("does not deploy a push when the application waits for checks", async () => {
		mocks.applicationsFindMany.mockResolvedValue([waitingApplication]);
		const res = createResponse();

		await callHandler(createPushRequest("main"), res);

		expect(mocks.queueAdd).not.toHaveBeenCalled();
		expect(mocks.shouldDeploy).not.toHaveBeenCalled();
		expect(res.status).toHaveBeenCalledWith(200);
		expect(res.json).toHaveBeenCalledWith({
			message: "Deployed 0 apps, 1 waiting for checks",
		});
	});

	it("does not deploy a push when the compose service waits for checks", async () => {
		mocks.composeFindMany.mockResolvedValue([waitingCompose]);
		const res = createResponse();

		await callHandler(createPushRequest("main"), res);

		expect(mocks.queueAdd).not.toHaveBeenCalled();
		expect(res.json).toHaveBeenCalledWith({
			message: "Deployed 0 apps, 1 waiting for checks",
		});
	});

	it("still deploys the other services of the push", async () => {
		mocks.applicationsFindMany.mockResolvedValue([
			waitingApplication,
			{ applicationId: "other-id", serverId: null, waitForChecks: false },
		]);
		const res = createResponse();

		await callHandler(createPushRequest("main"), res);

		expect(mocks.queueAdd).toHaveBeenCalledTimes(1);
		expect(mocks.queueAdd).toHaveBeenCalledWith(
			"deployments",
			expect.objectContaining({ applicationId: "other-id" }),
			expect.anything(),
		);
		expect(res.json).toHaveBeenCalledWith({
			message: "Deployed 1 apps, 1 waiting for checks",
		});
	});

	it("keeps deploying tag pushes right away", async () => {
		mocks.applicationsFindMany.mockResolvedValue([waitingApplication]);
		const res = createResponse();

		await callHandler(createTagRequest("v1.0.0"), res);

		expect(mocks.queueAdd).toHaveBeenCalledTimes(1);
		expect(res.json).toHaveBeenCalledWith({
			message: "Deployed 1 apps based on tag v1.0.0",
		});
	});

	it("looks up the services waiting for checks on the branch of the suite", async () => {
		mocks.applicationsFindMany.mockImplementation(({ where }) => {
			const matches =
				getConditionValue(where, "application.sourceType") === "github" &&
				getConditionValue(where, "application.autoDeploy") === true &&
				getConditionValue(where, "application.triggerType") === "push" &&
				getConditionValue(where, "application.waitForChecks") === true &&
				getConditionValue(where, "application.branch") === "main" &&
				getConditionValue(where, "application.repository") === "dokploy" &&
				getConditionValue(where, "application.owner") === "agentHits" &&
				getConditionValue(where, "application.githubId") ===
					"github-provider-id";

			return Promise.resolve(matches ? [waitingApplication] : []);
		});
		mocks.composeFindMany.mockImplementation(({ where }) => {
			const matches =
				getConditionValue(where, "compose.sourceType") === "github" &&
				getConditionValue(where, "compose.autoDeploy") === true &&
				getConditionValue(where, "compose.triggerType") === "push" &&
				getConditionValue(where, "compose.waitForChecks") === true &&
				getConditionValue(where, "compose.branch") === "main" &&
				getConditionValue(where, "compose.repository") === "dokploy" &&
				getConditionValue(where, "compose.owner") === "agentHits" &&
				getConditionValue(where, "compose.githubId") === "github-provider-id";

			return Promise.resolve(matches ? [waitingCompose] : []);
		});
		const res = createResponse();

		await callHandler(createCheckSuiteRequest("completed"), res);

		expect(mocks.queueAdd).toHaveBeenCalledTimes(2);
		expect(res.json).toHaveBeenCalledWith({
			message: "Deployed 2 apps after checks passed",
		});
	});

	it("deploys the application once every suite on the commit passed", async () => {
		mocks.applicationsFindMany.mockResolvedValue([waitingApplication]);
		const res = createResponse();

		await callHandler(createCheckSuiteRequest("completed"), res);

		expect(mocks.listCheckSuites).toHaveBeenCalledWith(
			githubProvider,
			"agentHits",
			"dokploy",
			"heads/main",
		);
		expect(mocks.areCheckSuitesPassing).toHaveBeenCalledWith([passingSuite]);
		expect(mocks.queueAdd).toHaveBeenCalledWith(
			"deployments",
			{
				applicationId: "application-id",
				titleLog: "fix: trigger deployment",
				descriptionLog: "Hash: abc123",
				type: "deploy",
				applicationType: "application",
				server: false,
			},
			expect.objectContaining({
				removeOnComplete: true,
				removeOnFail: true,
			}),
		);
		expect(res.status).toHaveBeenCalledWith(200);
		expect(res.json).toHaveBeenCalledWith({
			message: "Deployed 1 apps after checks passed",
		});
	});

	it("deploys compose services the same way", async () => {
		mocks.composeFindMany.mockResolvedValue([waitingCompose]);
		const res = createResponse();

		await callHandler(createCheckSuiteRequest("completed"), res);

		expect(mocks.queueAdd).toHaveBeenCalledWith(
			"deployments",
			{
				composeId: "compose-id",
				titleLog: "fix: trigger deployment",
				descriptionLog: "Hash: abc123",
				type: "deploy",
				applicationType: "compose",
				server: false,
			},
			expect.anything(),
		);
		expect(res.json).toHaveBeenCalledWith({
			message: "Deployed 1 apps after checks passed",
		});
	});

	it("does not deploy while checks are running or failed", async () => {
		mocks.applicationsFindMany.mockResolvedValue([waitingApplication]);
		mocks.areCheckSuitesPassing.mockReturnValue(false);
		const res = createResponse();

		await callHandler(createCheckSuiteRequest("completed"), res);

		expect(mocks.queueAdd).not.toHaveBeenCalled();
		expect(res.json).toHaveBeenCalledWith({
			message: "Checks have not all passed yet",
		});
	});

	it("does not deploy when a newer push replaced the commit on the branch", async () => {
		mocks.applicationsFindMany.mockResolvedValue([waitingApplication]);
		mocks.listCheckSuites.mockResolvedValue([
			{ ...passingSuite, head_sha: "def456" },
		]);
		const res = createResponse();

		await callHandler(createCheckSuiteRequest("completed"), res);

		expect(mocks.areCheckSuitesPassing).not.toHaveBeenCalled();
		expect(mocks.queueAdd).not.toHaveBeenCalled();
		expect(res.json).toHaveBeenCalledWith({
			message: "Commit is no longer the head of the branch",
		});
	});

	it("does not call the GitHub API when nothing waits on the branch", async () => {
		const res = createResponse();

		await callHandler(createCheckSuiteRequest("completed"), res);

		expect(mocks.listCheckSuites).not.toHaveBeenCalled();
		expect(mocks.queueAdd).not.toHaveBeenCalled();
		expect(res.json).toHaveBeenCalledWith({
			message: "No apps waiting for checks",
		});
	});

	it("ignores check_suite actions other than completed", async () => {
		const res = createResponse();

		await callHandler(createCheckSuiteRequest("requested"), res);

		expect(mocks.applicationsFindMany).not.toHaveBeenCalled();
		expect(res.status).toHaveBeenCalledWith(200);
		expect(res.json).toHaveBeenCalledWith({
			message: "Ignored check_suite action requested",
		});
	});

	it("ignores suites without a branch", async () => {
		const res = createResponse();

		await callHandler(
			createCheckSuiteRequest("completed", { head_branch: null }),
			res,
		);

		expect(mocks.applicationsFindMany).not.toHaveBeenCalled();
		expect(res.json).toHaveBeenCalledWith({
			message: "Ignored check_suite without a branch",
		});
	});

	it("honours skip keywords in the commit message", async () => {
		mocks.applicationsFindMany.mockResolvedValue([waitingApplication]);
		const res = createResponse();

		await callHandler(
			createCheckSuiteRequest("completed", {
				head_commit: { id: "abc123", message: "chore: bump [skip ci]" },
			}),
			res,
		);

		expect(mocks.applicationsFindMany).not.toHaveBeenCalled();
		expect(res.json).toHaveBeenCalledWith({
			message: "Deployment skipped: commit message contains skip keyword",
		});
	});

	it("compares the pushed commits once when a service has watch paths", async () => {
		mocks.applicationsFindMany.mockResolvedValue([
			{ ...waitingApplication, watchPaths: ["src/**"] },
			{
				...waitingApplication,
				applicationId: "docs-id",
				watchPaths: ["docs/**"],
			},
			{ ...waitingApplication, applicationId: "plain-id" },
		]);
		const res = createResponse();

		await callHandler(createCheckSuiteRequest("completed"), res);

		expect(mocks.getChangedFiles).toHaveBeenCalledTimes(1);
		expect(mocks.getChangedFiles).toHaveBeenCalledWith(
			githubProvider,
			"agentHits",
			"dokploy",
			"before123",
			"abc123",
		);
		expect(mocks.shouldDeploy).toHaveBeenCalledWith(
			["src/**"],
			["src/index.ts"],
		);
		expect(mocks.shouldDeploy).toHaveBeenCalledWith(
			["docs/**"],
			["src/index.ts"],
		);
		expect(mocks.queueAdd).toHaveBeenCalledTimes(3);
	});

	it("skips services whose watch paths did not change", async () => {
		mocks.applicationsFindMany.mockResolvedValue([
			{ ...waitingApplication, watchPaths: ["docs/**"] },
		]);
		mocks.shouldDeploy.mockReturnValue(false);
		const res = createResponse();

		await callHandler(createCheckSuiteRequest("completed"), res);

		expect(mocks.queueAdd).not.toHaveBeenCalled();
		expect(res.json).toHaveBeenCalledWith({
			message: "Deployed 0 apps after checks passed",
		});
	});

	it("does not compare commits when no service has watch paths", async () => {
		mocks.applicationsFindMany.mockResolvedValue([
			{ ...waitingApplication, watchPaths: [] },
		]);
		const res = createResponse();

		await callHandler(createCheckSuiteRequest("completed"), res);

		expect(mocks.getChangedFiles).not.toHaveBeenCalled();
		expect(mocks.queueAdd).toHaveBeenCalledTimes(1);
	});

	it("deploys without comparing when the branch has no previous commit", async () => {
		mocks.applicationsFindMany.mockResolvedValue([
			{ ...waitingApplication, watchPaths: ["src/**"] },
		]);
		const res = createResponse();

		await callHandler(
			createCheckSuiteRequest("completed", {
				before: "0000000000000000000000000000000000000000",
			}),
			res,
		);

		expect(mocks.getChangedFiles).not.toHaveBeenCalled();
		expect(mocks.shouldDeploy).not.toHaveBeenCalled();
		expect(mocks.queueAdd).toHaveBeenCalledTimes(1);
	});

	it("dispatches to the cloud deployment service", async () => {
		mocks.isCloud = true;
		mocks.applicationsFindMany.mockResolvedValue([
			{ ...waitingApplication, serverId: "server-id" },
		]);
		const res = createResponse();

		await callHandler(createCheckSuiteRequest("completed"), res);

		expect(mocks.deploy).toHaveBeenCalledWith(
			expect.objectContaining({
				applicationId: "application-id",
				serverId: "server-id",
			}),
		);
		expect(mocks.queueAdd).not.toHaveBeenCalled();
		expect(res.json).toHaveBeenCalledWith({
			message: "Deployed 1 apps after checks passed",
		});
	});

	it("answers 400 when the GitHub API call fails", async () => {
		mocks.applicationsFindMany.mockResolvedValue([waitingApplication]);
		mocks.listCheckSuites.mockRejectedValue(new Error("boom"));
		const res = createResponse();

		await callHandler(createCheckSuiteRequest("completed"), res);

		expect(mocks.queueAdd).not.toHaveBeenCalled();
		expect(res.status).toHaveBeenCalledWith(400);
		expect(res.json).toHaveBeenCalledWith({
			message: "Error deploying after checks passed",
		});
	});
});

function callHandler(
	req: RequestDescriptor,
	res: ReturnType<typeof createNodeResponse>,
) {
	return handler(createNodeRequest(req), res);
}
