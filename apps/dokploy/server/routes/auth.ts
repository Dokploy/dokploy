import type { IncomingMessage, ServerResponse } from "node:http";
import { IS_DEMO } from "@dokploy/server/constants";
import { auth } from "@dokploy/server/index";
import { toNodeHandler } from "better-auth/node";
import { isHttpsRequest, secureSetCookie } from "@/lib/secure-cookies";

import { redactDemoResponse } from "../api/utils/demo-redaction";

const handler = toNodeHandler(async (request: Request) => {
	const response = await auth.handler(request);
	if (
		!IS_DEMO ||
		!response.headers.get("content-type")?.includes("application/json")
	) {
		return response;
	}

	// The browser authenticates with its session cookie. The token should not
	// also appear in the sign-in or session JSON.
	const headers = new Headers(response.headers);
	headers.delete("content-length");
	return Response.json(redactDemoResponse(await response.json()), {
		status: response.status,
		headers,
	});
});

export default function authHandler(req: IncomingMessage, res: ServerResponse) {
	if (isHttpsRequest(req.headers["x-forwarded-proto"])) {
		const setHeader = res.setHeader.bind(res);
		res.setHeader = (name, value) =>
			String(name).toLowerCase() === "set-cookie"
				? setHeader(name, secureSetCookie(value))
				: setHeader(name, value);

		const appendHeader = res.appendHeader?.bind(res);
		if (appendHeader) {
			res.appendHeader = (name, value) =>
				String(name).toLowerCase() === "set-cookie"
					? appendHeader(name, secureSetCookie(value) as string | string[])
					: appendHeader(name, value);
		}
	}

	return handler(req, res);
}
