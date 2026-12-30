import { mkdirSync, rmSync } from "node:fs";
import { createServer, type RequestListener, type Server } from "node:http";
import { db } from "@dokploy/server/db";
import {
	type AgentConfig,
	agentConfigSchema,
	server,
	webServerSettings,
} from "@dokploy/server/db/schema";
import { getDokployUrl } from "@dokploy/server/services/admin";
import { findServerById } from "@dokploy/server/services/server";
import { getWebServerSettings } from "@dokploy/server/services/web-server-settings";
import type { CreateServiceOptions } from "dockerode";
import { eq } from "drizzle-orm";
import { Client } from "ssh2";
import { IS_CLOUD } from "../constants";
import { getDokployImageTag } from "../services/settings";
import { pullImage, pullRemoteImage } from "../utils/docker/utils";
import { execAsync, execAsyncRemote } from "../utils/process/execAsync";
import { sshKeepalive } from "../utils/process/sshPool";
import { getRemoteDocker } from "../utils/servers/remote-docker";

const SERVICE_NAME = "dokploy-agent";

const AGENT_SOCKET_DIR = "/etc/dokploy/agent";
const AGENT_SOCKET = `${AGENT_SOCKET_DIR}/panel.sock`;

const getAgentImage = () => {
	const tag = getDokployImageTag();
	if (
		process.env.NODE_ENV === "development" ||
		(!IS_CLOUD && (tag === "canary" || tag === "feature"))
	) {
		return "dokploy/agent:canary";
	}
	return "dokploy/agent:latest";
};

const getAgentServiceSpec = (
	config: AgentConfig,
	url: string,
	nodeId: string,
): CreateServiceOptions => ({
	Name: SERVICE_NAME,
	TaskTemplate: {
		ContainerSpec: {
			Image: getAgentImage(),
			Hostname: "{{.Node.Hostname}}",
			Env: [
				`DOKPLOY_URL=${url}`,
				`TOKEN=${config.token}`,
				`INTERVAL=${config.interval}`,
				"HOST_PROC=/host/proc",
				"HOST_SYS=/host/sys",
			],
			Mounts: [
				{
					Type: "bind",
					Source: "/var/run/docker.sock",
					Target: "/var/run/docker.sock",
					ReadOnly: true,
				},
				{ Type: "bind", Source: "/proc", Target: "/host/proc", ReadOnly: true },
				{ Type: "bind", Source: "/sys", Target: "/host/sys", ReadOnly: true },
				{
					Type: "bind",
					Source: "/etc/os-release",
					Target: "/etc/os-release",
					ReadOnly: true,
				},
				...(url.startsWith("unix://")
					? [
							{
								Type: "bind" as const,
								Source: AGENT_SOCKET_DIR,
								Target: AGENT_SOCKET_DIR,
							},
						]
					: []),
			],
		},
		Networks: [{ Target: "host" }],
		Placement: {
			// The socket only exists on the node the panel or its SSH session is on.
			Constraints: [`node.id==${nodeId}`],
		},
	},
	Mode: {
		Replicated: {
			Replicas: 1,
		},
	},
});

const removeOldMonitoring = async (
	docker: Awaited<ReturnType<typeof getRemoteDocker>>,
) => {
	for (const remove of [
		() => docker.getService("dokploy-monitoring").remove(),
		() => docker.getContainer("dokploy-monitoring").remove({ force: true }),
	]) {
		try {
			await remove();
		} catch (error: any) {
			if (error?.statusCode !== 404) {
				console.warn(
					`Could not remove old monitoring: ${error?.message ?? error}`,
				);
			}
		}
	}
};

const deployAgentService = async (
	docker: Awaited<ReturnType<typeof getRemoteDocker>>,
	settings: CreateServiceOptions,
) => {
	await removeOldMonitoring(docker);

	try {
		const service = docker.getService(SERVICE_NAME);
		const inspect = await service.inspect();
		await service.update({
			version: Number.parseInt(inspect.Version.Index),
			...settings,
			TaskTemplate: {
				...settings.TaskTemplate,
				ForceUpdate: (inspect.Spec.TaskTemplate.ForceUpdate ?? 0) + 1,
			},
		});
		console.log("Agent Updated ✅");
	} catch (error: any) {
		if (error?.statusCode && error.statusCode !== 404) {
			throw error;
		}
		await docker.createService(settings);
		console.log("Agent Started ✅");
	}
};

const pullAgentImage = async (
	docker: Awaited<ReturnType<typeof getRemoteDocker>>,
	pull: () => Promise<unknown>,
) => {
	try {
		await pull();
	} catch (error) {
		try {
			await docker.getImage(getAgentImage()).inspect();
		} catch {
			throw error;
		}
	}
};

export const setupMonitoring = async (serverId: string) => {
	const server = await findServerById(serverId);
	const docker = await getRemoteDocker(serverId);

	await pullAgentImage(docker, () =>
		pullRemoteImage(getAgentImage(), serverId),
	);
	await execAsyncRemote(serverId, `mkdir -p ${AGENT_SOCKET_DIR}`);
	await deployAgentService(
		docker,
		getAgentServiceSpec(
			server.agentConfig,
			IS_CLOUD
				? `${await getDokployUrl()}/api/agent/metrics`
				: `unix://${AGENT_SOCKET}`,
			(await docker.info()).Swarm.NodeID,
		),
	);
};

