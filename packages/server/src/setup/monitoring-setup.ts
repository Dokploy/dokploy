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
import type { CreateServiceOptions } from "dockerode";
import { IS_CLOUD } from "../constants";
import { getDokployImageTag } from "../services/settings";
import { pullImage, pullRemoteImage } from "../utils/docker/utils";
import { getRemoteDocker } from "../utils/servers/remote-docker";

const SERVICE_NAME = "dokploy-agent";

const getAgentImage = () => {
	if (
		(getDokployImageTag() !== "latest" ||
			process.env.NODE_ENV === "development") &&
		!IS_CLOUD
	) {
		return "dokploy/agent:canary";
	}
	return "dokploy/agent:latest";
};

const getAgentServiceSpec = (config: AgentConfig): CreateServiceOptions => ({
	Name: SERVICE_NAME,
	TaskTemplate: {
		ContainerSpec: {
			Image: getAgentImage(),
			Hostname: "{{.Node.Hostname}}",
			Env: [
				`DOKPLOY_URL=${config.url}`,
				`TOKEN=${config.token}`,
				`INTERVAL=${config.interval}`,
				`HEADERS=${config.headers}`,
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
			],
		},
		Networks: [{ Target: "host" }],
		Placement: {
			Constraints: ["node.role==manager"],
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

// In development the panel runs on the host machine, which agents on Docker
// Desktop (local or a test server container) can't reach through the public IP.
// An explicitly configured URL is kept so real remote servers still report.
const withDevUrl = (config: AgentConfig): AgentConfig =>
	process.env.NODE_ENV === "development" && !config.url
		? {
				...config,
				url: `http://host.docker.internal:${process.env.PORT ?? 3000}/api/agent/metrics`,
			}
		: config;

export const setupMonitoring = async (serverId: string) => {
	const server = await findServerById(serverId);
	const docker = await getRemoteDocker(serverId);

	await pullAgentImage(docker, () =>
		pullRemoteImage(getAgentImage(), serverId),
	);
	await deployAgentService(
		docker,
		getAgentServiceSpec(withDevUrl(server.agentConfig)),
	);
};

export const setupWebMonitoring = async () => {
	const settings = await getWebServerSettings();
	if (!settings) {
		throw new Error("Web server settings not found");
	}
	const docker = await getRemoteDocker();

	await pullAgentImage(docker, () => pullImage(getAgentImage()));
	await deployAgentService(
		docker,
		getAgentServiceSpec(withDevUrl(settings.agentConfig)),
	);
};

const generateToken = () => {
	const array = new Uint8Array(64);
	crypto.getRandomValues(array);
	return Array.from(array, (byte) => byte.toString(16).padStart(2, "0")).join(
		"",
	);
};

const withDefaults = async (config: AgentConfig): Promise<AgentConfig> => ({
	...config,
	url: config.url || `${await getDokployUrl()}/api/agent/metrics`,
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
			agentConfig: await withDefaults({ ...server.agentConfig, ...settings }),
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
