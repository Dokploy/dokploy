import { z } from "zod";

/**
 * Maximum length allowed for an API key name.
 *
 * This mirrors the default `maximumNameLength` enforced by the
 * `@better-auth/api-key` plugin. Names longer than this are rejected by
 * better-auth with a 400, so we validate against it up front to surface a
 * clear field-level error instead of an opaque 500.
 */
export const API_KEY_NAME_MAX_LENGTH = 32;

/**
 * Shared validation for an API key name, used by both the tRPC input schema
 * and the client form so the two can't drift.
 */
export const apiKeyNameSchema = z
	.string()
	.min(1, "Name is required")
	.max(
		API_KEY_NAME_MAX_LENGTH,
		`Name must be at most ${API_KEY_NAME_MAX_LENGTH} characters`,
	);

const positiveLimit = z.number().int().positive().max(2147483647);

export const apiKeyUpdateSchema = z
	.object({
		apiKeyId: z.string().min(1),
		name: apiKeyNameSchema.optional(),
		enabled: z.boolean().optional(),
		expiresAt: z.date().nullable().optional(),
		rateLimitEnabled: z.boolean().optional(),
		rateLimitTimeWindow: positiveLimit.optional(),
		rateLimitMax: positiveLimit.optional(),
		remaining: z.number().int().min(0).max(2147483647).nullable().optional(),
		refillAmount: positiveLimit.nullable().optional(),
		refillInterval: positiveLimit.nullable().optional(),
	})
	.strict()
	.refine(
		({ apiKeyId, ...changes }) =>
			Object.values(changes).some((value) => value !== undefined),
		"No changes provided",
	);

export const refillSettings = (
	amount: number | null | undefined,
	interval: number | null | undefined,
) => ({
	refillAmount: amount || null,
	refillInterval: amount ? interval : null,
});