export const setupWebMonitoring = async () => {
	const settings = await getWebServerSettings();
	if (!settings) {
		throw new Error("Web server settings not found");
	}
	const docker = await getRemoteDocker();

	// The local agent talks to the panel over a Unix socket so reports never
	// leave the host (proxies like Cloudflare blocked them, issue #6385). In
	// development the panel runs outside Docker Desktop's VM, out of reach.
	const url =
		process.env.NODE_ENV === "development"
			? `http://host.docker.internal:${process.env.PORT ?? 3000}/api/agent/metrics`
			: `unix://${AGENT_SOCKET}`;

	await pullAgentImage(docker, () => pullImage(getAgentImage()));
	await deployAgentService(
		docker,
		getAgentServiceSpec(
			settings.agentConfig,
			url,
			(await docker.info()).Swarm.NodeID,
		),
	);
};

export const listenAgentSocket = (handler: RequestListener) => {
	mkdirSync(AGENT_SOCKET_DIR, { recursive: true });
	rmSync(AGENT_SOCKET, { force: true });
	createServer(handler).listen(AGENT_SOCKET);
};

const tunnels = new Map<string, Client>();

// The panel's SSH connection asks the server's sshd to create the agent socket
// and forward it back (like `ssh -R`), so remote agents report without
// reaching the panel's public URL.
const openAgentTunnel = async (serverId: string, agentServer: Server) => {
	const conn = new Client();
	tunnels.set(serverId, conn);
	const server = await findServerById(serverId);
	conn
		.on("ready", () => {
			// sshd refuses to bind over the socket a dropped connection left behind.
			conn.exec(`rm -f ${AGENT_SOCKET}`, (error, stream) => {
				if (error) return conn.end();
				stream.resume().on("close", () => {
					conn.openssh_forwardInStreamLocal(AGENT_SOCKET, (error) => {
						if (error) {
							console.error(`Agent tunnel ${server.name}: ${error.message}`);
							conn.end();
						}
					});
				});
			});
		})
		.on("unix connection", (_info, accept) => {
			agentServer.emit("connection", accept());
		})
		.on("error", (error) => {
			console.error(`Agent tunnel ${server.name}: ${error.message}`);
		})
		.on("close", () => tunnels.delete(serverId))
		.connect({
			host: server.ipAddress,
			port: server.port,
			username: server.username,
			privateKey: server.sshKey?.privateKey,
			...sshKeepalive,
		});
};

export const startAgentTunnels = (handler: RequestListener) => {
	const agentServer = createServer(handler);
	const sync = async () => {
		const servers = await db.query.server.findMany();
		const wanted = servers
			.filter(
				(server) =>
					server.sshKeyId &&
					server.serverStatus === "active" &&
					server.agentConfig.token,
			)
			.map((server) => server.serverId);
		for (const serverId of wanted) {
			if (!tunnels.has(serverId)) {
				openAgentTunnel(serverId, agentServer).catch(() =>
					tunnels.delete(serverId),
				);
			}
		}
		for (const [serverId, conn] of tunnels) {
			if (!wanted.includes(serverId)) conn.end();
		}
	};
	sync().catch(() => {});
	setInterval(() => sync().catch(() => {}), 15_000);
};

const generateToken = () => {
	const array = new Uint8Array(64);
	crypto.getRandomValues(array);
	return Array.from(array, (byte) => byte.toString(16).padStart(2, "0")).join(
		"",
	);
};

const withDefaults = (
	current: AgentConfig,
	settings?: AgentConfig,
): AgentConfig => {
	const config = settings ?? current;
	const active = current.thresholds.active?.filter(
		(key) => config.thresholds[key],
	);
	return {
		...config,
		token: config.token || generateToken(),
		thresholds: {
			...config.thresholds,
			...(active?.length && { active }),
		},
	};
};

export const findAgentSettings = async (serverId: string | null) => {
	const config = serverId
		? (await findServerById(serverId)).agentConfig
		: (await getWebServerSettings())?.agentConfig;
	if (!config) {
		throw new Error("Agent config not found");
	}
	return agentConfigSchema.parse(withDefaults(config));
};

export const deployAgent = async (
	serverId: string | null,
	settings?: AgentConfig,
) => {
	const id = serverId || (await getWebServerSettings())?.id;
	if (!id) throw new Error("Web server settings not found");
	const table = serverId ? server : webServerSettings;
	const target = eq(serverId ? server.serverId : webServerSettings.id, id);

	// Read active alerts under the same row lock as the settings write.
	// Release the lock before deploying the agent.
	await db.transaction(async (tx) => {
		const [current] = await tx
			.select({ agentConfig: table.agentConfig })
			.from(table)
			.where(target)
			.for("update");
		if (!current) throw new Error("Agent config not found");

		const agentConfig = withDefaults(current.agentConfig, settings);
		if (serverId) {
			await tx.update(server).set({ agentConfig }).where(target);
		} else {
			await tx
				.update(webServerSettings)
				.set({ agentConfig, updatedAt: new Date() })
				.where(target);
		}
	});

	if (serverId) await setupMonitoring(serverId);
	else await setupWebMonitoring();
};

export const getAgentSendError = async (serverId: string | null) => {
	const command = `docker service logs --raw --tail 1 ${SERVICE_NAME} 2>&1`;
	try {
		const { stdout } = serverId
			? await execAsyncRemote(serverId, command)
			: await execAsync(command);
		// One line per task (old tasks included) in no particular order; every
		// agent line starts with a sortable "YYYY/MM/DD HH:MM:SS" timestamp.
		const last = stdout.trim().split("\n").sort().at(-1) ?? "";
		const match = last.match(/send: (.+?)(?: \(\d+ pending\))?$/);
		return match?.[1] ?? null;
	} catch {
		return null;
	}
};
