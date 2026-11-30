import { relations } from "drizzle-orm";
import { jsonb, pgTable, serial, text } from "drizzle-orm/pg-core";
import { nanoid } from "nanoid";
import { z } from "zod";
import { applications } from "./application";

export const middlewareTypes = [
	"rateLimit",
	"inFlightReq",
	"ipAllowList",
	"buffering",
	"circuitBreaker",
	"retry",
	"headers",
	"compress",
	"stripPrefix",
	"addPrefix",
	"replacePath",
	"replacePathRegex",
	"redirectScheme",
] as const;

export type MiddlewareType = (typeof middlewareTypes)[number];

export const middlewares = pgTable("middleware", {
	middlewareId: text("middlewareId")
		.notNull()
		.primaryKey()
		.$defaultFn(() => nanoid()),
	name: text("name").notNull(),
	type: text("type").$type<MiddlewareType>().notNull(),
	config: jsonb("config").$type<Record<string, unknown>>().notNull(),
	uniqueConfigKey: serial("uniqueConfigKey"),
	createdAt: text("createdAt")
		.notNull()
		.$defaultFn(() => new Date().toISOString()),
	applicationId: text("applicationId")
		.notNull()
		.references(() => applications.applicationId, { onDelete: "cascade" }),
});

export const middlewareRelations = relations(middlewares, ({ one }) => ({
	application: one(applications, {
		fields: [middlewares.applicationId],
		references: [applications.applicationId],
	}),
}));

export const apiFindOneMiddleware = z.object({
	middlewareId: z.string().min(1),
});

export const apiCreateMiddleware = z.object({
	applicationId: z.string().min(1),
	name: z.string().min(1),
	type: z.enum(middlewareTypes),
	config: z.record(z.string(), z.unknown()),
});

export const apiUpdateMiddleware = apiCreateMiddleware
	.omit({ applicationId: true })
	.extend({ middlewareId: z.string().min(1) });
