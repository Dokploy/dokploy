import {
	chmodSync,
	chownSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	realpathSync,
	renameSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import type {
	Container,
	ContainerCreateOptions,
	CreateServiceOptions,
} from "dockerode";
import {
	type Document,
	isMap,
	isNode,
	isScalar,
	type Node,
	parseDocument,
	stringify,
	visit,
} from "yaml";
import { paths } from "../constants";
import { sleep } from "../utils/process/execAsync";
import { getRemoteDocker } from "../utils/servers/remote-docker";
import type { FileConfig } from "../utils/traefik/file-types";
import type { MainTraefikConfig } from "../utils/traefik/types";

export const TRAEFIK_SSL_PORT =
	Number.parseInt(process.env.TRAEFIK_SSL_PORT!, 10) || 443;
export const TRAEFIK_PORT =
	Number.parseInt(process.env.TRAEFIK_PORT!, 10) || 80;
export const TRAEFIK_HTTP3_PORT =
	Number.parseInt(process.env.TRAEFIK_HTTP3_PORT!, 10) || 443;
export const TRAEFIK_VERSION = process.env.TRAEFIK_VERSION || "3.8.0";

export interface TraefikOptions {
	env?: string[];
	serverId?: string;
	additionalPorts?: {
		targetPort: number;
		publishedPort: number;
		protocol?: string;
	}[];
}

// Overlapping recreates and restores of one server would remove each other's containers.
const recreateQueue = new Map<string, Promise<void>>();

export const initializeStandaloneTraefik = (options: TraefikOptions = {}) =>
	runQueued(options.serverId, () => recreateStandaloneTraefik(options));

const runQueued = (serverId: string | undefined, task: () => Promise<void>) => {
	const key = serverId ?? "local";
	const run = (recreateQueue.get(key) ?? Promise.resolve()).then(task);
	// So a hung Docker call can't block later recreates.
	const settled = Promise.race([run.catch(() => {}), sleep(5 * 60_000)]).then(
		() => {},
	);
	recreateQueue.set(key, settled);
	void settled.then(() => {
		if (recreateQueue.get(key) === settled) {
			recreateQueue.delete(key);
		}
	});
	return run;
};

const recreateStandaloneTraefik = async ({
	env,
	serverId,
	additionalPorts = [],
}: TraefikOptions) => {
	const { MAIN_TRAEFIK_PATH, DYNAMIC_TRAEFIK_PATH } = paths(!!serverId);
	const imageName = `traefik:v${TRAEFIK_VERSION}`;
	const containerName = "dokploy-traefik";

	const exposedPorts: Record<string, {}> = {
		[`${TRAEFIK_PORT}/tcp`]: {},
		[`${TRAEFIK_SSL_PORT}/tcp`]: {},
		[`${TRAEFIK_HTTP3_PORT}/udp`]: {},
	};

	const portBindings: Record<string, Array<{ HostPort: string }>> = {
		[`${TRAEFIK_PORT}/tcp`]: [{ HostPort: TRAEFIK_PORT.toString() }],
		[`${TRAEFIK_SSL_PORT}/tcp`]: [{ HostPort: TRAEFIK_SSL_PORT.toString() }],
		[`${TRAEFIK_HTTP3_PORT}/udp`]: [
			{ HostPort: TRAEFIK_HTTP3_PORT.toString() },
		],
	};

	const enableDashboard = additionalPorts.some(
		(port) => port.targetPort === 8080,
	);

	if (enableDashboard) {
		exposedPorts["8080/tcp"] = {};
		portBindings["8080/tcp"] = [{ HostPort: "8080" }];
	}

	for (const port of additionalPorts) {
		const portKey = `${port.targetPort}/${port.protocol ?? "tcp"}`;
		exposedPorts[portKey] = {};
		portBindings[portKey] = [{ HostPort: port.publishedPort.toString() }];
	}

	const settings: ContainerCreateOptions = {
		name: NEXT_TRAEFIK_CONTAINER,
		Image: imageName,
		NetworkingConfig: {
			EndpointsConfig: {
				"dokploy-network": {},
			},
		},
		ExposedPorts: exposedPorts,
		HostConfig: {
			RestartPolicy: {
				Name: "always",
			},
			Binds: [
				`${MAIN_TRAEFIK_PATH}/traefik.yml:/etc/traefik/traefik.yml`,
				`${DYNAMIC_TRAEFIK_PATH}:/etc/dokploy/traefik/dynamic`,
				"/var/run/docker.sock:/var/run/docker.sock",
			],
			PortBindings: portBindings,
		},
		Env: env,
	};

	const docker = await getRemoteDocker(serverId);
	await restoreBackupTraefik(serverId);
	await ensureTraefikImage(serverId);

	// Kept until the new container stays up, so it can be restored on failure.
	const currentInfo = await docker
		.getContainer(containerName)
		.inspect()
		.catch(() => null);
	const current = currentInfo ? docker.getContainer(currentInfo.Id) : null;
	const otherNetworks = Object.entries(
		currentInfo?.NetworkSettings?.Networks ?? {},
	).filter(([name]) => name !== "dokploy-network");

	let created: Container | undefined;
	let movedAside = false;
	try {
		// Created first so an interrupted update can be detected.
		created = await docker.createContainer(settings);
		for (const [, endpoint] of otherNetworks) {
			await docker.getNetwork(endpoint.NetworkID).connect({
				Container: created.id,
				EndpointConfig: { Aliases: endpoint.Aliases },
			});
		}
		if (current) {
			await docker
				.getContainer(PREVIOUS_TRAEFIK_CONTAINER)
				.remove({ force: true })
				.catch(() => {});
			await current.stop().catch(() => {});
			await current.rename({ name: PREVIOUS_TRAEFIK_CONTAINER });
			movedAside = true;
			await sleep(5000);
		}
		await created.rename({ name: containerName });
		await created.start();
		await waitUntilStable(created);
	} catch (error) {
		if (!current) {
			await created?.remove({ force: true }).catch(() => {});
			console.log("Traefik Not Found: Starting ", error);
			return;
		}
		if (!movedAside) {
			const now = await current.inspect().catch(() => null);
			if (currentInfo?.State.Running && !now?.State.Running) {
				await current.start();
			}
			await created?.remove({ force: true }).catch(() => {});
			throw error;
		}
		await created?.remove({ force: true }).catch(() => {});
		const reason = error instanceof Error ? error.message : String(error);
		try {
			await current.rename({ name: containerName });
			if (currentInfo?.State.Running) {
				await current.start();
			}
		} catch (restoreError) {
			throw new Error(
				`${reason}. Restoring the previous Traefik also failed: ${restoreError instanceof Error ? restoreError.message : restoreError}`,
			);
		}
		throw new Error(`${reason}. The previous Traefik was restored.`);
	}

	await current?.remove({ force: true }).catch(() => {});
	console.log("Traefik Started ✅");
};

const NEXT_TRAEFIK_CONTAINER = "dokploy-traefik-next";
const PREVIOUS_TRAEFIK_CONTAINER = "dokploy-traefik-previous";

// Undoes an update interrupted by a Dokploy restart.
const restoreBackupTraefik = async (serverId?: string) => {
	const docker = await getRemoteDocker(serverId);
	const inspect = (name: string) =>
		docker
			.getContainer(name)
			.inspect()
			.catch(() => null);
	const nextInfo = await inspect(NEXT_TRAEFIK_CONTAINER);
	const backupInfo = await inspect(PREVIOUS_TRAEFIK_CONTAINER);
	if (!nextInfo && !backupInfo) {
		return;
	}
	let currentInfo = await inspect("dokploy-traefik");
	if (currentInfo?.State.Status === "created" && backupInfo) {
		await docker.getContainer(currentInfo.Id).remove({ force: true });
		currentInfo = null;
	}
	if (currentInfo) {
		if (nextInfo && !currentInfo.State.Running) {
			await docker.getContainer(currentInfo.Id).start();
		}
	} else if (backupInfo) {
		const backup = docker.getContainer(backupInfo.Id);
		if (backupInfo.State.Running) {
			await backup.stop().catch(() => {});
		}
		try {
			await backup.rename({ name: "dokploy-traefik" });
		} finally {
			await backup.start();
		}
		console.log("Restored Traefik left behind by an interrupted recreate");
	}
	if (nextInfo) {
		await docker.getContainer(nextInfo.Id).remove({ force: true });
	}
};

// docker.pull resolves before the download ends and reports errors in the stream.
export const ensureTraefikImage = async (serverId?: string) => {
	const imageName = `traefik:v${TRAEFIK_VERSION}`;
	const docker = await getRemoteDocker(serverId);
	const image = docker.getImage(imageName);
	if (
		await image.inspect().then(
			() => true,
			() => false,
		)
	) {
		return;
	}
	const stream = await docker.pull(imageName);
	await new Promise<void>((resolve, reject) => {
		docker.modem.followProgress(
			stream,
			(error: Error | null, events: { error?: string }[] = []) => {
				const failed = events.find((event) => event.error);
				if (error || failed) {
					reject(error ?? new Error(failed?.error));
				} else {
					resolve();
				}
			},
		);
	});
	await image.inspect();
};

// restart: always hides a container that exits on start.
const waitUntilStable = async (container: Container) => {
	await sleep(3000);
	const first = await container.inspect();
	await sleep(2000);
	const second = await container.inspect();
	if (
		second.State.Running &&
		second.State.StartedAt === first.State.StartedAt
	) {
		return;
	}
	const logs = await container
		.logs({ stdout: true, stderr: true, tail: 5 })
		.catch(() => null);
	const lastLine = logs ? lastLogLine(logs) : "";
	throw new Error(
		`The new Traefik container stopped right after starting${lastLine ? `: ${lastLine}` : ""}`,
	);
};

const ANSI_COLOR = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, "g");

