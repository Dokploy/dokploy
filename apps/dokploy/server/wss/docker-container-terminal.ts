import { execFile } from "node:child_process";
import type http from "node:http";
import { findServerById, IS_CLOUD, validateRequest } from "@dokploy/server";
import { spawn } from "node-pty";
import { Client } from "ssh2";
import { WebSocketServer } from "ws";
import { canAccessDockerOverWss } from "./authorize";
import { containerBelongsToService } from "./container-ownership";
import { hasPlanOverWss, isSignInBlockedOverWss } from "./plan";
import {
	auditWssConnection,
	isValidContainerId,
	isValidShell,
	isValidTail,
	parseResizeMessage,
	parseTerminalSize,
} from "./utils";

const ATTACH_LOG_TIMEOUT_MS = 5000;

export const primeAttachLogs = (
	containerId: string,
	tail: string,
	signal: AbortSignal,
	timeoutMs = ATTACH_LOG_TIMEOUT_MS,
): Promise<string> =>
	new Promise((resolve) => {
		if (signal.aborted) {
			resolve("");
			return;
		}
		let settled = false;
		let child: ReturnType<typeof execFile> | undefined;
		const finish = (output: string) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			signal.removeEventListener("abort", onAbort);
			resolve(output);
		};
		const onAbort = () => {
			child?.kill?.();
			finish("");
		};
		const timer = setTimeout(() => {
			child?.kill?.();
			finish("");
		}, timeoutMs);
		signal.addEventListener("abort", onAbort, { once: true });

		child = execFile(
			"docker",
			["logs", "--tail", tail, containerId],
			{
				encoding: "utf8",
				maxBuffer: 2 * 1024 * 1024,
				timeout: timeoutMs,
				signal,
			},
			(_err, stdout, stderr) => {
				finish(`${stdout || ""}${stderr || ""}`);
			},
		);
	});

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
		const url = new URL(req.url || "", `http://${req.headers.host}`);
		const containerId = url.searchParams.get("containerId");
		const activeWay = url.searchParams.get("activeWay");
		const tail = url.searchParams.get("tail") ?? "100";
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

		const isAttach = activeWay === "attach";

		if (isAttach) {
			if (!isValidTail(tail)) {
				ws.close(4000, "Invalid tail parameter");
				return;
			}
		} else if (activeWay && !isValidShell(activeWay)) {
			// Security: Validate shell to prevent command injection
			ws.close(4000, "Invalid shell specified");
			return;
		}

		// Default to 'sh' if no shell specified
		const shell = activeWay || "sh";
		const exitMessage = (code: number) =>
			isAttach
				? `\nDetached from container (code: ${code})\n`
				: `\nContainer closed with code: ${code}\n`;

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

				const conn = new Client();
				ws.once("close", () => conn.destroy());
				let _stdout = "";
				let _stderr = "";
				conn
					.once("ready", () => {
						const tailCount = Number.parseInt(tail, 10);
						// --sig-proxy=false ensures Ctrl+C / disconnect detaches without killing PID 1.
						const attachCmd = `docker attach --sig-proxy=false ${containerId}`;
						const dockerCommand = isAttach
							? tailCount > 0
								? `docker logs --tail ${tail} ${containerId} 2>&1; exec ${attachCmd}`
								: attachCmd
							: ["docker", "exec", "-it", "-w", "/", containerId, shell].join(
									" ",
								);
						conn.exec(dockerCommand, { pty: { cols, rows } }, (err, stream) => {
							if (err) {
								console.error("SSH exec error:", err);
								ws.close();
								conn.end();
								return;
							}

							stream
								.on("close", (code: number, _signal: string) => {
									if (ws.readyState === ws.OPEN) {
										ws.send(exitMessage(code));
									}
									conn.end();
									ws.close();
								})
								.on("data", (data: string) => {
									_stdout += data.toString();
									ws.send(data.toString());
								})
								.stderr.on("data", (data) => {
									_stderr += data.toString();
									ws.send(data.toString());
									console.error("Error: ", data.toString());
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
										stream.setWindow(resize.rows, resize.cols, 0, 0);
										return;
									}
									stream.write(text);
								} catch (error) {
									// @ts-expect-error
									const errorMessage = error?.message as unknown as string;
									ws.send(errorMessage);
								}
							});
						});
					})
					.on("error", (err) => {
						if (ws.readyState === ws.OPEN) {
							console.error("SSH connection error:", err);
							ws.send(`SSH error: ${err.message}`);
							ws.close();
						}
						conn.end();
					})
					.connect({
						host: server.ipAddress,
						port: server.port,
						username: server.username,
						privateKey: server.sshKey?.privateKey,
					});
			} else {
				if (IS_CLOUD) {
					ws.send("This feature is not available in the cloud version.");
					ws.close();
					return;
				}
				let closed = false;
				const attachLogAbort = new AbortController();
				let ptyProcess: ReturnType<typeof spawn> | null = null;
				ws.once("close", () => {
					closed = true;
					attachLogAbort.abort();
					ptyProcess?.kill();
				});

				if (isAttach && Number.parseInt(tail, 10) > 0) {
					const recentLogs = await primeAttachLogs(
						containerId,
						tail,
						attachLogAbort.signal,
					);
					if (closed || ws.readyState !== ws.OPEN) {
						return;
					}
					if (recentLogs) {
						ws.send(recentLogs);
					}
				}

				if (closed || ws.readyState !== ws.OPEN) {
					return;
				}

				ptyProcess = spawn(
					"docker",
					isAttach
						? ["attach", "--sig-proxy=false", containerId]
						: ["exec", "-it", "-w", "/", containerId, shell],
					{ cols, rows },
				);

				ptyProcess.onData((data) => {
					ws.send(data);
				});
				ptyProcess.onExit(({ exitCode }) => {
					if (ws.readyState === ws.OPEN) {
						ws.send(exitMessage(exitCode));
					}
					ws.close();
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
							ptyProcess?.resize(resize.cols, resize.rows);
							return;
						}
						ptyProcess?.write(text);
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
