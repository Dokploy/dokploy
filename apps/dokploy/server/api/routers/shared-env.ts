import {
	createSharedEnv,
	findSharedEnvById,
	findSharedEnvsByEnvironmentId,
	getServiceEnvLayers,
	removeSharedEnv,
	setSharedEnvLinks,
	updateSharedEnv,
} from "@dokploy/server";
import {
	checkEnvironmentAccess,
	checkPermission,
	checkServicePermissionAndAccess,
	findMemberByUserId,
	hasPermission,
	type PermissionCtx,
} from "@dokploy/server/services/permission";
import { createTRPCRouter, protectedProcedure } from "@/server/api/trpc";
import { audit } from "@/server/api/utils/audit";
import {
	apiCreateSharedEnv,
	apiFindOneSharedEnv,
	apiFindSharedEnvsByEnvironment,
	apiSetSharedEnvLinks,
	apiSharedEnvService,
	apiUpdateSharedEnv,
} from "@/server/db/schema";

const checkGroupAccess = async (
	ctx: PermissionCtx,
	environmentId: string,
	action: "read" | "write",
) => {
	await checkEnvironmentAccess(ctx, environmentId, "read");
	await checkPermission(ctx, { environmentEnvVars: [action] });
};

export const sharedEnvRouter = createTRPCRouter({
	byEnvironment: protectedProcedure
		.input(apiFindSharedEnvsByEnvironment)
		.query(async ({ input, ctx }) => {
			await checkGroupAccess(ctx, input.environmentId, "read");
			const groups = await findSharedEnvsByEnvironmentId(input.environmentId);

			if (ctx.user.role === "owner" || ctx.user.role === "admin") {
				return groups;
			}
			const { accessedServices } = await findMemberByUserId(
				ctx.user.id,
				ctx.session.activeOrganizationId,
			);
			return groups.map((group) => ({
				...group,
				usedBy: group.usedBy.filter((service) =>
					accessedServices.includes(service.serviceId),
				),
			}));
		}),

	create: protectedProcedure
		.input(apiCreateSharedEnv)
		.mutation(async ({ input, ctx }) => {
			await checkGroupAccess(ctx, input.environmentId, "write");
			const group = await createSharedEnv(input);
			await audit(ctx, {
				action: "create",
				resourceType: "sharedEnv",
				resourceId: group.sharedEnvId,
				resourceName: group.name,
			});
			return group;
		}),

	update: protectedProcedure
		.input(apiUpdateSharedEnv)
		.mutation(async ({ input, ctx }) => {
			const current = await findSharedEnvById(input.sharedEnvId);
			await checkGroupAccess(ctx, current.environmentId, "write");
			const group = await updateSharedEnv(input);
			await audit(ctx, {
				action: "update",
				resourceType: "sharedEnv",
				resourceId: group.sharedEnvId,
				resourceName: group.name,
			});
			return group;
		}),

	remove: protectedProcedure
		.input(apiFindOneSharedEnv)
		.mutation(async ({ input, ctx }) => {
			const current = await findSharedEnvById(input.sharedEnvId);
			await checkGroupAccess(ctx, current.environmentId, "write");
			const group = await removeSharedEnv(input.sharedEnvId);
			await audit(ctx, {
				action: "delete",
				resourceType: "sharedEnv",
				resourceId: current.sharedEnvId,
				resourceName: current.name,
			});
			return group;
		}),

	forService: protectedProcedure
		.input(apiSharedEnvService)
		.query(async ({ input, ctx }) => {
			await checkServicePermissionAndAccess(ctx, input.serviceId, {
				envVars: ["read"],
			});
			const includeGroupValues = await hasPermission(ctx, {
				environmentEnvVars: ["read"],
			});
			return getServiceEnvLayers(input.serviceId, input.serviceType, {
				includeGroupValues,
			});
		}),

	setLinks: protectedProcedure
		.input(apiSetSharedEnvLinks)
		.mutation(async ({ input, ctx }) => {
			await checkServicePermissionAndAccess(ctx, input.serviceId, {
				envVars: ["write"],
			});
			const service = await setSharedEnvLinks(input);
			await audit(ctx, {
				action: "update",
				resourceType: input.serviceType,
				resourceId: input.serviceId,
				resourceName: service.appName,
				metadata: { sharedEnvIds: input.sharedEnvIds },
			});
			return true;
		}),
});
