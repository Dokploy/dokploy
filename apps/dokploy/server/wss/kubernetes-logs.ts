import type http from "node:http";
import { createInterface } from "node:readline";
import {
	findKubernetesById,
	streamKubernetesLogs,
	validateRequest,
} from "@dokploy/server";
import { checkServicePermissionAndAccess } from "@dokploy/server/services/permission";
import { WebSocketServer } from "ws";
import { hasPlanOverWss, isSignInBlockedOverWss } from "./plan";
import { auditWssConnection, isValidSince, isValidTail } from "./utils";

export const setupKubernetesLogsWebSocketServer = (
	server: http.Server<typeof http.IncomingMessage, typeof http.ServerResponse>,
) => {
	const wss = new WebSocketServer({ noServer: true });

	server.on("upgrade", (req, socket, head) => {
		const { pathname } = new URL(req.url || "", `http://${req.headers.host}`);
		if (pathname === "/kubernetes-logs") {
			wss.handleUpgrade(req, socket, head, (ws) => {
				wss.emit("connection", ws, req);
			});
		}
	});

	wss.on("connection", async (ws, req) => {
		const { searchParams } = new URL(
			req.url || "",
			`http://${req.headers.host}`,
		);
		const kubernetesId = searchParams.get("serviceId") ?? "";
		const pod = searchParams.get("containerId") ?? "";
		const tail = searchParams.get("tail") ?? "100";
		const since = searchParams.get("since") ?? "all";
		const search = (searchParams.get("search") ?? "").toLowerCase();

		const abort = new AbortController();
		const pingInterval = setInterval(() => ws.ping(), 45000);
		ws.once("close", () => {
			clearInterval(pingInterval);
			abort.abort();
		});

		try {
			const { user, session } = await validateRequest(req);
			auditWssConnection(ws, req, { user, session });
			if (!user || !session?.activeOrganizationId) {
				return ws.close(4003, "Not authorized");
			}
			if (!(await hasPlanOverWss(user, session))) {
				return ws.close(4003, "Subscribe to a plan to use Dokploy");
			}
			if (isSignInBlockedOverWss(session)) {
				return ws.close(
					4003,
					"This organization requires a stronger sign-in method",
				);
			}
			if (!isValidTail(tail) || !isValidSince(since)) {
				return ws.close(4000, "Invalid parameters");
			}
			await checkServicePermissionAndAccess(
				{
					user,
					session: { activeOrganizationId: session.activeOrganizationId },
				},
				kubernetesId,
				{ logs: ["read"] },
			);

			const logs = await streamKubernetesLogs(
				await findKubernetesById(kubernetesId),
				pod,
				{ tail, since },
				abort.signal,
			);
			logs.on("error", () => ws.close());
			logs.on("end", () => ws.close());
			createInterface({ input: logs }).on("line", (line) => {
				if (line.toLowerCase().includes(search)) ws.send(`${line}\n`);
			});
		} catch (error) {
			ws.send(error instanceof Error ? error.message : "Error reading logs");
			ws.close();
		}
	});
};
