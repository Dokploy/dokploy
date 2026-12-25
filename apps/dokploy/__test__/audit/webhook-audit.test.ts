import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	createAuditLog: vi.fn(),
	findApplication: vi.fn(),
	findCompose: vi.fn(),
}));

vi.mock("@dokploy/server/db", () => ({
	db: {
		query: {
			applications: { findFirst: mocks.findApplication },
			compose: { findFirst: mocks.findCompose },
		},
	},
}));

vi.mock("@dokploy/server/services/proprietary/audit-log", () => ({
	createAuditLog: mocks.createAuditLog,
}));

import { auditWebhookDeploy } from "@/server/services/webhook-audit";

const target = {
	appName: "web-abc",
	environment: { project: { organizationId: "org-1" } },
};
const job = {
	applicationId: "app-1",
	applicationType: "application",
	type: "deploy",
	titleLog: "fix: login\n\nlong body",
	descriptionLog: "Hash: abc123",
} as const;

const audit = (headers: Record<string, string>, body: unknown, custom = {}) =>
	auditWebhookDeploy(
		{ headers, socket: { remoteAddress: "140.82.115.1" } } as never,
		body,
		{ ...job, ...custom } as never,
	);

describe("auditWebhookDeploy", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mocks.findApplication.mockResolvedValue(target);
		mocks.findCompose.mockResolvedValue(target);
	});

	it("records who pushed, the branch and the commit", async () => {
		await audit(
			{ "x-github-event": "push" },
			{ ref: "refs/heads/feat/login", pusher: { name: "octocat" } },
		);
		expect(mocks.createAuditLog).toHaveBeenCalledWith(
			expect.objectContaining({
				organizationId: "org-1",
				userId: null,
				userEmail: "GitHub webhook",
				action: "deploy",
				resourceType: "application",
				resourceId: "app-1",
				resourceName: "web-abc",
				metadata: {
					pushedBy: "octocat",
					branch: "feat/login",
					tag: undefined,
					commit: "abc123",
					message: "fix: login",
				},
				request: expect.objectContaining({
					ip: "140.82.115.1",
					authMethod: "webhook",
				}),
			}),
		);
	});

	it.each([
		[
			"Gitea webhook",
			{ "x-gitea-event": "push", "x-github-event": "push" },
			{ ref: "refs/heads/main", pusher: { login: "ana" } },
		],
		[
			"GitLab webhook",
			{ "x-gitlab-event": "Push Hook" },
			{ ref: "refs/heads/main", user_username: "ana" },
		],
		[
			"Bitbucket webhook",
			{ "x-event-key": "repo:push" },
			{
				push: { changes: [{ new: { name: "main" } }] },
				actor: { display_name: "ana" },
			},
		],
		[
			"Azure DevOps webhook",
			{},
			{
				eventType: "git.push",
				resource: {
					refUpdates: [{ name: "refs/heads/main" }],
					pushedBy: { displayName: "ana" },
				},
			},
		],
	])("understands the payload of a %s", async (userEmail, headers, body) => {
		await audit(headers as Record<string, string>, body);
		expect(mocks.createAuditLog).toHaveBeenCalledWith(
			expect.objectContaining({
				userEmail,
				metadata: expect.objectContaining({ pushedBy: "ana", branch: "main" }),
			}),
		);
	});

	it("tells tags apart from branches", async () => {
		await audit({ "x-github-event": "push" }, { ref: "refs/tags/v1.0.0" });
		expect(mocks.createAuditLog.mock.calls[0]?.[0].metadata).toMatchObject({
			tag: "v1.0.0",
			branch: undefined,
		});
	});

	it("handles a compose and a call without payload", async () => {
		await audit({}, undefined, {
			applicationType: "compose",
			composeId: "compose-1",
			descriptionLog: "Hash: ",
		});
		expect(mocks.createAuditLog).toHaveBeenCalledWith(
			expect.objectContaining({
				userEmail: "Deploy webhook",
				resourceType: "compose",
				resourceId: "compose-1",
				metadata: expect.objectContaining({ commit: undefined }),
			}),
		);
	});

	it("records a push without commit message", async () => {
		await audit({ "x-github-event": "push" }, {}, { titleLog: undefined });
		expect(mocks.createAuditLog).toHaveBeenCalledTimes(1);
	});

	it("never breaks the deploy when auditing fails", async () => {
		vi.spyOn(console, "error").mockImplementation(() => {});
		mocks.findApplication.mockRejectedValue(new Error("db down"));
		await expect(audit({}, {})).resolves.toBeUndefined();
	});
});
