import { z } from "zod";

export const apiKeyResourcesSchema = z.object({
	accessedProjects: z.array(z.string()),
	accessedEnvironments: z.array(z.string()),
	accessedServices: z.array(z.string()),
});

export const apiKeyCapabilitiesSchema = z.object({
	canCreateProjects: z.boolean().default(false),
	canDeleteProjects: z.boolean().default(false),
	canCreateEnvironments: z.boolean().default(false),
	canDeleteEnvironments: z.boolean().default(false),
	canCreateServices: z.boolean().default(false),
	canDeleteServices: z.boolean().default(false),
	canAccessToDocker: z.boolean().default(false),
	canAccessToTraefikFiles: z.boolean().default(false),
	canAccessToSSHKeys: z.boolean().default(false),
	canAccessToGitProviders: z.boolean().default(false),
});

const resources = apiKeyResourcesSchema.nullable().default(null);

/**
 * What an API key may do on top of its owner's own permissions. It can only
 * narrow them. Keys without it have full access; `resources: null` means every
 * project the owner can reach.
 */
export const apiKeyAccessSchema = z.discriminatedUnion("type", [
	z.object({ type: z.literal("readOnly"), resources }),
	z.object({
		type: z.literal("custom"),
		capabilities: apiKeyCapabilitiesSchema,
		resources,
	}),
	z.object({ type: z.literal("role"), role: z.string().min(1), resources }),
]);

export type ApiKeyResources = z.infer<typeof apiKeyResourcesSchema>;
export type ApiKeyAccess = z.infer<typeof apiKeyAccessSchema>;
