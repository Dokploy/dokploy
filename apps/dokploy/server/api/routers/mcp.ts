import {
	findOAuthClientForConsent,
	getCanonicalOrigin,
	getMcpResourceUrl,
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

const isSecureUrl = (value: string) => {
	const { protocol, hostname } = new URL(value);
	return (
		protocol === "https:" ||
		(protocol === "http:" && ["localhost", "127.0.0.1"].includes(hostname))
	);
};

const mcpResourceUrlSchema = z
	.string()
	.trim()
	.url()
	.refine((url) => isSecureUrl(url), "Use an https:// URL")
	.refine((url) => {
		const { search, hash } = new URL(url);
		return !search && !hash;
	}, "Remove the query string and fragment");

export const mcpRouter = createTRPCRouter({
	settings: instanceOwnerProcedure.query(async () => {
		const origin = await getCanonicalOrigin();
		return {
			resourceUrl: await getMcpResourceUrl(),
			isManagedByEnv: !!process.env.DOKPLOY_MCP_RESOURCE_URL,
			dokployUrl: origin,
			isDokployUrlSecure: !!origin && isSecureUrl(origin),
		};
	}),

	updateSettings: instanceOwnerProcedure
		.input(z.object({ resourceUrl: mcpResourceUrlSchema.nullable() }))
		.mutation(async ({ ctx, input }) => {
			if (process.env.DOKPLOY_MCP_RESOURCE_URL) {
				throw new TRPCError({
					code: "BAD_REQUEST",
					message: "This is set by DOKPLOY_MCP_RESOURCE_URL",
				});
			}
			const origin = await getCanonicalOrigin();
			if (input.resourceUrl && !(origin && isSecureUrl(origin))) {
				throw new TRPCError({
					code: "BAD_REQUEST",
					message: "Set a domain with HTTPS for Dokploy first",
				});
			}
			await updateWebServerSettings({ mcpResourceUrl: input.resourceUrl });
			await audit(ctx, {
				action: "update",
				resourceType: "settings",
				resourceName: "mcp-oauth",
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