// Non-TTY container logs come in frames with an 8-byte header.
export const lastLogLine = (logs: Buffer) => {
	let text = "";
	for (let offset = 0; offset + 8 <= logs.length; ) {
		const size = logs.readUInt32BE(offset + 4);
		text += logs.subarray(offset + 8, offset + 8 + size).toString();
		offset += 8 + size;
	}
	const lines = text.replace(ANSI_COLOR, "").trim().split("\n");
	return (lines.at(-1) ?? "").trim().slice(0, 300);
};

export const initializeTraefikService = async ({
	env,
	additionalPorts = [],
	serverId,
}: TraefikOptions) => {
	const { MAIN_TRAEFIK_PATH, DYNAMIC_TRAEFIK_PATH } = paths(!!serverId);
	const imageName = `traefik:v${TRAEFIK_VERSION}`;
	const appName = "dokploy-traefik";

	const settings: CreateServiceOptions = {
		Name: appName,
		TaskTemplate: {
			ContainerSpec: {
				Image: imageName,
				Env: env,
				Mounts: [
					{
						Type: "bind",
						Source: `${MAIN_TRAEFIK_PATH}/traefik.yml`,
						Target: "/etc/traefik/traefik.yml",
					},
					{
						Type: "bind",
						Source: DYNAMIC_TRAEFIK_PATH,
						Target: "/etc/dokploy/traefik/dynamic",
					},
					{
						Type: "bind",
						Source: "/var/run/docker.sock",
						Target: "/var/run/docker.sock",
					},
				],
			},
			Networks: [{ Target: "dokploy-network" }],
			Placement: {
				Constraints: ["node.role==manager"],
			},
		},
		Mode: {
			Replicated: {
				Replicas: 1,
			},
		},
		EndpointSpec: {
			Ports: [
				{
					TargetPort: 443,
					PublishedPort: TRAEFIK_SSL_PORT,
					PublishMode: "host",
					Protocol: "tcp",
				},
				{
					TargetPort: 443,
					PublishedPort: TRAEFIK_SSL_PORT,
					PublishMode: "host",
					Protocol: "udp",
				},
				{
					TargetPort: 80,
					PublishedPort: TRAEFIK_PORT,
					PublishMode: "host",
					Protocol: "tcp",
				},

				...additionalPorts.map((port) => ({
					TargetPort: port.targetPort,
					PublishedPort: port.publishedPort,
					Protocol: port.protocol as "tcp" | "udp" | "sctp" | undefined,
					PublishMode: "host" as const,
				})),
			],
		},
	};
	const docker = await getRemoteDocker(serverId);
	try {
		const service = docker.getService(appName);
		const inspect = await service.inspect();

		await service.update({
			version: Number.parseInt(inspect.Version.Index),
			...settings,
			TaskTemplate: {
				...settings.TaskTemplate,
				ForceUpdate: inspect.Spec.TaskTemplate.ForceUpdate + 1,
			},
		});
		console.log("Traefik Updated ✅");
	} catch {
		await docker.createService(settings);
		console.log("Traefik Started ✅");
	}
};

