import type { IncomingMessage, ServerResponse } from "node:http";
import { sendJson } from "../http";

export default async function handler(
	_req: IncomingMessage,
	res: ServerResponse,
) {
	sendJson(res, 200, { ok: true });
}
