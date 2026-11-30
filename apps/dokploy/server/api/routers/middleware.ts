import {
	createMiddleware,
	findMiddlewareById,
	removeMiddlewareById,
	updateMiddlewareById,
} from "@dokploy/server";
import { checkServicePermissionAndAccess } from "@dokploy/server/services/permission";
import { createTRPCRouter, protectedProcedure } from "@/server/api/trpc";
import { audit } from "@/server/api/utils/audit";
import {
	apiCreateMiddleware,
	apiFindOneMiddleware,
	apiUpdateMiddleware,
} from "@/server/db/schema";

export const middlewareRouter = createTRPCRouter({
	create: protectedProcedure
		.input(apiCreateMiddleware)
		.mutation(async ({ input, ctx }) => {
			await checkServicePermissionAndAccess(ctx, input.applicationId, {
				service: ["create"],
			});
			const middleware = await createMiddleware(input);
			await audit(ctx, {
				action: "create",
				resourceType: "middleware",
				resourceId: middleware.middlewareId,
				resourceName: input.name,
			});
			return middleware;
		}),

	one: protectedProcedure
		.input(apiFindOneMiddleware)
		.query(async ({ input, ctx }) => {
			const middleware = await findMiddlewareById(input.middlewareId);
			await checkServicePermissionAndAccess(ctx, middleware.applicationId, {
				service: ["read"],
			});
			return middleware;
		}),

	update: protectedProcedure
		.input(apiUpdateMiddleware)
		.mutation(async ({ input, ctx }) => {
			const middleware = await findMiddlewareById(input.middlewareId);
			await checkServicePermissionAndAccess(ctx, middleware.applicationId, {
				service: ["create"],
			});
			const result = await updateMiddlewareById(input);
			await audit(ctx, {
				action: "update",
				resourceType: "middleware",
				resourceId: input.middlewareId,
				resourceName: input.name,
			});
			return result;
		}),

	delete: protectedProcedure
		.input(apiFindOneMiddleware)
		.mutation(async ({ input, ctx }) => {
			const middleware = await findMiddlewareById(input.middlewareId);
			await checkServicePermissionAndAccess(ctx, middleware.applicationId, {
				service: ["delete"],
			});
			const result = await removeMiddlewareById(input.middlewareId);
			await audit(ctx, {
				action: "delete",
				resourceType: "middleware",
				resourceId: input.middlewareId,
				resourceName: middleware.name,
			});
			return result;
		}),
});
