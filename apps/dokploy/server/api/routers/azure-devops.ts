import {
	assertGitProviderAccess,
	canViewGitProviderSecrets,
	createAzureDevops,
	findAzureDevopsById,
	getAccessibleGitProviderIds,
	getAzureDevopsBranches,
	getAzureDevopsRepositories,
	testAzureDevopsConnection,
	updateAzureDevops,
} from "@dokploy/server";
import { db } from "@dokploy/server/db";
import { TRPCError } from "@trpc/server";
import {
	createTRPCRouter,
	protectedProcedure,
	requireSensitiveVerification,
	withPermission,
} from "@/server/api/trpc";
import { audit } from "@/server/api/utils/audit";
import {
	apiCreateAzureDevops,
	apiFindAzureDevopsBranches,
	apiFindOneAzureDevops,
	apiTestAzureDevopsConnection,
	apiUpdateAzureDevops,
} from "@/server/db/schema";

export const azureDevopsRouter = createTRPCRouter({
	create: withPermission("gitProviders", "create")
		.use(requireSensitiveVerification)
		.input(apiCreateAzureDevops)
		.mutation(async ({ input, ctx }) => {
			await createAzureDevops(
				input,
				ctx.session.activeOrganizationId,
				ctx.session.userId,
			);
			await audit(ctx, {
				action: "create",
				resourceType: "gitProvider",
				resourceName: input.name,
			});
		}),
	one: protectedProcedure
		.input(apiFindOneAzureDevops)
		.query(async ({ input, ctx }) => {
			const { personalAccessToken: _, ...provider } = await findAzureDevopsById(
				input.azureDevopsId,
			);
			await assertGitProviderAccess(ctx.session, provider.gitProvider);
			return provider;
		}),
	azureDevopsProviders: protectedProcedure.query(async ({ ctx }) => {
		const accessibleIds = await getAccessibleGitProviderIds(ctx.session);
		const result = await db.query.azureDevops.findMany({
			with: { gitProvider: true },
			columns: { azureDevopsId: true },
		});
		return result.filter(
			(provider) =>
				provider.gitProvider.organizationId ===
					ctx.session.activeOrganizationId &&
				accessibleIds.has(provider.gitProvider.gitProviderId),
		);
	}),
	getRepositories: protectedProcedure
		.input(apiFindOneAzureDevops)
		.query(async ({ input, ctx }) => {
			const provider = await findAzureDevopsById(input.azureDevopsId);
			await assertGitProviderAccess(ctx.session, provider.gitProvider);
			return await getAzureDevopsRepositories(input.azureDevopsId);
		}),
	getBranches: protectedProcedure
		.input(apiFindAzureDevopsBranches)
		.query(async ({ input, ctx }) => {
			if (input.azureDevopsId) {
				const provider = await findAzureDevopsById(input.azureDevopsId);
				await assertGitProviderAccess(ctx.session, provider.gitProvider);
			}
			return await getAzureDevopsBranches(input);
		}),
	testConnection: withPermission("gitProviders", "create")
		.input(apiTestAzureDevopsConnection)
		.mutation(async ({ input, ctx }) => {
			let personalAccessToken = input.personalAccessToken;
			if (input.azureDevopsId) {
				const provider = await findAzureDevopsById(input.azureDevopsId);
				await assertGitProviderAccess(ctx.session, provider.gitProvider);
				if (
					!personalAccessToken &&
					(await canViewGitProviderSecrets(ctx.session, provider.gitProvider))
				) {
					personalAccessToken = provider.personalAccessToken;
				}
			}
			if (!personalAccessToken) {
				throw new TRPCError({
					code: "BAD_REQUEST",
					message: "Personal Access Token is required",
				});
			}
			try {
				const count = await testAzureDevopsConnection({
					organizationUrl: input.organizationUrl,
					personalAccessToken,
				});
				return `Found ${count} repositories`;
			} catch (error) {
				throw new TRPCError({
					code: "BAD_REQUEST",
					message: error instanceof Error ? error.message : `Error: ${error}`,
				});
			}
		}),
	update: withPermission("gitProviders", "create")
		.use(requireSensitiveVerification)
		.input(apiUpdateAzureDevops)
		.mutation(async ({ input, ctx }) => {
			const existing = await findAzureDevopsById(input.azureDevopsId);
			await assertGitProviderAccess(ctx.session, existing.gitProvider);
			if (
				!(await canViewGitProviderSecrets(ctx.session, existing.gitProvider))
			) {
				throw new TRPCError({
					code: "FORBIDDEN",
					message: "Only the provider owner or an admin can edit it",
				});
			}
			await updateAzureDevops(input);
			await audit(ctx, {
				action: "update",
				resourceType: "gitProvider",
				resourceId: input.azureDevopsId,
				resourceName: input.name,
			});
		}),
});
