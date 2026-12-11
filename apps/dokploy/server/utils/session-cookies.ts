import type { IncomingMessage, ServerResponse } from "node:http";
import { isHttpsRequest, secureSetCookie } from "@/lib/secure-cookies";

// Refreshed session cookies skip the /api/auth handler, which is what adds Secure on HTTPS.
export const sendSessionCookies =
	(req: IncomingMessage, res: ServerResponse) => (cookies: string[]) => {
		res.appendHeader(
			"Set-Cookie",
			isHttpsRequest(req.headers["x-forwarded-proto"])
				? (secureSetCookie(cookies) as string[])
				: cookies,
		);
	};
