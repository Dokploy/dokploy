import { relations, sql } from "drizzle-orm";
import { pgTable, text, uniqueIndex } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { nanoid } from "nanoid";
import { z } from "zod";
import { VALID_BRANCH_REGEX } from "../../utils/git-branch-validation";
import { VALID_IMAGE_TAG_REGEX } from "../../utils/image-tag";
import { applications } from "./application";
import { deployments } from "./deployment";
import { domains } from "./domain";
import { applicationStatus } from "./shared";
import { generateAppName } from "./utils";

export const previewDeployments = pgTable(
	"preview_deployments",
	{
		previewDeploymentId: text("previewDeploymentId")
			.notNull()
			.primaryKey()
			.$defaultFn(() => nanoid()),
		branch: text("branch"),
		imageTag: text("imageTag"),
		pullRequestId: text("pullRequestId"),
		pullRequestNumber: text("pullRequestNumber"),
		pullRequestURL: text("pullRequestURL"),
		pullRequestTitle: text("pullRequestTitle"),
		pullRequestCommentId: text("pullRequestCommentId"),
		previewStatus: applicationStatus("previewStatus").notNull().default("idle"),
		appName: text("appName")
			.notNull()
			.$defaultFn(() => generateAppName("preview"))
			.unique(),
		applicationId: text("applicationId")
			.notNull()
			.references(() => applications.applicationId, {
				onDelete: "cascade",
			}),
		domainId: text("domainId").references(() => domains.domainId, {
			onDelete: "cascade",
		}),
		createdAt: text("createdAt")
			.notNull()
			.$defaultFn(() => new Date().toISOString()),
	},
	(t) => [
		uniqueIndex("preview_deployments_branch_unique")
			.on(t.applicationId, t.branch)
			.where(sql`${t.pullRequestId} is null`),
		uniqueIndex("preview_deployments_image_tag_unique").on(
			t.applicationId,
			t.imageTag,
		),
	],
);

export const previewDeploymentsRelations = relations(
	previewDeployments,
	({ one, many }) => ({
		deployments: many(deployments),
		domain: one(domains, {
			fields: [previewDeployments.domainId],
			references: [domains.domainId],
		}),
		application: one(applications, {
			fields: [previewDeployments.applicationId],
			references: [applications.applicationId],
		}),
	}),
);

export const createSchema = createInsertSchema(previewDeployments, {
	applicationId: z.string(),
});

export const apiCreatePreviewDeployment = z.object({
	applicationId: z.string().min(1),
	branch: z
		.string()
		.regex(VALID_BRANCH_REGEX, "Invalid branch name")
		.optional()
		.describe("Branch to deploy, for applications connected to a repository"),
	tag: z
		.string()
		.regex(VALID_IMAGE_TAG_REGEX, "Invalid image tag")
		.optional()
		.describe("Image tag to deploy, for applications that use a Docker image"),
});
