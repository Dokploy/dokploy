import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	lockRecord: vi.fn(),
	findApplications: vi.fn(),
	updateSet: vi.fn(),
	createComment: vi.fn(),
	updateComment: vi.fn(),
	findPreview: vi.fn(),
	state: { inTransaction: false },
}));

vi.mock("@dokploy/server/db", () => {
	const tx = {
		insert: vi.fn(() => ({
			values: vi.fn(() => ({
				onConflictDoNothing: vi.fn().mockResolvedValue(undefined),
			})),
		})),
		select: vi.fn(() => ({
			from: vi.fn(() => ({
				where: vi.fn(() => ({ for: mocks.lockRecord })),
			})),
		})),
		update: vi.fn(() => ({
			set: (values: unknown) => {
				mocks.updateSet(values);
				return { where: vi.fn().mockResolvedValue(undefined) };
			},
		})),
		query: {
			applications: { findMany: mocks.findApplications },
		},
	};
	return {
		db: {
			transaction: vi.fn(async (run: (t: typeof tx) => unknown) => {
				mocks.state.inTransaction = true;
				try {
					return await run(tx);
				} finally {
					mocks.state.inTransaction = false;
				}
			}),
			query: {
				previewDeployments: { findFirst: mocks.findPreview },
			},
		},
	};
});

vi.mock("@dokploy/server/services/github", () => ({
	// The transaction already holds a pool connection; querying the pool from
	// inside it can starve the pool when many previews sync at once.
	findGithubById: vi.fn(async () => {
		if (mocks.state.inTransaction) {
			throw new Error("queried the connection pool inside the transaction");
		}
		return { githubId: "gh-1" };
	}),
}));

vi.mock("@dokploy/server/utils/providers/github", () => ({
	authGithub: vi.fn(() => ({
		rest: {
			issues: {
				createComment: mocks.createComment,
				updateComment: mocks.updateComment,
			},
		},
	})),
}));

const {
	ensurePullRequestComment,
	formatPreviewCommentBody,
	syncPullRequestComment,
	syncPullRequestCommentForPreview,
} = await import("@dokploy/server/services/preview-pull-request-comment");

const key = {
	githubId: "gh-1",
	owner: "acme",
	repository: "web",
	pullRequestNumber: "42",
};

const application = (
	name: string,
	previewStatus: string,
	domainHost: string | null = `${name.toLowerCase()}.example.com`,
) => ({
	name,
	previewDeployments: [
		{
			previewStatus,
			createdAt: "2026-12-08T10:00:00.000Z",
			domain: domainHost ? { host: domainHost, https: true } : null,
			deployments: [
				{
					createdAt: "2026-12-08T10:01:00.000Z",
					startedAt: "2026-12-08T10:01:00.000Z",
					finishedAt: "2026-12-08T10:05:00.000Z",
				},
			],
		},
	],
});

describe("formatPreviewCommentBody", () => {
	const row = {
		previewUrl: "https://x.example.com",
		updatedAt: "2026-12-08T10:05:00.000Z",
	};

	it("starts with the marker and heading and sorts rows by name", () => {
		const body = formatPreviewCommentBody([
			{ ...row, name: "Storybook", status: "done" },
			{ ...row, name: "API", status: "done" },
		]);

		expect(
			body.startsWith(
				"<!-- dokploy-preview-comment -->\n### Dokploy Preview Deployment",
			),
		).toBe(true);
		expect(body.indexOf("| API")).toBeLessThan(body.indexOf("| Storybook"));
		expect(body).toContain("✅ Done");
		expect(body).toContain("[Preview URL](https://x.example.com)");
		expect(body).toContain("2026-12-08T10:05:00.000Z");
	});

	it("keeps today's status labels", () => {
		const body = (status: "idle" | "running" | "done" | "error") =>
			formatPreviewCommentBody([{ ...row, name: "App", status }]);

		expect(body("idle")).toContain("🔄 Building");
		expect(body("running")).toContain("🔄 Building");
		expect(body("error")).toContain("❌ Failed");
	});

	it("shows a dash while the preview has no domain", () => {
		const body = formatPreviewCommentBody([
			{ ...row, name: "App", status: "idle", previewUrl: null },
		]);

		expect(body).toContain("| - |");
	});
});

