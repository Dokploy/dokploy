import { assertServerAccess, findServerById } from "@dokploy/server";
import {
	checkServiceAccess,
	checkServicePermissionAndAccess,
	hasPermission,
} from "@dokploy/server/services/permission";
import { TRPCError } from "@trpc/server";
import { containerBelongsToService } from "@/server/wss/container-ownership";

type Ctx = {
	user: { id: string };
	session: { userId: string; activeOrganizationId: string };
};

/**
 * Authorizes container-scoped Docker inspect or lifecycle actions.
 * Allows either broad `docker: ["read"]` (with server access) or service-scoped
 * access verified against container ownership.
 */
export const assertContainerAccess = async (
	ctx: Ctx,
	input: {
		containerId: string;
		serverId?: string;
		serviceId?: string;
		action?: "read" | "lifecycle";
	},
) => {
	const action = input.action ?? "read";

	if (await hasPermission(ctx, { docker: ["read"] })) {
		await assertServerAccess(ctx.session, input.serverId ?? null);
		if (input.serverId) {
			const server = await findServerById(input.serverId);
			if (server.organizationId !== ctx.session.activeOrganizationId) {
				throw new TRPCError({ code: "UNAUTHORIZED" });
			}
		}
		return;
	}

	if (input.serviceId) {
		if (action === "lifecycle") {
			await checkServicePermissionAndAccess(ctx, input.serviceId, {
				deployment: ["create"],
			});
		} else {
			await checkServiceAccess(ctx, input.serviceId, "read");
		}
		if (
			await containerBelongsToService(
				input.serviceId,
				input.containerId,
				input.serverId || null,
			)
		) {
			return;
		}
	}

	throw new TRPCError({
		code: "UNAUTHORIZED",
		message: "You don't have access to this container",
	});
};