const LOCALHOST_ROUTER_NAME = "dokploy-router-app";
const LOCALHOST_ROUTER = {
	rule: "Host(`dokploy.docker.localhost`) && PathPrefix(`/`)",
	service: "dokploy-service-app",
	entryPoints: ["web"],
};

const MISINDENTED_PANEL_CONFIG =
	/^http:\r?\n {2}routers: \{\}\r?\n {2}services:\r?\n {4}dokploy-service-app:\r?\n {6}loadBalancer:\r?\n {8}servers:\r?\n(- url: http:\/\/dokploy:\d+)\r?\n {8}passHostHeader: true(?:\r?\n)?$/;

const replacePanelConfig = (
	file: string,
	target: string,
	originalContent: string,
	content: string,
) => {
	const original = statSync(target);
	const tempDir = mkdtempSync(
		path.join(path.dirname(target), ".dokploy-config-"),
	);
	const tempFile = path.join(tempDir, "dokploy.tmp");
	try {
		writeFileSync(tempFile, content, { mode: 0o600 });
		const temp = statSync(tempFile);
		if (temp.uid !== original.uid || temp.gid !== original.gid) {
			chownSync(tempFile, original.uid, original.gid);
		}
		chmodSync(tempFile, original.mode & 0o7777);
		if (
			realpathSync(file) !== target ||
			readFileSync(target, "utf8") !== originalContent
		) {
			throw new Error("The panel Traefik config changed during repair");
		}
		renameSync(tempFile, target);
	} finally {
		rmSync(tempDir, { recursive: true, force: true });
	}
};

