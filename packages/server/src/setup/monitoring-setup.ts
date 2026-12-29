import { mkdirSync, rmSync } from "node:fs";
import { createServer, type RequestListener, type Server } from "node:http";
import { db } from "@dokploy/server/db";
import type { AgentConfig } from "@dokploy/server/db/schema";
import { getDokployUrl } from "@dokploy/server/services/admin";
import {
	findServerById,
	updateServerById,
} from "@dokploy/server/services/server";
import {
	getWebServerSettings,
	updateWebServerSettings,
} from "@dokploy/server/services/web-server-settings";
import type Dockerode from "dockerode";
import type { CreateServiceOptions } from "dockerode";
import { Client } from "ssh2";
import { IS_CLOUD } from "../constants";
import { getDokployImageTag } from "../services/settings";
import { pullImage, pullRemoteImage } from "../utils/docker/utils";
import { execAsync, execAsyncRemote, sleep } from "../utils/process/execAsync";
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

type AgentTask = {
	Spec?: { ForceUpdate?: number };
	Status?: { State?: string; Err?: string; Message?: string };
};

const failedTaskStates = new Set(["failed", "rejected", "orphaned"]);

// Swarm accepts a service before its task starts, so a task rejected later
// (for example over a missing bind mount) would otherwise look like a success.
// Tasks of this deploy are the ones carrying its ForceUpdate value.
export const waitForAgentTask = async (
	docker: Pick<Dockerode, "listTasks">,
	forceUpdate: number,
	{
		timeoutMs = 30_000,
		pollIntervalMs = 1_000,
		sleepFn = sleep,
		nowFn = Date.now,
	}: {
		timeoutMs?: number;
		pollIntervalMs?: number;
		sleepFn?: (ms: number) => Promise<unknown>;
		nowFn?: () => number;
	} = {},
) => {
	const deadline = nowFn() + timeoutMs;
	let lastTask: AgentTask | undefined;

	while (true) {
		const tasks = (
			(await docker.listTasks({
				filters: JSON.stringify({ service: [SERVICE_NAME] }),
			})) as AgentTask[]
		).filter((task) => (task.Spec?.ForceUpdate ?? 0) === forceUpdate);

		if (tasks.some((task) => task.Status?.State === "running")) return;

		const failed = tasks.find((task) =>
			failedTaskStates.has(task.Status?.State ?? ""),
		);
		if (failed) {
			throw new Error(
				`The monitoring agent could not start: ${failed.Status?.Err || failed.Status?.Message || failed.Status?.State}`,
			);
		}

		lastTask = tasks[0] ?? lastTask;
		if (nowFn() >= deadline) {
			const state = lastTask?.Status?.State ?? "no task";
			const detail = lastTask?.Status?.Err || lastTask?.Status?.Message;
			throw new Error(
				`The monitoring agent did not start within ${Math.round(timeoutMs / 1_000)} seconds (last state: ${state}${detail ? `, ${detail}` : ""})`,
			);
		}
		await sleepFn(pollIntervalMs);
	}
};

const deployAgentService = async (
	docker: Awaited<ReturnType<typeof getRemoteDocker>>,
	settings: CreateServiceOptions,
) => {
	await removeOldMonitoring(docker);

	let forceUpdate = 0;
	try {
		const service = docker.getService(SERVICE_NAME);
		const inspect = await service.inspect();
		forceUpdate = (inspect.Spec.TaskTemplate.ForceUpdate ?? 0) + 1;
		await service.update({
			version: Number.parseInt(inspect.Version.Index),
			...settings,
			TaskTemplate: {
				...settings.TaskTemplate,
				ForceUpdate: forceUpdate,
			},
		});
		console.log("Agent Updated ✅");
	} catch (error: any) {
		if (error?.statusCode && error.statusCode !== 404) {
			throw error;
		}
		forceUpdate = 0;
		await docker.createService(settings);
		console.log("Agent Started ✅");
	}

	await waitForAgentTask(docker, forceUpdate);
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

const withDefaults = (config: AgentConfig): AgentConfig => ({
	...config,
	token: config.token || generateToken(),
});

export const findAgentSettings = async (serverId: string | null) => {
	const config = serverId
		? (await findServerById(serverId)).agentConfig
		: (await getWebServerSettings())?.agentConfig;
	if (!config) {
		throw new Error("Agent config not found");
	}
	return withDefaults(config);
};

export const deployAgent = async (
	serverId: string | null,
	settings?: AgentConfig,
) => {
	if (serverId) {
		const server = await findServerById(serverId);
		await updateServerById(serverId, {
			agentConfig: await withDefaults({
				...server.agentConfig,
				...settings,
			}),
		});
		await setupMonitoring(serverId);
		return;
	}
	const webSettings = await getWebServerSettings();
	if (!webSettings) {
		throw new Error("Web server settings not found");
	}
	await updateWebServerSettings({
		agentConfig: await withDefaults({
			...webSettings.agentConfig,
			...settings,
		}),
	});
	await setupWebMonitoring();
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
