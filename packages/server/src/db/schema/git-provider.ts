import { relations } from "drizzle-orm";
import { boolean, jsonb, pgEnum, pgTable, text } from "drizzle-orm/pg-core";
import { nanoid } from "nanoid";
import { z } from "zod";
import { organization } from "./account";
import { azureDevops } from "./azure-devops";
import { bitbucket } from "./bitbucket";
import { gitea } from "./gitea";
import { github } from "./github";
import { gitlab } from "./gitlab";
import { user } from "./user";

// Keyed by the provider's repo id (uuid on Bitbucket) so a rename can't lift the exclusion.
export type ExcludedRepository = { id: string; name: string };

export const gitProviderType = pgEnum("gitProviderType", [
	"github",
	"gitlab",
	"bitbucket",
	"gitea",
	"azure-devops",
]);

export const gitProvider = pgTable("git_provider", {
	gitProviderId: text("gitProviderId")
		.notNull()
		.primaryKey()
		.$defaultFn(() => nanoid()),
	name: text("name").notNull(),
	providerType: gitProviderType("providerType").notNull().default("github"),
	createdAt: text("createdAt")
		.notNull()
		.$defaultFn(() => new Date().toISOString()),
	organizationId: text("organizationId")
		.notNull()
		.references(() => organization.id, { onDelete: "cascade" }),
	userId: text("userId")
		.notNull()
		.references(() => user.id, { onDelete: "cascade" }),
	sharedWithOrganization: boolean("sharedWithOrganization")
		.notNull()
		.default(false),
	excludedRepositories: jsonb("excludedRepositories")
		.$type<ExcludedRepository[]>()
		.notNull()
		.default([]),
});

export const gitProviderRelations = relations(gitProvider, ({ one }) => ({
	github: one(github, {
		fields: [gitProvider.gitProviderId],
		references: [github.gitProviderId],
	}),
	gitlab: one(gitlab, {
		fields: [gitProvider.gitProviderId],
		references: [gitlab.gitProviderId],
	}),
	bitbucket: one(bitbucket, {
		fields: [gitProvider.gitProviderId],
		references: [bitbucket.gitProviderId],
	}),
	gitea: one(gitea, {
		fields: [gitProvider.gitProviderId],
		references: [gitea.gitProviderId],
	}),
	azureDevops: one(azureDevops, {
		fields: [gitProvider.gitProviderId],
		references: [azureDevops.gitProviderId],
	}),
	organization: one(organization, {
		fields: [gitProvider.organizationId],
		references: [organization.id],
	}),
	user: one(user, {
		fields: [gitProvider.userId],
		references: [user.id],
	}),
}));

export const apiRemoveGitProvider = z.object({
	gitProviderId: z.string().min(1),
});

export const apiToggleShareGitProvider = z.object({
	gitProviderId: z.string().min(1),
	sharedWithOrganization: z.boolean(),
});

export const apiUpdateRepositoryExclusions = z.object({
	gitProviderId: z.string().min(1),
	excludedRepositories: z
		.array(z.object({ id: z.string().min(1), name: z.string().min(1) }))
		.max(5000),
});

export const apiFindRepositoryExclusions = z.object({
	gitProviderId: z.string().min(1),
});
