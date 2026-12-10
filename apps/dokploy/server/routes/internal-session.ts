import type { IncomingMessage, ServerResponse } from "node:http";
import { validateRequest } from "@dokploy/server/lib/auth";
import { sendJson } from "../http";

const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

// Lets the Go server (apps/server-go) resolve a request's session with the exact logic tRPC uses.
// Go calls it over loopback and refuses to proxy /api/internal/* from outside.
export default async function handler(
	req: IncomingMessage,
	res: ServerResponse,
) {
	if (req.method !== "GET" || !LOOPBACK.has(req.socket.remoteAddress ?? "")) {
		sendJson(res, 404, { error: "Not Found" });
		return;
	}
	sendJson(res, 200, await validateRequest(req));
}
