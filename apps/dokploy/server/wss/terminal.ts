import type http from "node:http";
import {
	execAsync,
	findServerById,
	IS_CLOUD,
	validateRequest,
} from "@dokploy/server";
import { IS_DEMO } from "@dokploy/server/constants";
import {
	openSshChannel,
	retireSshConnections,
} from "@dokploy/server/utils/process/sshPool";
import type { ClientChannel } from "ssh2";
import { WebSocketServer } from "ws";
import { DEMO_TERMINAL_MESSAGE } from "@/lib/demo";
import { audit } from "../api/utils/audit";
import { getDockerHost } from "../utils/docker";
import { canAccessTerminalOverWss } from "./authorize";
import { hasPlanOverWss, isSignInBlockedOverWss } from "./plan";
import {
	auditWssConnection,
	parseResizeMessage,
	parseTerminalSize,
	setupLocalServerSSHKey,
} from "./utils";

const COMMAND_TO_ALLOW_LOCAL_ACCESS = `
# ----------------------------------------
mkdir -p $HOME/.ssh && \\
chmod 700 $HOME/.ssh && \\
touch $HOME/.ssh/authorized_keys && \\
chmod 600 $HOME/.ssh/authorized_keys && \\
cat /etc/dokploy/ssh/auto_generated-dokploy-local.pub >> $HOME/.ssh/authorized_keys && \\
echo "✓ Dokploy SSH key added successfully. Reopen the terminal in Dokploy to reconnect."
# ----------------------------------------`;

const COMMAND_TO_GRANT_PERMISSION_ACCESS = `
# ----------------------------------------
sudo chown -R $USER:$USER /etc/dokploy/ssh
# ----------------------------------------
`;

export const getPublicIpWithFallback = async () => {
	// @ts-ignore
	let ip = null;
	try {
		ip = await (await import("public-ip")).publicIpv4();
	} catch (error) {
		console.log(
			"Error to obtain public IPv4 address, falling back to IPv6",
			// @ts-ignore
			error.message,
		);
		try {
			ip = await (await import("public-ip")).publicIpv6();
		} catch (error) {
			// @ts-ignore
			console.error("Error to obtain public IPv6 address", error.message);
			ip = null;
		}
	}
	return ip;
};

export const getLocalServerIp = async () => {
	try {
		const command = `ip addr show | grep -E "inet (192.168.|10.|172.1[6-9].|172.2[0-9].|172.3[0-1].)" | head -n1 | awk '{print $2}' | cut -d/ -f1`;
		const { stdout } = await execAsync(command);
		const ip = stdout.trim();
		return (
			ip ||
			"We were unable to obtain the local server IP, please use your private IP address"
		);
	} catch (error) {
		console.error("Error to obtain local server IP", error);
		return "We were unable to obtain the local server IP, please use your private IP address";
	}
};

export const setupTerminalWebSocketServer = (
	server: http.Server<typeof http.IncomingMessage, typeof http.ServerResponse>,
) => {
	const wssTerm = new WebSocketServer({
		noServer: true,
		path: "/terminal",
	});

	server.on("upgrade", (req, socket, head) => {
		const { pathname } = new URL(req.url || "", `http://${req.headers.host}`);
		if (pathname === "/_next/webpack-hmr") {
			return;
		}
		if (pathname === "/terminal") {
			wssTerm.handleUpgrade(req, socket, head, function done(ws) {
				wssTerm.emit("connection", ws, req);
			});
		}
	});

	wssTerm.on("connection", async (ws, req) => {
		if (IS_DEMO) {
			ws.send(`${DEMO_TERMINAL_MESSAGE}\r\n`);
			ws.close(4003, DEMO_TERMINAL_MESSAGE);
			return;
		}
		const url = new URL(req.url || "", `http://${req.headers.host}`);
		const serverId = url.searchParams.get("serverId");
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
		if (!user || !session || !serverId) {
			ws.close();
			return;
		}

		if (!(await canAccessTerminalOverWss(user, session, serverId))) {
			ws.close(4003, "Not authorized");
			return;
		}

		let target: Parameters<typeof openSshChannel>[0];
		let serverName = "Dokploy server";

		const isLocalServer = serverId === "local";

		if (isLocalServer) {
			if (IS_CLOUD) {
				ws.send("This feature is not available in the cloud version.");
				ws.close();
				return;
			}
			const port = Number(url.searchParams.get("port"));
			const username = url.searchParams.get("username");

			if (!port || !username) {
				ws.close();
				return;
			}

			try {
				ws.send("Setting up private SSH key...\n");
				const privateKey = await setupLocalServerSSHKey();

				if (!privateKey) {
					ws.close();
					return;
				}

				const dockerHost = await getDockerHost();

				ws.send(`Found Docker host: ${dockerHost}\n`);

				target = {
					serverId,
					ipAddress: dockerHost,
					port,
					username,
					sshKey: { privateKey },
				};
			} catch (error) {
				console.error(`Error setting up private SSH key: ${error}`);
				ws.send(`Error setting up private SSH key: ${error}\n`);

				if (
					error instanceof Error &&
					error.message.includes("Permission denied")
				) {
					ws.send(
						`Please run the following command on your server to grant permission access and then reopen this window to reconnect:${COMMAND_TO_GRANT_PERMISSION_ACCESS}`,
					);
				}

				ws.close();
				return;
			}
		} else {
			const server = await findServerById(serverId);

			if (!server) {
				ws.close();
				return;
			}

			if (server.organizationId !== session.activeOrganizationId) {
				ws.close();
				return;
			}

			if (!server.sshKeyId) {
				throw new Error("No SSH key available for this server");
			}

			target = server;
			serverName = server.name;
		}

		if (ws.readyState !== ws.OPEN) return;

		ws.send("Connecting...\n");

		const { channel } = await openSshChannel<ClientChannel>(
			target,
			(client, done) => client.shell({ cols, rows }, done),
		).catch((err) => {
			if (err.level !== "client-authentication") {
				ws.send(`SSH connection error: ${err.message} ❌ `);
			} else if (isLocalServer) {
				ws.send(
					`Authentication failed: Please run the command below on your server to allow access. Make sure to run it as the same user as the one configured in connection settings:${COMMAND_TO_ALLOW_LOCAL_ACCESS}\nAfter running the command, reopen this window to reconnect. This procedure is required only once.`,
				);
			} else {
				ws.send(
					`Authentication failed: Unauthorized private SSH key or username.\n❌  Error: ${err.message} ${err.level}`,
				);
			}
			ws.close();
			return { channel: null };
		});
		if (!channel) return;
		if (ws.readyState !== ws.OPEN) {
			channel.close();
			return;
		}
		ws.once("close", () => {
			channel.close();
			// Group changes made in the shell only apply to new connections.
			retireSshConnections(serverId);
		});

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
				resourceId: serverId,
				resourceName: serverName,
				metadata: { type: "server", username: target.username },
			},
		);

		// Clear terminal content once connected
		ws.send("\x1bc");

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
				// @ts-ignore
				const errorMessage = error?.message as unknown as string;
				ws.send(errorMessage);
			}
		});
	});
};
