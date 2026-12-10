import type { IncomingMessage, ServerResponse } from "node:http";
import { IS_CLOUD } from "@dokploy/server";
import { validateRequest } from "@dokploy/server/lib/auth";
import {
	checkPermission,
	resolvePermissions,
} from "@dokploy/server/services/permission";
import { TRPCError } from "@trpc/server";
import { hasPlanAccess } from "@/server/utils/billing";
import { getQueryParam, sendJson } from "../http";

const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

// Lets the Go server (apps/server-go) resolve a request's session with the exact logic tRPC uses.
// Go calls it over loopback and refuses to proxy /api/internal/* from outside.
// With ?access=1 it also returns the caller's permissions and what the Cloud plan check would decide;
// with &check=resource:action, the message withPermission(resource, action) would reject with, if any.
export default async function handler(
	req: IncomingMessage,
	res: ServerResponse,
) {
	if (req.method !== "GET" || !LOOPBACK.has(req.socket.remoteAddress ?? "")) {
		sendJson(res, 404, { error: "Not Found" });
		return;
	}
	const result = await validateRequest(req);
	if (getQueryParam(req, "access") !== "1" || !result.session || !result.user) {
		sendJson(res, 200, result);
		return;
	}

	const { user, session } = result;
	const ctx = {
		user,
		session: { activeOrganizationId: session.activeOrganizationId || "" },
	};
	// Throws when the user is not a member of the active organization; tRPC then denies every permission.
	const permissions = await resolvePermissions(ctx).catch(() => null);
	// Same conditions as planProcedure in api/trpc.ts.
	const planAccess =
		!IS_CLOUD ||
		!user.ownerId ||
		!ctx.session.activeOrganizationId ||
		(await hasPlanAccess(user.ownerId, ctx.session.activeOrganizationId));

	const check = getQueryParam(req, "check");
	let denied: string | null = null;
	if (check) {
		const [resource = "", action = ""] = check.split(":");
		denied = await checkPermission(ctx, { [resource]: [action] } as any).then(
			() => null,
			(err) => {
				if (err instanceof TRPCError) return err.message;
				throw err;
			},
		);
	}

	sendJson(res, 200, { ...result, permissions, planAccess, denied });
}