const preserveRouterAliases = (config: Document, removed: Node) => {
	const anchors = new Set<Node>();
	visit(removed, {
		Value: (_, node) => {
			if (node.anchor) anchors.add(node);
		},
	});
	if (anchors.size === 0) return;

	visit(config, {
		Alias: (_, alias, parents) => {
			if (parents.includes(removed)) return;
			const target = alias.resolve(config);
			if (target && anchors.has(target)) {
				const replacement = config.createNode(target.toJS(config));
				replacement.comment = alias.comment;
				replacement.commentBefore = alias.commentBefore;
				return replacement;
			}
		},
	});
};

const repairPanelTraefikConfig = (configFilePath: string) => {
	try {
		const target = realpathSync(configFilePath);
		const original = readFileSync(target, "utf8");
		const corrected = original.replace(
			MISINDENTED_PANEL_CONFIG,
			(match, server: string) => match.replace(server, `          ${server}`),
		);
		const config = parseDocument(corrected);
		if (config.errors.length > 0) throw config.errors[0];

		const http = config.get("http");
		if (!isMap(http)) return;
		const routers = http.get("routers");
		if (routers == null || (isScalar(routers) && routers.value == null)) return;
		if (!isMap(routers)) {
			console.warn(
				`Expected http.routers to be a YAML map in ${configFilePath}`,
			);
			return;
		}

		const defaultRouter = routers.get(LOCALHOST_ROUTER_NAME);
		const hasDefault =
			isNode(defaultRouter) &&
			isDeepStrictEqual(defaultRouter.toJS(config), LOCALHOST_ROUTER);
		if (
			routers.items.length === 0 ||
			(hasDefault && routers.items.length === 1)
		) {
			preserveRouterAliases(config, routers);
			http.delete("routers");
		} else if (hasDefault) {
			preserveRouterAliases(config, defaultRouter);
			routers.delete(LOCALHOST_ROUTER_NAME);
		} else {
			return;
		}

		replacePanelConfig(configFilePath, target, original, config.toString());
		console.log(
			hasDefault
				? "Removed the default dokploy.docker.localhost router"
				: corrected !== original
					? "Repaired the misindented panel service and removed an empty routers map"
					: "Removed an empty routers map from dokploy.yml",
		);
	} catch (error) {
		console.error(
			`Could not repair the panel Traefik config at ${configFilePath}`,
			error,
		);
	}
};

export const createDefaultServerTraefikConfig = () => {
	const { DYNAMIC_TRAEFIK_PATH } = paths();
	const configFilePath = path.join(DYNAMIC_TRAEFIK_PATH, "dokploy.yml");
	const isProduction = process.env.NODE_ENV === "production";

	if (existsSync(configFilePath)) {
		if (isProduction) {
			repairPanelTraefikConfig(configFilePath);
		}
		return;
	}

	const appName = "dokploy";
	const serviceURLDefault = `http://${appName}:${process.env.PORT || 3000}`;
	const config: FileConfig = {
		http: {
			...(isProduction
				? {}
				: { routers: { [LOCALHOST_ROUTER_NAME]: { ...LOCALHOST_ROUTER } } }),
			services: {
				[`${appName}-service-app`]: {
					loadBalancer: {
						servers: [{ url: serviceURLDefault }],
						passHostHeader: true,
					},
				},
			},
		},
	};

	const yamlStr = stringify(config);
	mkdirSync(DYNAMIC_TRAEFIK_PATH, { recursive: true });
	writeFileSync(
		path.join(DYNAMIC_TRAEFIK_PATH, `${appName}.yml`),
		yamlStr,
		"utf8",
	);
};

