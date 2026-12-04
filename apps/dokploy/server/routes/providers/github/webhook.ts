import type { IncomingMessage, ServerResponse } from "node:http";
import { redirect, sendText } from "../../../http";

export default async function handler(
	req: IncomingMessage,
	res: ServerResponse,
) {
	if (req.method === "POST") {
		redirect(res, 307, "/dashboard/settings/git-providers");
		return;
	}
	res.setHeader("Allow", ["POST"]);
	sendText(res, 405, `Method ${req.method} not allowed`);
}
