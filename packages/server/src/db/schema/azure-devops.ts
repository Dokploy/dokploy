import { relations } from "drizzle-orm";
import { pgTable, text } from "drizzle-orm/pg-core";
import { nanoid } from "nanoid";
import { z } from "zod";
import { gitProvider } from "./git-provider";
import { encryptedText } from "./utils";

export const azureDevops = pgTable("azure_devops", {
	azureDevopsId: text("azureDevopsId")
		.notNull()
		.primaryKey()
		.$defaultFn(() => nanoid()),
	organizationUrl: text("organizationUrl").notNull(),
	personalAccessToken: encryptedText("personalAccessToken").notNull(),
	gitProviderId: text("gitProviderId")
		.notNull()
		.references(() => gitProvider.gitProviderId, { onDelete: "cascade" }),
});

export const azureDevopsProviderRelations = relations(
	azureDevops,
	({ one }) => ({
		gitProvider: one(gitProvider, {
			fields: [azureDevops.gitProviderId],
			references: [gitProvider.gitProviderId],
		}),
	}),
);

const organizationUrl = z
	.string()
	.url()
	.transform((url) => url.replace(/\/+$/, ""));

export const apiCreateAzureDevops = z.object({
	name: z.string().min(1),
	organizationUrl,
	personalAccessToken: z.string().min(1),
});

export const apiUpdateAzureDevops = z.object({
	azureDevopsId: z.string().min(1),
	name: z.string().min(1),
	organizationUrl,
	personalAccessToken: z.string().optional(),
});

export const apiFindOneAzureDevops = z.object({
	azureDevopsId: z.string().min(1),
});

export const apiTestAzureDevopsConnection = z.object({
	azureDevopsId: z.string().optional(),
	organizationUrl,
	personalAccessToken: z.string().optional(),
});

export const apiFindAzureDevopsBranches = z.object({
	azureDevopsId: z.string().optional(),
	project: z.string().min(1),
	repository: z.string().min(1),
});
