import {
	assertGitProviderAccess,
	canViewGitProviderSecrets,
	createBitbucket,
	filterExcludedRepositories,
	findBitbucketById,
	getAccessibleGitProviderIds,
	getBitbucketBranches,
	getBitbucketRepositories,
	omitRepositoryExclusions,
	testBitbucketConnection,
	updateBitbucket,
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
	apiBitbucketTestConnection,
	apiCreateBitbucket,
	apiFindBitbucketBranches,
	apiFindOneBitbucket,
	apiUpdateBitbucket,
} from "@/server/db/schema";

export const bitbucketRouter = createTRPCRouter({
	create: withPermission("gitProviders", "create")
		.use(requireSensitiveVerification)
		.input(apiCreateBitbucket)
		.mutation(async ({ input, ctx }) => {
			try {
				const result = await createBitbucket(
					input,
					ctx.session.activeOrganizationId,
					ctx.session.userId,
				);

				await audit(ctx, {
					action: "create",
					resourceType: "gitProvider",
					resourceName: input.name,
				});

				return result;
			} catch (error) {
				throw new TRPCError({
					code: "BAD_REQUEST",
					message: "Error creating this Bitbucket provider",
					cause: error,
				});
			}
		}),
	one: protectedProcedure
		.input(apiFindOneBitbucket)
		.query(async ({ input, ctx }) => {
			const bitbucket = await findBitbucketById(input.bitbucketId);
			await assertGitProviderAccess(ctx.session, bitbucket.gitProvider);

			if (
				!(await canViewGitProviderSecrets(ctx.session, bitbucket.gitProvider))
			) {
				return {
					...bitbucket,
					gitProvider: omitRepositoryExclusions(bitbucket.gitProvider),
					appPassword: null,
					apiToken: null,
				};
			}

			return bitbucket;
		}),
	bitbucketProviders: protectedProcedure.query(async ({ ctx }) => {
		const accessibleIds = await getAccessibleGitProviderIds(ctx.session);

		let result = await db.query.bitbucket.findMany({
			with: {
				gitProvider: { columns: { excludedRepositories: false } },
			},
			columns: {
				bitbucketId: true,
			},
		});

		result = result.filter((provider) => {
			return (
				provider.gitProvider.organizationId ===
					ctx.session.activeOrganizationId &&
				accessibleIds.has(provider.gitProvider.gitProviderId)
			);
		});
		return result;
	}),

	getBitbucketRepositories: protectedProcedure
		.input(apiFindOneBitbucket)
		.query(async ({ input, ctx }) => {
			const bitbucket = await findBitbucketById(input.bitbucketId);
			await assertGitProviderAccess(ctx.session, bitbucket.gitProvider);
			return await filterExcludedRepositories(
				bitbucket.gitProvider,
				await getBitbucketRepositories(input.bitbucketId),
				(repo) => repo.uuid,
			);
		}),
	getBitbucketBranches: protectedProcedure
		.input(apiFindBitbucketBranches)
		.query(async ({ input, ctx }) => {
			if (input.bitbucketId) {
				const bitbucket = await findBitbucketById(input.bitbucketId);
				await assertGitProviderAccess(ctx.session, bitbucket.gitProvider);
			}
			return await getBitbucketBranches(input);
		}),
	testConnection: protectedProcedure
		.input(apiBitbucketTestConnection)
		.mutation(async ({ input, ctx }) => {
			try {
				const bitbucket = await findBitbucketById(input.bitbucketId);
				await assertGitProviderAccess(ctx.session, bitbucket.gitProvider);
				const result = await testBitbucketConnection(input);

				return `Found ${result} repositories`;
			} catch (error) {
				throw new TRPCError({
					code: "BAD_REQUEST",
					message: error instanceof Error ? error?.message : `Error: ${error}`,
				});
			}
		}),
	update: withPermission("gitProviders", "create")
		.use(requireSensitiveVerification)
		.input(apiUpdateBitbucket)
		.mutation(async ({ input, ctx }) => {
			const existing = await findBitbucketById(input.bitbucketId);
			await assertGitProviderAccess(ctx.session, existing.gitProvider);
			const result = await updateBitbucket(input.bitbucketId, {
				...input,
				organizationId: ctx.session.activeOrganizationId,
			});

			await audit(ctx, {
				action: "update",
				resourceType: "gitProvider",
				resourceId: input.bitbucketId,
				resourceName: input.name,
			});

			return result;
		}),
});
