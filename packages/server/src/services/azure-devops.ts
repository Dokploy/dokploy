import { db } from "@dokploy/server/db";
import {
	type apiCreateAzureDevops,
	type apiUpdateAzureDevops,
	azureDevops,
	gitProvider,
} from "@dokploy/server/db/schema";
import { TRPCError } from "@trpc/server";
import { eq } from "drizzle-orm";
import type { z } from "zod";

export type AzureDevops = typeof azureDevops.$inferSelect;

export const createAzureDevops = async (
	input: z.infer<typeof apiCreateAzureDevops>,
	organizationId: string,
	userId: string,
) => {
	return await db.transaction(async (tx) => {
		const newGitProvider = await tx
			.insert(gitProvider)
			.values({
				providerType: "azure-devops",
				organizationId,
				name: input.name,
				userId,
			})
			.returning()
			.then((response) => response[0]);

		if (!newGitProvider) {
			throw new TRPCError({
				code: "BAD_REQUEST",
				message: "Error creating the Azure DevOps provider",
			});
		}

		await tx.insert(azureDevops).values({
			organizationUrl: input.organizationUrl,
			personalAccessToken: input.personalAccessToken,
			gitProviderId: newGitProvider.gitProviderId,
		});
	});
};

export const findAzureDevopsById = async (azureDevopsId: string) => {
	const provider = await db.query.azureDevops.findFirst({
		where: eq(azureDevops.azureDevopsId, azureDevopsId),
		with: {
			gitProvider: true,
		},
	});

	if (!provider) {
		throw new TRPCError({
			code: "NOT_FOUND",
			message: "Azure DevOps Provider not found",
		});
	}

	return provider;
};

export const updateAzureDevops = async (
	input: z.infer<typeof apiUpdateAzureDevops>,
) => {
	const provider = await findAzureDevopsById(input.azureDevopsId);

	await db.transaction(async (tx) => {
		await tx
			.update(azureDevops)
			.set({
				organizationUrl: input.organizationUrl,
				...(input.personalAccessToken && {
					personalAccessToken: input.personalAccessToken,
				}),
			})
			.where(eq(azureDevops.azureDevopsId, input.azureDevopsId));

		await tx
			.update(gitProvider)
			.set({ name: input.name })
			.where(eq(gitProvider.gitProviderId, provider.gitProviderId));
	});
};
