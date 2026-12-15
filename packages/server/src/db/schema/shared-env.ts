import { relations, sql } from "drizzle-orm";
import {
	check,
	index,
	integer,
	pgTable,
	text,
	unique,
} from "drizzle-orm/pg-core";
import { nanoid } from "nanoid";
import { z } from "zod";
import { applications } from "./application";
import { compose } from "./compose";
import { environments } from "./environment";
import { encryptedText } from "./utils";

export const sharedEnv = pgTable(
	"shared_env",
	{
		sharedEnvId: text("sharedEnvId")
			.notNull()
			.primaryKey()
			.$defaultFn(() => nanoid()),
		name: text("name").notNull(),
		env: encryptedText("env").notNull().default(""),
		environmentId: text("environmentId")
			.notNull()
			.references(() => environments.environmentId, { onDelete: "cascade" }),
		createdAt: text("createdAt")
			.notNull()
			.$defaultFn(() => new Date().toISOString()),
	},
	(table) => [
		unique("shared_env_environment_name_unique").on(
			table.environmentId,
			table.name,
		),
	],
);

// Position sets merge order; later wins.
export const sharedEnvLink = pgTable(
	"shared_env_link",
	{
		sharedEnvLinkId: text("sharedEnvLinkId")
			.notNull()
			.primaryKey()
			.$defaultFn(() => nanoid()),
		sharedEnvId: text("sharedEnvId")
			.notNull()
			.references(() => sharedEnv.sharedEnvId, { onDelete: "cascade" }),
		applicationId: text("applicationId").references(
			() => applications.applicationId,
			{ onDelete: "cascade" },
		),
		composeId: text("composeId").references(() => compose.composeId, {
			onDelete: "cascade",
		}),
		position: integer("position").notNull().default(0),
	},
	(table) => [
		unique("shared_env_link_application_unique").on(
			table.sharedEnvId,
			table.applicationId,
		),
		unique("shared_env_link_compose_unique").on(
			table.sharedEnvId,
			table.composeId,
		),
		index("shared_env_link_applicationId_idx").on(table.applicationId),
		index("shared_env_link_composeId_idx").on(table.composeId),
		check(
			"shared_env_link_one_service",
			sql`num_nonnulls(${table.applicationId}, ${table.composeId}) = 1`,
		),
	],
);

export const sharedEnvRelations = relations(sharedEnv, ({ one, many }) => ({
	environment: one(environments, {
		fields: [sharedEnv.environmentId],
		references: [environments.environmentId],
	}),
	links: many(sharedEnvLink),
}));

export const sharedEnvLinkRelations = relations(sharedEnvLink, ({ one }) => ({
	sharedEnv: one(sharedEnv, {
		fields: [sharedEnvLink.sharedEnvId],
		references: [sharedEnv.sharedEnvId],
	}),
	application: one(applications, {
		fields: [sharedEnvLink.applicationId],
		references: [applications.applicationId],
	}),
	compose: one(compose, {
		fields: [sharedEnvLink.composeId],
		references: [compose.composeId],
	}),
}));

export const sharedEnvName = z
	.string()
	.regex(
		/^[a-z0-9][a-z0-9_-]{0,63}$/,
		"Use lowercase letters, digits, - and _ (max 64)",
	);

export const sharedEnvServiceType = z.enum(["application", "compose"]);
export type SharedEnvServiceType = z.infer<typeof sharedEnvServiceType>;

export const apiCreateSharedEnv = z.object({
	environmentId: z.string().min(1),
	name: sharedEnvName,
	env: z.string().optional(),
});

export const apiUpdateSharedEnv = z.object({
	sharedEnvId: z.string().min(1),
	name: sharedEnvName.optional(),
	env: z.string().optional(),
});

export const apiFindOneSharedEnv = z.object({
	sharedEnvId: z.string().min(1),
});

export const apiFindSharedEnvsByEnvironment = z.object({
	environmentId: z.string().min(1),
});

export const apiSharedEnvService = z.object({
	serviceId: z.string().min(1),
	serviceType: sharedEnvServiceType,
});

export const apiSetSharedEnvLinks = apiSharedEnvService.extend({
	sharedEnvIds: z.array(z.string().min(1)).max(20),
});
