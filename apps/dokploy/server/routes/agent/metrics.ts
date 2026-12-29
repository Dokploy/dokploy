import type { IncomingMessage, ServerResponse } from "node:http";
import { agentPayloadSchema, ingestAgentMetrics } from "@dokploy/server";
import { readBody, sendJson } from "../../http";

const MAX_BODY_SIZE = 2 * 1024 * 1024;

export default async function handler(
	req: IncomingMessage,
	res: ServerResponse,
) {
	if (req.method !== "POST") {
		return sendJson(res, 405, { error: "Method not allowed" });
	}

	const token = req.headers.authorization?.replace(/^Bearer\s+/i, "") ?? "";
	if (!token) {
		return sendJson(res, 401, { error: "Missing token" });
	}

	const parsedBody = await readBody(req, res, MAX_BODY_SIZE);
	if (!parsedBody) return;

	const payload = agentPayloadSchema.safeParse(parsedBody.body);
	if (!payload.success) {
		return sendJson(res, 400, { error: "Invalid payload" });
	}

	if (!(await ingestAgentMetrics(token, payload.data))) {
		return sendJson(res, 401, { error: "Invalid token" });
	}
	res.statusCode = 204;
	res.end();
}
