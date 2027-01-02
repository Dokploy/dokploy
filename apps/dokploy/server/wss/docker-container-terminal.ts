import type http from "node:http";
import { findServerById, IS_CLOUD, validateRequest } from "@dokploy/server";
import { IS_DEMO } from "@dokploy/server/constants";
import { openSshChannel } from "@dokploy/server/utils/process/sshPool";
import { spawn } from "node-pty";
import type { ClientChannel } from "ssh2";
import { WebSocketServer } from "ws";
import { DEMO_TERMINAL_MESSAGE } from "@/lib/demo";
import { audit } from "../api/utils/audit";
import { canAccessDockerOverWss } from "./authorize";
import { containerBelongsToService } from "./container-ownership";
import { hasPlanOverWss, isSignInBlockedOverWss } from "./plan";
import {
	auditWssConnection,
	isValidContainerId,
	isValidShell,
	parseResizeMessage,
	parseTerminalSize,
} from "./utils";

export const setupDockerContainerTerminalWebSocketServer = (
	server: http.Server<typeof http.IncomingMessage, typeof http.ServerResponse>,
) => {
	const wssTerm = new WebSocketServer({
		noServer: true,
		path: "/docker-container-terminal",
	});

	server.on("upgrade", (req, socket, head) => {
		const { pathname } = new URL(req.url || "", `http://${req.headers.host}`);

		if (pathname === "/_next/webpack-hmr") {
			return;
		}
		if (pathname === "/docker-container-terminal") {
			wssTerm.handleUpgrade(req, socket, head, function done(ws) {
				wssTerm.emit("connection", ws, req);
			});
		}
	});

	// eslint-disable-next-line @typescript-eslint/no-misused-promises
	wssTerm.on("connection", async (ws, req) => {
		if (IS_DEMO) {
			ws.send(`${DEMO_TERMINAL_MESSAGE}\r\n`);
			ws.close(4003, DEMO_TERMINAL_MESSAGE);
			return;
		}
		const url = new URL(req.url || "", `http://${req.headers.host}`);
		const containerId = url.searchParams.get("containerId");
		const activeWay = url.searchParams.get("activeWay");
		const serverId = url.searchParams.get("serverId");
		const serviceId = url.searchParams.get("serviceId");
		const { cols, rows } = parseTerminalSize(
			url.searchParams.get("cols"),
			url.searchParams.get("rows"),
		);
		const { user, session } = await validateRequest(req);
		auditWssConnection(ws, req, { user, session });
		if (!(await hasPlanOverWss(user, session))) {
			ws.close(4003, "Subscribe to a plan to use Dokploy");
			return;
		}
		if (isSignInBlockedOverWss(session)) {
			ws.close(4003, "This organization requires a stronger sign-in method");
			return;
		}

		if (!containerId) {
			ws.close(4000, "containerId not provided");
			return;
		}

		// Security: Validate containerId to prevent command injection
		if (!isValidContainerId(containerId)) {
			ws.close(4000, "Invalid container ID format");
			return;
		}

		// Security: Validate shell to prevent command injection
		if (activeWay && !isValidShell(activeWay)) {
			ws.close(4000, "Invalid shell specified");
			return;
		}

		// Default to 'sh' if no shell specified
		const shell = activeWay || "sh";

		if (!user || !session) {
			ws.close();
			return;
		}

		if (!(await canAccessDockerOverWss(user, session, serverId, serviceId))) {
			ws.close(4003, "Not authorized");
			return;
		}
		if (
			serviceId &&
			!(await containerBelongsToService(serviceId, containerId, serverId))
		) {
			ws.close(4003, "Not authorized");
			return;
		}
		try {
			if (serverId) {
				const server = await findServerById(serverId);

				if (server.organizationId !== session.activeOrganizationId) {
					ws.close();
					return;
				}

				if (!server.sshKeyId)
					throw new Error("No SSH key available for this server");

				if (ws.readyState !== ws.OPEN) return;

				// Use array-style arguments to prevent shell injection
				const dockerCommand = [
					"docker",
					"exec",
					"-it",
					"-w",
					"/",
					containerId,
					shell,
				].join(" ");
				const { channel } = await openSshChannel<ClientChannel>(
					server,
					(client, done) =>
						client.exec(dockerCommand, { pty: { cols, rows } }, done),
				).catch((err) => {
					console.error("SSH connection error:", err);
					ws.send(`SSH error: ${err.message}`);
					ws.close();
					return { channel: null };
				});
				if (!channel) return;
				if (ws.readyState !== ws.OPEN) {
					channel.close();
					return;
				}
				ws.once("close", () => channel.close());
				void audit(
					{
						user,
						req,
						session: {
							...session,
							activeOrganizationId: session.activeOrganizationId ?? "",
						},
					},
					{
						action: "open",
						resourceType: "terminal",
						resourceId: containerId,
						resourceName: containerId,
						metadata: { type: "container", shell, serverId, serviceId },
					},
				);

				channel
					.on("close", (code: number) => {
						ws.send(`\nContainer closed with code: ${code}\n`);
						ws.close();
					})
					.on("data", (data: Buffer) => ws.send(data.toString()));
				channel.stderr.on("data", (data: Buffer) => {
					ws.send(data.toString());
					console.error("Error: ", data.toString());
				});

				ws.on("message", (message) => {
					try {
						const text = message.toString();
						const resize = parseResizeMessage(text);
						if (resize) {
							channel.setWindow(resize.rows, resize.cols, 0, 0);
							return;
						}
						channel.write(text);
					} catch (error) {
						// @ts-expect-error
						const errorMessage = error?.message as unknown as string;
						ws.send(errorMessage);
					}
				});
			} else {
				if (IS_CLOUD) {
					ws.send("This feature is not available in the cloud version.");
					ws.close();
					return;
				}
				const ptyProcess = spawn(
					"docker",
					["exec", "-it", "-w", "/", containerId, shell],
					{ cols, rows },
				);

				void audit(
					{
						user,
						req,
						session: {
							...session,
							activeOrganizationId: session.activeOrganizationId ?? "",
						},
					},
					{
						action: "open",
						resourceType: "terminal",
						resourceId: containerId,
						resourceName: containerId,
						metadata: { type: "container", shell, serverId, serviceId },
					},
				);

				ptyProcess.onData((data) => {
					ws.send(data);
				});
				ptyProcess.onExit(({ exitCode }) => {
					ws.send(`\nContainer closed with code: ${exitCode}\n`);
					ws.close();
				});
				ws.on("close", () => {
					ptyProcess.kill();
				});
				ws.on("message", (message) => {
					try {
						let command: string | Buffer[] | Buffer | ArrayBuffer;
						if (Buffer.isBuffer(message)) {
							command = message.toString("utf8");
						} else {
							command = message;
						}
						const text = command.toString();
						const resize = parseResizeMessage(text);
						if (resize) {
							ptyProcess.resize(resize.cols, resize.rows);
							return;
						}
						ptyProcess.write(text);
					} catch (error) {
						// @ts-expect-error
						const errorMessage = error?.message as unknown as string;
						ws.send(errorMessage);
					}
				});
			}
		} catch (error) {
			// @ts-expect-error
			const errorMessage = error?.message as unknown as string;

			ws.send(errorMessage);
		}
	});
};
