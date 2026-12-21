import { relations } from "drizzle-orm";
import { boolean, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { nanoid } from "nanoid";
import { z } from "zod";
import {
	ADDITIONAL_FLAG_ERROR,
	ADDITIONAL_FLAG_REGEX,
	DISALLOWED_ADDITIONAL_FLAG_ERROR,
	isDisallowedAdditionalFlag,
} from "../validations/destination";
import { organization } from "./account";
import { backups } from "./backups";
import { encryptedText, secretText } from "./utils";

export const destinations = pgTable("destination", {
	destinationId: text("destinationId")
		.notNull()
		.primaryKey()
		.$defaultFn(() => nanoid()),
	name: text("name").notNull(),
	provider: text("provider"),
	accessKey: text("accessKey").notNull(),
	secretAccessKey: secretText("secretAccessKey").notNull(),
	bucket: text("bucket").notNull(),
	region: text("region").notNull(),
	endpoint: text("endpoint").notNull(),
	additionalFlags: text("additionalFlags").array(),
	encryptionEnabled: boolean("encryptionEnabled").notNull().default(false),
	encryptionKey: encryptedText("encryptionKey"),
	organizationId: text("organizationId")
		.notNull()
		.references(() => organization.id, { onDelete: "cascade" }),
	createdAt: timestamp("createdAt").notNull().defaultNow(),
});

export const destinationsRelations = relations(
	destinations,
	({ many, one }) => ({
		backups: many(backups),
		organization: one(organization, {
			fields: [destinations.organizationId],
			references: [organization.id],
		}),
	}),
);

const createSchema = createInsertSchema(destinations, {
	destinationId: z.string(),
	name: z.string().min(1),
	provider: z.string(),
	accessKey: z.string(),
	bucket: z.string(),
	endpoint: z.string(),
	secretAccessKey: z.string(),
	region: z.string(),
	additionalFlags: z
		.array(
			z
				.string()
				.regex(ADDITIONAL_FLAG_REGEX, ADDITIONAL_FLAG_ERROR)
				.refine(
					(flag) => !isDisallowedAdditionalFlag(flag),
					DISALLOWED_ADDITIONAL_FLAG_ERROR,
				),
		)
		.default([]),
});

const encryptionFields = {
	encryptionEnabled: z.boolean().optional(),
	encryptionKey: z
		.string()
		.min(16, "The encryption key must be at least 16 characters")
		.refine((key) => !key.startsWith("enc:v1:"), "Invalid encryption key")
		.optional(),
};

const validateKeyPair = (
	data: { accessKey?: string; secretAccessKey?: string },
	ctx: z.RefinementCtx,
) => {
	const accessKeyProvided = data.accessKey !== undefined;
	const secretAccessKeyProvided = data.secretAccessKey !== undefined;

	if (!accessKeyProvided && !secretAccessKeyProvided) {
		return;
	}

	if (accessKeyProvided && !secretAccessKeyProvided) {
		ctx.addIssue({
			code: "custom",
			message: "Secret Access Key is required when Access Key ID is provided",
			path: ["secretAccessKey"],
		});
		return;
	}

	if (!accessKeyProvided && secretAccessKeyProvided) {
		ctx.addIssue({
			code: "custom",
			message: "Access Key ID is required when Secret Access Key is provided",
			path: ["accessKey"],
		});
		return;
	}

	const hasAccessKey = (data.accessKey ?? "").trim().length > 0;
	const hasSecretAccessKey = (data.secretAccessKey ?? "").trim().length > 0;

	if (hasAccessKey && !hasSecretAccessKey) {
		ctx.addIssue({
			code: "custom",
			message: "Secret Access Key is required when Access Key ID is provided",
			path: ["secretAccessKey"],
		});
	}

	if (!hasAccessKey && hasSecretAccessKey) {
		ctx.addIssue({
			code: "custom",
			message: "Access Key ID is required when Secret Access Key is provided",
			path: ["accessKey"],
		});
	}
};

export const apiCreateDestination = createSchema
	.pick({
		name: true,
		provider: true,
		bucket: true,
		region: true,
		endpoint: true,
		additionalFlags: true,
	})
	.required()
	.extend({
		accessKey: z.string().default(""),
		secretAccessKey: z.string().default(""),
		serverId: z.string().optional(),
		...encryptionFields,
	})
	.superRefine(validateKeyPair);

export const apiFindOneDestination = z.object({
	destinationId: z.string().min(1),
});

export const apiRemoveDestination = createSchema
	.pick({
		destinationId: true,
	})
	.required();

export const apiUpdateDestination = createSchema
	.pick({
		name: true,
		bucket: true,
		region: true,
		endpoint: true,
		destinationId: true,
		provider: true,
		additionalFlags: true,
	})
	.required()
	.extend({
		accessKey: z.string().optional(),
		secretAccessKey: z.string().optional(),
		serverId: z.string().optional(),
		...encryptionFields,
	})
	.superRefine(validateKeyPair);