describe("syncPullRequestComment", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mocks.findApplications.mockResolvedValue([
			application("Storybook", "running"),
			application("API", "done"),
		]);
		mocks.createComment.mockResolvedValue({ data: { id: 1000 } });
		mocks.updateComment.mockResolvedValue({});
	});

	it("edits the recorded comment with a row for every app", async () => {
		mocks.lockRecord.mockResolvedValue([{ commentId: "999" }]);

		await syncPullRequestComment(key);

		expect(mocks.createComment).not.toHaveBeenCalled();
		expect(mocks.updateComment).toHaveBeenCalledWith(
			expect.objectContaining({
				owner: "acme",
				repo: "web",
				comment_id: 999,
				body: expect.stringMatching(
					/\| API .*✅ Done[\s\S]*\| Storybook .*🔄 Building/,
				),
			}),
		);
	});

	it("uses the latest deployment's finish time as Updated", async () => {
		mocks.lockRecord.mockResolvedValue([{ commentId: "999" }]);

		await syncPullRequestComment(key);

		expect(mocks.updateComment.mock.calls[0]?.[0].body).toContain(
			"2026-12-08T10:05:00.000Z",
		);
	});

	it("creates a new comment when the recorded one was deleted", async () => {
		mocks.lockRecord.mockResolvedValue([{ commentId: "999" }]);
		mocks.updateComment.mockRejectedValue(
			Object.assign(new Error("Not Found"), { status: 404 }),
		);

		await syncPullRequestComment(key);

		expect(mocks.createComment).toHaveBeenCalledTimes(1);
		expect(mocks.createComment).toHaveBeenCalledWith(
			expect.objectContaining({ issue_number: 42 }),
		);
		expect(mocks.updateSet).toHaveBeenCalledWith({ commentId: "1000" });
		expect(mocks.updateSet).toHaveBeenCalledWith({
			pullRequestCommentId: "1000",
		});
	});

	it("creates the comment when none is recorded yet", async () => {
		mocks.lockRecord.mockResolvedValue([{ commentId: null }]);

		await syncPullRequestComment(key);

		expect(mocks.updateComment).not.toHaveBeenCalled();
		expect(mocks.createComment).toHaveBeenCalledTimes(1);
	});

	it("leaves GitHub alone when no previews are left", async () => {
		mocks.lockRecord.mockResolvedValue([{ commentId: "999" }]);
		mocks.findApplications.mockResolvedValue([
			{ name: "API", previewDeployments: [] },
		]);

		await syncPullRequestComment(key);

		expect(mocks.updateComment).not.toHaveBeenCalled();
		expect(mocks.createComment).not.toHaveBeenCalled();
	});

	it("logs GitHub errors instead of throwing", async () => {
		mocks.lockRecord.mockResolvedValue([{ commentId: "999" }]);
		mocks.updateComment.mockRejectedValue(
			Object.assign(new Error("Server Error"), { status: 500 }),
		);
		const consoleError = vi
			.spyOn(console, "error")
			.mockImplementation(() => undefined);

		await expect(syncPullRequestComment(key)).resolves.toBeUndefined();

		expect(mocks.createComment).not.toHaveBeenCalled();
		expect(consoleError).toHaveBeenCalled();
		consoleError.mockRestore();
	});
});

describe("ensurePullRequestComment", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mocks.findApplications.mockResolvedValue([]);
		mocks.createComment.mockResolvedValue({ data: { id: 1000 } });
	});

	it("creates and records the comment when none exists", async () => {
		mocks.lockRecord.mockResolvedValue([{ commentId: null }]);

		await expect(ensurePullRequestComment(key)).resolves.toBe("1000");

		expect(mocks.createComment).toHaveBeenCalledWith(
			expect.objectContaining({
				body: expect.stringContaining("<!-- dokploy-preview-comment -->"),
			}),
		);
		expect(mocks.updateSet).toHaveBeenCalledWith({ commentId: "1000" });
	});

	it("reuses the recorded comment without calling GitHub", async () => {
		mocks.lockRecord.mockResolvedValue([{ commentId: "999" }]);

		await expect(ensurePullRequestComment(key)).resolves.toBe("999");

		expect(mocks.createComment).not.toHaveBeenCalled();
	});

	it("throws when GitHub refuses the comment", async () => {
		mocks.lockRecord.mockResolvedValue([{ commentId: null }]);
		mocks.createComment.mockRejectedValue(new Error("Forbidden"));

		await expect(ensurePullRequestComment(key)).rejects.toThrow("Forbidden");
	});
});

describe("syncPullRequestCommentForPreview", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mocks.lockRecord.mockResolvedValue([{ commentId: "999" }]);
		mocks.findApplications.mockResolvedValue([application("API", "done")]);
		mocks.updateComment.mockResolvedValue({});
	});

	it("syncs the comment of the preview's pull request", async () => {
		mocks.findPreview.mockResolvedValue({
			pullRequestNumber: "42",
			application: { githubId: "gh-1", owner: "acme", repository: "web" },
		});

		await syncPullRequestCommentForPreview("preview-1");

		expect(mocks.updateComment).toHaveBeenCalledWith(
			expect.objectContaining({ comment_id: 999 }),
		);
	});

	it("does nothing for an app without a GitHub provider", async () => {
		mocks.findPreview.mockResolvedValue({
			pullRequestNumber: "42",
			application: { githubId: null, owner: "acme", repository: "web" },
		});

		await syncPullRequestCommentForPreview("preview-1");

		expect(mocks.updateComment).not.toHaveBeenCalled();
	});
});
