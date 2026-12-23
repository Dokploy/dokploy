import {
	findOAuthClientForConsent,
	getCanonicalOrigin,
	getMcpUrl,
	isMcpEnabled,
	isSecureOrigin,
	listMcpConnections,
	revokeMcpConnection,
	updateWebServerSettings,
} from "@dokploy/server";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import {
	createTRPCRouter,
	instanceOwnerProcedure,
	protectedProcedure,
} from "../trpc";
import { audit } from "../utils/audit";

export const mcpRouter = createTRPCRouter({
	settings: instanceOwnerProcedure.query(async () => {
		const origin = await getCanonicalOrigin();
		return {
			enabled: await isMcpEnabled(),
			url: origin && isSecureOrigin(origin) ? getMcpUrl(origin) : null,
		};
	}),

	updateSettings: instanceOwnerProcedure
		.input(z.object({ enabled: z.boolean() }))
		.mutation(async ({ ctx, input }) => {
			const origin = await getCanonicalOrigin();
			if (input.enabled && !(origin && isSecureOrigin(origin))) {
				throw new TRPCError({
					code: "BAD_REQUEST",
					message: "Set a domain with HTTPS for Dokploy first",
				});
			}
			await updateWebServerSettings({ mcpEnabled: input.enabled });
			await audit(ctx, {
				action: "update",
				resourceType: "settings",
				resourceName: "mcp",
			});
			return true;
		}),

	client: protectedProcedure
		.input(z.object({ clientId: z.string().min(1) }))
		.query(({ input }) => findOAuthClientForConsent(input.clientId)),

	connections: protectedProcedure.query(({ ctx }) =>
		listMcpConnections(ctx.user.id),
	),

	revokeConnection: protectedProcedure
		.input(z.object({ id: z.string().min(1) }))
		.mutation(async ({ ctx, input }) => {
			const revoked = await revokeMcpConnection(ctx.user.id, input.id);
			if (!revoked) {
				throw new TRPCError({
					code: "NOT_FOUND",
					message: "Connection not found",
				});
			}
			await audit(ctx, {
				action: "delete",
				resourceType: "user",
				resourceId: input.id,
				resourceName: "mcp-connection",
			});
			return true;
		}),
});
