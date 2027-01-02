import { relations, sql } from "drizzle-orm";
import {
	boolean,
	jsonb,
	pgTable,
	text,
	unique,
	uniqueIndex,
} from "drizzle-orm/pg-core";
import { nanoid } from "nanoid";
import { z } from "zod";
import { organization } from "./account";

export const resourceLimitServiceTypes = [
	"application",
	"compose",
	"postgres",
	"mysql",
	"mariadb",
	"mongo",
	"redis",
	"libsql",
] as const;

export type ResourceLimitServiceType =
	(typeof resourceLimitServiceTypes)[number];

export const resourceLimitFields = [
	"memoryLimit",
	"memoryReservation",
	"cpuLimit",
	"cpuReservation",
] as const;

export type ResourceLimitField = (typeof resourceLimitFields)[number];

export type ResourceLimitValues = Partial<
	Record<ResourceLimitField, string | null>
>;

export type ProfileLimits = Partial<
	Record<ResourceLimitServiceType, ResourceLimitValues>
>;

export const resourceLimitProfile = pgTable(
	"resource_limit_profile",
	{
		resourceLimitProfileId: text("resourceLimitProfileId")
			.notNull()
			.primaryKey()
			.$defaultFn(() => nanoid()),
		name: text("name").notNull(),
		organizationId: text("organizationId")
			.notNull()
			.references(() => organization.id, { onDelete: "cascade" }),
		appliesToLocalServer: boolean("appliesToLocalServer")
			.notNull()
			.default(false),
		limits: jsonb("limits").$type<ProfileLimits>().notNull().default({}),
		createdAt: text("createdAt")
			.notNull()
			.$defaultFn(() => new Date().toISOString()),
	},
	(table) => [
		unique("resource_limit_profile_org_name_unique").on(
			table.organizationId,
			table.name,
		),
		uniqueIndex("resource_limit_profile_local_server_unique")
			.on(table.organizationId)
			.where(sql`${table.appliesToLocalServer}`),
	],
);

export const resourceLimitProfileRelations = relations(
	resourceLimitProfile,
	({ one }) => ({
		organization: one(organization, {
			fields: [resourceLimitProfile.organizationId],
			references: [organization.id],
		}),
	}),
);

const positiveIntString = z
	.string()
	.trim()
	.regex(/^\d+$/, "Must be a positive integer")
	.refine((value) => Number.parseInt(value, 10) > 0, "Must be greater than 0");

const optionalValue = z
	.union([positiveIntString, z.literal(""), z.null()])
	.optional()
	.transform((value) => (value ? value : null));

const resourceLimitValuesSchema = z
	.object({
		memoryLimit: optionalValue,
		memoryReservation: optionalValue,
		cpuLimit: optionalValue,
		cpuReservation: optionalValue,
	})
	.superRefine((values, ctx) => {
		const pairs = [
			["memoryReservation", "memoryLimit"],
			["cpuReservation", "cpuLimit"],
		] as const;
		for (const [reservation, limit] of pairs) {
			const r = values[reservation];
			const l = values[limit];
			if (r && l && Number.parseInt(r, 10) > Number.parseInt(l, 10)) {
				ctx.addIssue({
					code: "custom",
					path: [reservation],
					message: "Reservation cannot be greater than the limit",
				});
			}
		}
	});

export const profileLimitsSchema = z.object(
	Object.fromEntries(
		resourceLimitServiceTypes.map((type) => [
			type,
			resourceLimitValuesSchema.optional(),
		]),
	) as Record<
		ResourceLimitServiceType,
		z.ZodOptional<typeof resourceLimitValuesSchema>
	>,
);

export const apiCreateResourceLimitProfile = z.object({
	name: z.string().trim().min(1).max(100),
	limits: profileLimitsSchema,
});

export const apiUpdateResourceLimitProfile =
	apiCreateResourceLimitProfile.extend({
		resourceLimitProfileId: z.string().min(1),
	});

export const apiRemoveResourceLimitProfile = z.object({
	resourceLimitProfileId: z.string().min(1),
});

export const apiAssignResourceLimitProfile = z.object({
	serverId: z.string().min(1).nullable(),
	resourceLimitProfileId: z.string().min(1).nullable(),
});

export const apiResourceLimitService = z.object({
	id: z.string().min(1),
	type: z.enum(resourceLimitServiceTypes),
});

export const apiSetResourceLimitsOverride = apiResourceLimitService.extend({
	enabled: z.boolean(),
	memoryLimit: optionalValue,
	cpuLimit: optionalValue,
});
