import { pgTable, text, unique } from "drizzle-orm/pg-core";
import { nanoid } from "nanoid";
import { github } from "./github";

export const previewPullRequestComments = pgTable(
	"preview_pull_request_comments",
	{
		previewPullRequestCommentId: text("previewPullRequestCommentId")
			.notNull()
			.primaryKey()
			.$defaultFn(() => nanoid()),
		githubId: text("githubId")
			.notNull()
			.references(() => github.githubId, { onDelete: "cascade" }),
		owner: text("owner").notNull(),
		repository: text("repository").notNull(),
		pullRequestNumber: text("pullRequestNumber").notNull(),
		commentId: text("commentId"),
		createdAt: text("createdAt")
			.notNull()
			.$defaultFn(() => new Date().toISOString()),
	},
	(table) => [
		unique("preview_pr_comment_unique").on(
			table.githubId,
			table.owner,
			table.repository,
			table.pullRequestNumber,
		),
	],
);
