CREATE TABLE "preview_pull_request_comments" (
	"previewPullRequestCommentId" text PRIMARY KEY NOT NULL,
	"githubId" text NOT NULL,
	"owner" text NOT NULL,
	"repository" text NOT NULL,
	"pullRequestNumber" text NOT NULL,
	"commentId" text,
	"createdAt" text NOT NULL,
	CONSTRAINT "preview_pr_comment_unique" UNIQUE("githubId","owner","repository","pullRequestNumber")
);
--> statement-breakpoint
ALTER TABLE "preview_pull_request_comments" ADD CONSTRAINT "preview_pull_request_comments_githubId_github_githubId_fk" FOREIGN KEY ("githubId") REFERENCES "public"."github"("githubId") ON DELETE cascade ON UPDATE no action;