import {
	canViewGitProviderSecrets,
	findGitProviderById,
	getAccessibleGitProviderIds,
	listRepositoriesForExclusion,
	removeGitProvider,
	updateGitProvider,
} from "@dokploy/server";
import { db } from "@dokploy/server/db";
import { findMemberByUserId } from "@dokploy/server/services/permission";
import { hasValidLicense } from "@dokploy/server/services/proprietary/license-key";
import { TRPCError } from "@trpc/server";
import { desc, eq, inArray } from "drizzle-orm";
import {
	createTRPCRouter,
	protectedProcedure,
	requireSensitiveVerification,
	withPermission,
} from "@/server/api/trpc";
import { audit } from "@/server/api/utils/audit";
import {
	apiFindRepositoryExclusions,
	apiRemoveGitProvider,
	apiToggleShareGitProvider,
	apiUpdateRepositoryExclusions,
	gitProvider,
} from "@/server/db/schema";

const findProviderForExclusions = async (
	session: { userId: string; activeOrganizationId: string },
	gitProviderId: string,
) => {
	const provider = await findGitProviderById(gitProviderId);
	if (!(await canViewGitProviderSecrets(session, provider))) {
		throw new TRPCError({
			code: "FORBIDDEN",
			message: "Only the provider owner or an admin can manage exclusions",
		});
	}
	if (!(await hasValidLicense(session.activeOrganizationId))) {
		throw new TRPCError({
			code: "FORBIDDEN",
			message: "Valid enterprise license required",
		});
	}
	return provider;
};

