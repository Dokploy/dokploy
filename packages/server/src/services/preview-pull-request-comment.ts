import { db } from "@dokploy/server/db";
import {
	applications,
	deployments,
	previewDeployments,
	previewPullRequestComments,
} from "@dokploy/server/db/schema";
import { and, desc, eq, inArray } from "drizzle-orm";
import { authGithub } from "../utils/providers/github";
import { findGithubById } from "./github";

export type PullRequestKey = {
	githubId: string;
	owner: string;
	repository: string;
	pullRequestNumber: string;
};

export type PreviewCommentRow = {
	name: string;
	status: "idle" | "running" | "done" | "error";
	previewUrl: string | null;
	updatedAt: string;
};

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

const COMMENT_MARKER = "<!-- dokploy-preview-comment -->";

const statusLabel = (status: PreviewCommentRow["status"]) => {
	if (status === "done") return "✅ Done";
	if (status === "error") return "❌ Failed";
	return "🔄 Building";
};

export const formatPreviewCommentBody = (rows: PreviewCommentRow[]) => {
	const lines = [...rows]
		.sort((a, b) => a.name.localeCompare(b.name))
		.map(
			(row) =>
				`| ${row.name}  | ${statusLabel(row.status)} | ${row.previewUrl ? `[Preview URL](${row.previewUrl})` : "-"} | ${row.updatedAt} |`,
		);

	return `${COMMENT_MARKER}
### Dokploy Preview Deployment

| Name       | Status       | Preview                             | Updated (UTC)         |
|------------|--------------|-------------------------------------|-----------------------|
${lines.join("\n")}
`;
};

const listPreviewCommentRows = async (
	tx: Transaction,
	key: PullRequestKey,
): Promise<PreviewCommentRow[]> => {
	const apps = await tx.query.applications.findMany({
		where: and(
			eq(applications.githubId, key.githubId),
			eq(applications.owner, key.owner),
			eq(applications.repository, key.repository),
		),
		columns: { name: true },
		with: {
			previewDeployments: {
				where: eq(previewDeployments.pullRequestNumber, key.pullRequestNumber),
				columns: { previewStatus: true, createdAt: true },
				with: {
					domain: { columns: { host: true, https: true } },
					deployments: {
						columns: { createdAt: true, startedAt: true, finishedAt: true },
						orderBy: desc(deployments.createdAt),
						limit: 1,
					},
				},
			},
		},
	});

	return apps.flatMap((app) =>
		app.previewDeployments.map((preview) => {
			const latest = preview.deployments[0];
			return {
				name: app.name,
				status: preview.previewStatus,
				previewUrl: preview.domain
					? `${preview.domain.https ? "https" : "http"}://${preview.domain.host}`
					: null,
				updatedAt:
					latest?.finishedAt ??
					latest?.startedAt ??
					latest?.createdAt ??
					preview.createdAt,
			};
		}),
	);
};

const recordWhere = (key: PullRequestKey) =>
	and(
		eq(previewPullRequestComments.githubId, key.githubId),
		eq(previewPullRequestComments.owner, key.owner),
		eq(previewPullRequestComments.repository, key.repository),
		eq(previewPullRequestComments.pullRequestNumber, key.pullRequestNumber),
	);

// The row lock serializes every writer of this PR's comment, including deploys
// running in another process, so two writers can never both create a comment.
const withLockedRecord = <T>(
	key: PullRequestKey,
	run: (tx: Transaction, commentId: string | null) => Promise<T>,
) =>
	db.transaction(async (tx) => {
		await tx
			.insert(previewPullRequestComments)
			.values(key)
			.onConflictDoNothing();
		const [record] = await tx
			.select({ commentId: previewPullRequestComments.commentId })
			.from(previewPullRequestComments)
			.where(recordWhere(key))
			.for("update");
		return run(tx, record?.commentId ?? null);
	});

const getOctokit = async (githubId: string) =>
	authGithub(await findGithubById(githubId));

const createComment = async (
	tx: Transaction,
	key: PullRequestKey,
	body: string,
) => {
	const octokit = await getOctokit(key.githubId);
	const comment = await octokit.rest.issues.createComment({
		owner: key.owner,
		repo: key.repository,
		issue_number: Number.parseInt(key.pullRequestNumber, 10),
		body,
	});
	const commentId = `${comment.data.id}`;
	await tx
		.update(previewPullRequestComments)
		.set({ commentId })
		.where(recordWhere(key));
	return commentId;
};

export const ensurePullRequestComment = (key: PullRequestKey) =>
	withLockedRecord(key, async (tx, commentId) => {
		if (commentId) return commentId;
		const rows = await listPreviewCommentRows(tx, key);
		return createComment(tx, key, formatPreviewCommentBody(rows));
	});

const isNotFound = (error: unknown) =>
	typeof error === "object" &&
	error !== null &&
	"status" in error &&
	error.status === 404;

export const syncPullRequestComment = async (key: PullRequestKey) => {
	try {
		await withLockedRecord(key, async (tx, commentId) => {
			const rows = await listPreviewCommentRows(tx, key);
			if (rows.length === 0) return;
			const body = formatPreviewCommentBody(rows);

			if (commentId) {
				try {
					const octokit = await getOctokit(key.githubId);
					await octokit.rest.issues.updateComment({
						owner: key.owner,
						repo: key.repository,
						comment_id: Number.parseInt(commentId, 10),
						body,
					});
					return;
				} catch (error) {
					if (!isNotFound(error)) throw error;
				}
			}

			const newCommentId = await createComment(tx, key, body);
			const appIds = tx
				.select({ applicationId: applications.applicationId })
				.from(applications)
				.where(
					and(
						eq(applications.githubId, key.githubId),
						eq(applications.owner, key.owner),
						eq(applications.repository, key.repository),
					),
				);
			await tx
				.update(previewDeployments)
				.set({ pullRequestCommentId: newCommentId })
				.where(
					and(
						eq(previewDeployments.pullRequestNumber, key.pullRequestNumber),
						inArray(previewDeployments.applicationId, appIds),
					),
				);
		});
	} catch (error) {
		console.error("Failed to update the preview pull request comment:", error);
	}
};

export const syncPullRequestCommentForPreview = async (
	previewDeploymentId: string,
) => {
	try {
		const preview = await db.query.previewDeployments.findFirst({
			where: eq(previewDeployments.previewDeploymentId, previewDeploymentId),
			columns: { pullRequestNumber: true },
			with: {
				application: {
					columns: { githubId: true, owner: true, repository: true },
				},
			},
		});
		const application = preview?.application;
		if (!preview || !application?.githubId) return;

		await syncPullRequestComment({
			githubId: application.githubId,
			owner: application.owner ?? "",
			repository: application.repository ?? "",
			pullRequestNumber: preview.pullRequestNumber,
		});
	} catch (error) {
		console.error("Failed to update the preview pull request comment:", error);
	}
};
