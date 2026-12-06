import type { IncomingMessage, ServerResponse } from "node:http";
import {
	buildConnectErrorScript,
	buildConnectScript,
	getConnectClientIp,
} from "@dokploy/server";
import {
	registerConnectedServer,
	resolveConnectToken,
} from "@/server/utils/connect-server";
import { getQueryParam, sendText } from "../http";

const firstHeader = (value: string | string[] | undefined) =>
	(Array.isArray(value) ? value[0] : value)?.split(",")[0]?.trim();

export default async function handler(
	req: IncomingMessage,
	res: ServerResponse,
	token: string,
) {
	res.setHeader("Content-Type", "text/plain; charset=utf-8");
	res.setHeader("Cache-Control", "no-store");

	const setup = getQueryParam(req, "setup") === "true";

	if (req.method === "GET") {
		// Always 200: the command runs `curl -f`, which hides error bodies from bash.
		try {
			const resolved = await resolveConnectToken(token);
			if (resolved.status === "valid" && resolved.sshKey.lastUsedAt) {
				sendText(
					res,
					200,
					buildConnectErrorScript(
						"This command was already used. Generate a new one in Dokploy.",
					),
				);
				return;
			}
			if (resolved.status !== "valid") {
				sendText(
					res,
					200,
					buildConnectErrorScript(
						resolved.status === "expired"
							? "This command expired. Generate a new one in Dokploy."
							: "This command is not valid. Generate a new one in Dokploy.",
					),
				);
				return;
			}
			const proto = firstHeader(req.headers["x-forwarded-proto"]) || "http";
			const host =
				firstHeader(req.headers["x-forwarded-host"]) || req.headers.host;
			sendText(
				res,
				200,
				buildConnectScript({
					publicKey: resolved.sshKey.publicKey,
					registerUrl: `${proto}://${host}/api/connect/${token}`,
					setup,
				}),
			);
		} catch (error) {
			console.error("Error serving connect script:", error);
			sendText(
				res,
				200,
				buildConnectErrorScript(
					"Dokploy could not prepare this command. Try again in a moment.",
				),
			);
		}
		return;
	}

	if (req.method === "POST") {
		try {
			const result = await registerConnectedServer({
				token,
				ipAddress: getConnectClientIp(req.headers, req.socket.remoteAddress),
				setup,
			});
			sendText(res, result.status, result.message);
		} catch (error) {
			console.error("Error registering connected server:", error);
			sendText(res, 500, "Dokploy could not register this server.");
		}
		return;
	}

	res.setHeader("Allow", "GET, POST");
	sendText(res, 405, "Method not allowed");
}