export const gitProviderRouter = createTRPCRouter({
	getAll: protectedProcedure.query(async ({ ctx }) => {
		const accessibleIds = await getAccessibleGitProviderIds(ctx.session);

		if (accessibleIds.size === 0) {
			return [];
		}

		const results = await db.query.gitProvider.findMany({
			with: {
				gitlab: true,
				bitbucket: true,
				github: true,
				gitea: true,
				azureDevops: true,
			},
			columns: { excludedRepositories: false },
			orderBy: desc(gitProvider.createdAt),
			where: inArray(gitProvider.gitProviderId, [...accessibleIds]),
		});

		return results.map((r) => ({
			...r,
			isOwner: r.userId === ctx.session.userId,
			github: r.github
				? {
						githubId: r.github.githubId,
						githubAppName: r.github.githubAppName,
						githubAppId: r.github.githubAppId,
						githubInstallationId: r.github.githubInstallationId,
						githubUrl: r.github.githubUrl,
						isConfigured: !!(
							r.github.githubPrivateKey &&
							r.github.githubAppId &&
							r.github.githubInstallationId
						),
					}
				: null,
			gitlab: r.gitlab
				? {
						gitlabId: r.gitlab.gitlabId,
						applicationId: r.gitlab.applicationId,
						gitlabUrl: r.gitlab.gitlabUrl,
						isConfigured: !!(r.gitlab.accessToken && r.gitlab.refreshToken),
					}
				: null,
			bitbucket: r.bitbucket
				? {
						bitbucketId: r.bitbucket.bitbucketId,
						bitbucketUsername: r.bitbucket.bitbucketUsername,
						isConfigured: false,
						isDeprecated: !!(r.bitbucket.appPassword && !r.bitbucket.apiToken),
					}
				: null,
			gitea: r.gitea
				? {
						giteaId: r.gitea.giteaId,
						giteaUrl: r.gitea.giteaUrl,
						clientId: r.gitea.clientId,
						isConfigured: !!(r.gitea.accessToken && r.gitea.refreshToken),
					}
				: null,
			azureDevops: r.azureDevops
				? {
						azureDevopsId: r.azureDevops.azureDevopsId,
						organizationUrl: r.azureDevops.organizationUrl,
					}
				: null,
		}));
	}),

	toggleShare: withPermission("gitProviders", "create")
		.use(requireSensitiveVerification)
		.input(apiToggleShareGitProvider)
		.mutation(async ({ input, ctx }) => {
			const provider = await findGitProviderById(input.gitProviderId);

			if (
				provider.userId !== ctx.session.userId ||
				provider.organizationId !== ctx.session.activeOrganizationId
			) {
				throw new TRPCError({
					code: "UNAUTHORIZED",
					message: "Only the owner can share this provider",
				});
			}

			await audit(ctx, {
				action: "update",
				resourceType: "gitProvider",
				resourceId: provider.gitProviderId,
				resourceName: provider.name ?? provider.gitProviderId,
			});

			return await updateGitProvider(input.gitProviderId, {
				sharedWithOrganization: input.sharedWithOrganization,
			});
		}),

	repositoryExclusions: withPermission("gitProviders", "create")
		.input(apiFindRepositoryExclusions)
		.query(async ({ input, ctx }) => {
			const provider = await findProviderForExclusions(
				ctx.session,
				input.gitProviderId,
			);
			return {
				excludedRepositories: provider.excludedRepositories,
				...(await listRepositoriesForExclusion(provider.gitProviderId).then(
					(repositories) => ({ repositories, listError: null }),
					// Saved exclusions must stay removable while the provider API is failing.
					(error: unknown) => ({
						repositories: [],
						listError: error instanceof Error ? error.message : String(error),
					}),
				)),
			};
		}),

	updateRepositoryExclusions: withPermission("gitProviders", "create")
		.use(requireSensitiveVerification)
		.input(apiUpdateRepositoryExclusions)
		.mutation(async ({ input, ctx }) => {
			const provider = await findProviderForExclusions(
				ctx.session,
				input.gitProviderId,
			);
			const excludedRepositories = [
				...new Map(
					input.excludedRepositories.map((repo) => [repo.id, repo]),
				).values(),
			];

			await updateGitProvider(provider.gitProviderId, {
				excludedRepositories,
			});

			const before = new Set(
				provider.excludedRepositories.map((repo) => repo.id),
			);
			const after = new Set(excludedRepositories.map((repo) => repo.id));
			await audit(ctx, {
				action: "update",
				resourceType: "gitProvider",
				resourceId: provider.gitProviderId,
				resourceName: provider.name,
				metadata: {
					excludedRepositoriesAdded: excludedRepositories
						.filter((repo) => !before.has(repo.id))
						.map((repo) => repo.name),
					excludedRepositoriesRemoved: provider.excludedRepositories
						.filter((repo) => !after.has(repo.id))
						.map((repo) => repo.name),
				},
			});

			return excludedRepositories;
		}),

	allForPermissions: withPermission("member", "update")
		.use(async ({ ctx, next }) => {
			const licensed = await hasValidLicense(ctx.session.activeOrganizationId);
			if (!licensed) {
				throw new TRPCError({
					code: "FORBIDDEN",
					message: "Valid enterprise license required",
				});
			}
			return next();
		})
		.query(async ({ ctx }) => {
			return await db.query.gitProvider.findMany({
				columns: {
					gitProviderId: true,
					name: true,
					providerType: true,
				},
				orderBy: desc(gitProvider.createdAt),
				where: eq(gitProvider.organizationId, ctx.session.activeOrganizationId),
			});
		}),

	remove: withPermission("gitProviders", "delete")
		.use(requireSensitiveVerification)
		.input(apiRemoveGitProvider)
		.mutation(async ({ input, ctx }) => {
			try {
				const gitProvider = await findGitProviderById(input.gitProviderId);

				if (gitProvider.organizationId !== ctx.session.activeOrganizationId) {
					throw new TRPCError({
						code: "UNAUTHORIZED",
						message: "You are not allowed to delete this Git provider",
					});
				}

				const memberRecord = await findMemberByUserId(
					ctx.user.id,
					ctx.session.activeOrganizationId,
				);
				const isPrivileged =
					memberRecord.role === "owner" || memberRecord.role === "admin";
				if (!isPrivileged && gitProvider.userId !== ctx.session.userId) {
					throw new TRPCError({
						code: "UNAUTHORIZED",
						message: "You can only delete your own Git providers",
					});
				}
				await audit(ctx, {
					action: "delete",
					resourceType: "gitProvider",
					resourceId: gitProvider.gitProviderId,
					resourceName: gitProvider.name ?? gitProvider.gitProviderId,
				});
				return await removeGitProvider(input.gitProviderId);
			} catch (error) {
				const message =
					error instanceof Error
						? error.message
						: "Error deleting this Git provider";
				throw new TRPCError({
					code: "BAD_REQUEST",
					message,
				});
			}
		}),
});
