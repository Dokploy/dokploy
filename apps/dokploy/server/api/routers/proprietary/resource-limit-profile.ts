import {
	assignResourceLimitProfile,
	createResourceLimitProfile,
	findApplicationById,
	findComposeById,
	findLibsqlById,
	findMariadbById,
	findMongoById,
	findMySqlById,
	findPostgresById,
	findRedisById,
	findResourceLimitProfiles,
	findResourceLimitServers,
	getResourceProfileForService,
	IS_CLOUD,
	removeResourceLimitProfile,
	setResourceLimitsOverride,
	updateResourceLimitProfile,
} from "@dokploy/server";
import { checkServicePermissionAndAccess } from "@dokploy/server/services/permission";
import {
	apiAssignResourceLimitProfile,
	apiCreateResourceLimitProfile,
	apiRemoveResourceLimitProfile,
	apiResourceLimitService,
	apiSetResourceLimitsOverride,
	apiUpdateResourceLimitProfile,
	type ResourceLimitServiceType,
} from "@/server/db/schema";
import {
	createTRPCRouter,
	enterpriseProcedure,
	protectedProcedure,
} from "../../trpc";
import { audit } from "../../utils/audit";

const findServiceForLimits = async (
	id: string,
	type: ResourceLimitServiceType,
) => {
	switch (type) {
		case "application":
			return findApplicationById(id);
		case "compose":
			return findComposeById(id);
		case "postgres":
			return findPostgresById(id);
		case "mysql":
			return findMySqlById(id);
		case "mariadb":
			return findMariadbById(id);
		case "mongo":
			return findMongoById(id);
		case "redis":
			return findRedisById(id);
		case "libsql":
			return findLibsqlById(id);
		default:
			throw new Error(`Unknown service type: ${type satisfies never}`);
	}
};

export const resourceLimitProfileRouter = createTRPCRouter({
	all: enterpriseProcedure.query(({ ctx }) =>
		findResourceLimitProfiles(ctx.session.activeOrganizationId),
	),

	servers: enterpriseProcedure.query(async ({ ctx }) => {
		const result = await findResourceLimitServers(
			ctx.session.activeOrganizationId,
		);
		return { ...result, showLocalServer: !IS_CLOUD };
	}),

	create: enterpriseProcedure
		.input(apiCreateResourceLimitProfile)
		.mutation(async ({ ctx, input }) => {
			const profile = await createResourceLimitProfile(
				ctx.session.activeOrganizationId,
				input,
			);
			await audit(ctx, {
				action: "create",
				resourceType: "resourceLimitProfile",
				resourceId: profile?.resourceLimitProfileId,
				resourceName: input.name,
			});
			return profile;
		}),

	update: enterpriseProcedure
		.input(apiUpdateResourceLimitProfile)
		.mutation(async ({ ctx, input }) => {
			const profile = await updateResourceLimitProfile(
				ctx.session.activeOrganizationId,
				input,
			);
			await audit(ctx, {
				action: "update",
				resourceType: "resourceLimitProfile",
				resourceId: input.resourceLimitProfileId,
				resourceName: input.name,
			});
			return profile;
		}),

	remove: enterpriseProcedure
		.input(apiRemoveResourceLimitProfile)
		.mutation(async ({ ctx, input }) => {
			await removeResourceLimitProfile(
				ctx.session.activeOrganizationId,
				input.resourceLimitProfileId,
			);
			await audit(ctx, {
				action: "delete",
				resourceType: "resourceLimitProfile",
				resourceId: input.resourceLimitProfileId,
			});
			return true;
		}),

	assign: enterpriseProcedure
		.input(apiAssignResourceLimitProfile)
		.mutation(async ({ ctx, input }) => {
			await assignResourceLimitProfile(ctx.session.activeOrganizationId, input);
			await audit(ctx, {
				action: "update",
				resourceType: "server",
				resourceId: input.serverId ?? "local",
				metadata: { resourceLimitProfileId: input.resourceLimitProfileId },
			});
			return true;
		}),

	forService: protectedProcedure
		.input(apiResourceLimitService)
		.query(async ({ ctx, input }) => {
			await checkServicePermissionAndAccess(ctx, input.id, {
				service: ["read"],
			});
			const service = await findServiceForLimits(input.id, input.type);
			return getResourceProfileForService(ctx, service, input.type);
		}),

	setOverride: protectedProcedure
		.input(apiSetResourceLimitsOverride)
		.mutation(async ({ ctx, input }) => {
			await checkServicePermissionAndAccess(ctx, input.id, {
				service: ["read"],
			});
			await setResourceLimitsOverride(ctx, input);
			await audit(ctx, {
				action: "update",
				resourceType: "service",
				resourceId: input.id,
				metadata: {
					resourceLimitsOverride: input.enabled,
					memoryLimit: input.memoryLimit,
					cpuLimit: input.cpuLimit,
				},
			});
			return true;
		}),
});
