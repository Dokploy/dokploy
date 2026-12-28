ALTER TABLE "preview_deployments" ALTER COLUMN "branch" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "preview_deployments" ALTER COLUMN "pullRequestId" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "preview_deployments" ALTER COLUMN "pullRequestNumber" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "preview_deployments" ALTER COLUMN "pullRequestURL" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "preview_deployments" ALTER COLUMN "pullRequestTitle" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "preview_deployments" ALTER COLUMN "pullRequestCommentId" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "application" ADD COLUMN "previewIsolatedVolumes" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "preview_deployments" ADD COLUMN "imageTag" text;--> statement-breakpoint
CREATE UNIQUE INDEX "preview_deployments_branch_unique" ON "preview_deployments" USING btree ("applicationId","branch") WHERE "preview_deployments"."pullRequestId" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "preview_deployments_image_tag_unique" ON "preview_deployments" USING btree ("applicationId","imageTag");--> statement-breakpoint
UPDATE "application" SET "previewIsolatedVolumes" = false;