export const getDefaultTraefikConfig = () => {
	const configObject: MainTraefikConfig = {
		global: {
			sendAnonymousUsage: false,
		},
		providers: {
			...(process.env.NODE_ENV === "development"
				? {
						docker: {
							defaultRule:
								"Host(`{{ trimPrefix `/` .Name }}.docker.localhost`)",
						},
					}
				: {
						swarm: {
							exposedByDefault: false,
							watch: true,
						},
						docker: {
							exposedByDefault: false,
							watch: true,
							network: "dokploy-network",
						},
					}),
			file: {
				directory: "/etc/dokploy/traefik/dynamic",
				watch: true,
			},
		},
		entryPoints: {
			web: {
				address: `:${TRAEFIK_PORT}`,
			},
			websecure: {
				address: `:${TRAEFIK_SSL_PORT}`,
				http3: {
					advertisedPort: TRAEFIK_HTTP3_PORT,
				},
				...(process.env.NODE_ENV === "production" && {
					http: {
						tls: {
							certResolver: "letsencrypt",
						},
					},
				}),
			},
		},
		api: {
			insecure: true,
		},
		...(process.env.NODE_ENV === "production" && {
			certificatesResolvers: {
				letsencrypt: {
					acme: {
						email: "test@localhost.com",
						storage: "/etc/dokploy/traefik/dynamic/acme.json",
						httpChallenge: {
							entryPoint: "web",
						},
					},
				},
			},
		}),
	};

	const yamlStr = stringify(configObject);

	return yamlStr;
};

export const getDefaultServerTraefikConfig = (withSwarmProvider = true) => {
	const configObject: MainTraefikConfig = {
		providers: {
			...(withSwarmProvider && {
				swarm: {
					exposedByDefault: false,
					watch: true,
				},
			}),
			docker: {
				exposedByDefault: false,
				watch: true,
				network: "dokploy-network",
			},
			file: {
				directory: "/etc/dokploy/traefik/dynamic",
				watch: true,
			},
		},
		entryPoints: {
			web: {
				address: `:${TRAEFIK_PORT}`,
			},
			websecure: {
				address: `:${TRAEFIK_SSL_PORT}`,
				http3: {
					advertisedPort: TRAEFIK_HTTP3_PORT,
				},
				http: {
					tls: {
						certResolver: "letsencrypt",
					},
				},
			},
		},
		api: {
			insecure: true,
		},
		certificatesResolvers: {
			letsencrypt: {
				acme: {
					email: "test@localhost.com",
					storage: "/etc/dokploy/traefik/dynamic/acme.json",
					httpChallenge: {
						entryPoint: "web",
					},
				},
			},
		},
	};

	const yamlStr = stringify(configObject);

	return yamlStr;
};

export const createDefaultTraefikConfig = () => {
	const { MAIN_TRAEFIK_PATH, DYNAMIC_TRAEFIK_PATH } = paths();
	const mainConfig = path.join(MAIN_TRAEFIK_PATH, "traefik.yml");
	const acmeJsonPath = path.join(DYNAMIC_TRAEFIK_PATH, "acme.json");

	if (existsSync(acmeJsonPath)) {
		chmodSync(acmeJsonPath, "600");
	}

	// Create the traefik directory first
	mkdirSync(MAIN_TRAEFIK_PATH, { recursive: true });

	// Check if traefik.yml exists and handle the case where it might be a directory
	if (existsSync(mainConfig)) {
		const stats = statSync(mainConfig);
		if (stats.isDirectory()) {
			// If traefik.yml is a directory, remove it
			console.log("Found traefik.yml as directory, removing it...");
			rmSync(mainConfig, { recursive: true, force: true });
		} else if (stats.isFile()) {
			console.log("Main config already exists");
			return;
		}
	}

	const yamlStr = getDefaultTraefikConfig();
	writeFileSync(mainConfig, yamlStr, "utf8");
	console.log("Traefik config created successfully");
};

export const getDefaultMiddlewares = () => {
	const defaultMiddlewares = {
		http: {
			middlewares: {
				"redirect-to-https": {
					redirectScheme: {
						scheme: "https",
						permanent: true,
					},
				},
			},
		},
	};
	const yamlStr = stringify(defaultMiddlewares);
	return yamlStr;
};
export const createDefaultMiddlewares = () => {
	const { DYNAMIC_TRAEFIK_PATH } = paths();
	const middlewaresPath = path.join(DYNAMIC_TRAEFIK_PATH, "middlewares.yml");
	if (existsSync(middlewaresPath)) {
		console.log("Default middlewares already exists");
		return;
	}
	const yamlStr = getDefaultMiddlewares();
	mkdirSync(DYNAMIC_TRAEFIK_PATH, { recursive: true });
	writeFileSync(middlewaresPath, yamlStr, "utf8");
};
