import {
	BUILD_TOKEN_REGEX,
	isSafeBuildPath,
} from "@dokploy/server/db/schema/utils";
import { resolveServiceNetworks } from "@dokploy/server/services/network";
import { findRegistryByIdWithCredentials } from "@dokploy/server/services/registry";
import { findReplicaSettings } from "@dokploy/server/services/scaling/replicas";
import type { InferResultType } from "@dokploy/server/types/with";
import type { CreateServiceOptions } from "dockerode";
import { getRegistryTag, uploadImageRemoteCommand } from "../cluster/upload";
import { canRunBlueGreen, rolloutBlueGreen } from "../docker/blue-green";
import { buildDokployLabels } from "../docker/dokploy-labels";
import { withDefaultEndpointMode } from "../docker/endpoint-mode";
import {
	createOrUpdateSwarmService,
	type ServiceInspectInfo,
} from "../docker/swarm-service";
import {
	getSwarmServiceUpdateTimeoutMs,
	waitForSwarmServiceUpdate,
} from "../docker/swarm-update";
import {
	calculateResources,
	generateBindMounts,
	generateConfigContainer,
	generateFileMounts,
	generateServiceMode,
	generateShmMount,
	generateVolumeMounts,
	prepareEnvironmentVariables,
} from "../docker/utils";
import { sleep } from "../process/execAsync";
import { getRemoteDocker } from "../servers/remote-docker";
import { ensureApplicationTransport } from "../traefik/vip-transport";
import { withResolvedVaultRefs } from "../vault";
import { getDockerCommand } from "./docker-file";
import { getHerokuCommand } from "./heroku";
import { getNixpacksCommand } from "./nixpacks";
import { getPaketoCommand } from "./paketo";
import { getRailpackCommand } from "./railpack";
import { getStaticCommand } from "./static";

// NIXPACKS codeDirectory = where is the path of the code directory
// HEROKU codeDirectory = where is the path of the code directory
// PAKETO codeDirectory = where is the path of the code directory
// DOCKERFILE codeDirectory = where is the exact path of the (Dockerfile)
export type ApplicationNested = InferResultType<
	"applications",
	{
		mounts: true;
		security: true;
		redirects: true;
		ports: true;
		registry: { columns: { password: false } };
		buildRegistry: { columns: { password: false } };
		rollbackRegistry: { columns: { password: false } };
		deployments: true;
		environment: { with: { project: true } };
	}
>;

const assertSafeBuildFields = (application: ApplicationNested) => {
	const paths = {
		buildPath: application.buildPath,
		gitlabBuildPath: application.gitlabBuildPath,
		giteaBuildPath: application.giteaBuildPath,
		bitbucketBuildPath: application.bitbucketBuildPath,
		customGitBuildPath: application.customGitBuildPath,
		dropBuildPath: application.dropBuildPath,
		dockerfile: application.dockerfile,
		dockerContextPath: application.dockerContextPath,
		publishDirectory: application.publishDirectory,
	};
	const tokens = {
		dockerBuildStage: application.dockerBuildStage,
		railpackVersion: application.railpackVersion,
		herokuVersion: application.herokuVersion,
	};
	const invalid = [
		...Object.entries(paths).filter(([, v]) => v && !isSafeBuildPath(v)),
		...Object.entries(tokens).filter(
			([, v]) => v && !BUILD_TOKEN_REGEX.test(v),
		),
	].map(([field]) => field);
	if (invalid.length > 0) {
		throw new Error(
			`Invalid build settings (${invalid.join(", ")}). Update them and deploy again.`,
		);
	}
};

export const getBuildCommand = async (rawApplication: ApplicationNested) => {
	const application = await withResolvedVaultRefs(rawApplication);
	let command = "";

	if (application.sourceType !== "docker") {
		assertSafeBuildFields(application);
		const { buildType } = application;
		switch (buildType) {
			case "nixpacks":
				command = getNixpacksCommand(application);
				break;
			case "heroku_buildpacks":
				command = getHerokuCommand(application);
				break;
			case "paketo_buildpacks":
				command = getPaketoCommand(application);
				break;
			case "static":
				command = getStaticCommand(application);
				break;
			case "dockerfile":
				command = getDockerCommand(application);
				break;
			case "railpack":
				command = getRailpackCommand(application);
				break;
		}
	}

	if (
		application.registry ||
		application.buildRegistry ||
		application.rollbackRegistry
	) {
		command += await uploadImageRemoteCommand(application);
	}

	return command;
};

export const mechanizeDockerContainer = async (
	rawApplication: ApplicationNested,
	withServiceMutation?: (
		mutate: () => Promise<true>,
	) => Promise<true | undefined>,
) => {
	const application = await withResolvedVaultRefs(rawApplication);
	const {
		appName,
		env,
		mounts,
		cpuLimit,
		memoryLimit,
		memoryReservation,
		cpuReservation,
		shmSize,
		command,
		args,
		ports,
	} = application;

	const resources = calculateResources({
		memoryLimit,
		memoryReservation,
		cpuLimit,
		cpuReservation,
	});

	const volumesMount = generateVolumeMounts(mounts);

	const resolvedNetworks = await resolveServiceNetworks(application);

	const {
		HealthCheck,
		RestartPolicy,
		Placement,
		Labels,
		RollbackConfig,
		UpdateConfig,
		StopGracePeriod,
		EndpointSpec,
		Ulimits,
		LogDriver,
	} = generateConfigContainer(application);
	const resolveMode = async () =>
		generateServiceMode(
			(await findReplicaSettings(application.applicationId)) ?? application,
		);
	const Mode = await resolveMode();

	const bindsMount = generateBindMounts(mounts);
	const filesMount = generateFileMounts(appName, application);
	const envVariables = prepareEnvironmentVariables(
		env,
		application.environment.project.env,
		application.environment.env,
	);

	const image = await getImageName(application);
	const authConfig = await getAuthConfig(application);
	const docker = await getRemoteDocker(application.serverId);

	const settings: CreateServiceOptions = {
		authconfig: authConfig,
		Name: appName,
		TaskTemplate: {
			ContainerSpec: {
				HealthCheck,
				Image: image,
				Env: envVariables,
				Mounts: [
					...volumesMount,
					...bindsMount,
					...filesMount,
					...generateShmMount(shmSize, [
						...volumesMount,
						...bindsMount,
						...filesMount,
					]),
				],
				...(StopGracePeriod !== null &&
					StopGracePeriod !== undefined && { StopGracePeriod }),
				...(command && {
					Command: command.split(" "),
				}),
				...(args &&
					args.length > 0 && {
						Args: args,
					}),
				...(Ulimits && { Ulimits }),
				Labels: {
					...Labels,
					...buildDokployLabels({
						organizationId: application.environment.project.organizationId,
						projectId: application.environment.projectId,
						projectName: application.environment.project.name,
						environmentId: application.environmentId,
						environmentName: application.environment.name,
						applicationId: application.applicationId,
						applicationName: application.name,
					}),
				},
			},
			...(LogDriver && { LogDriver }),
			Networks: resolvedNetworks,
			RestartPolicy,
			Placement,
			Resources: {
				...resources,
			},
		},
		Mode,
		RollbackConfig,
		EndpointSpec: withDefaultEndpointMode(
			EndpointSpec
				? EndpointSpec
				: {
						Ports: ports.map((port) => ({
							PublishMode: port.publishMode,
							Protocol: port.protocol,
							TargetPort: port.targetPort,
							PublishedPort: port.publishedPort,
						})),
					},
		),
		UpdateConfig,
	};

	const run = {
		inspect: null as ServiceInspectInfo | null,
		forceUpdate: 0,
		hadRunningTasks: false,
	};
	const updateService = () =>
		createOrUpdateSwarmService({
			docker,
			serviceName: appName,
			create: () =>
				authConfig
					? docker.createService(authConfig, settings)
					: docker.createService(settings),
			update: async (service, inspect) => {
				run.inspect = inspect;
				run.forceUpdate = Number(inspect.Spec?.TaskTemplate?.ForceUpdate ?? 0) + 1;
				run.hadRunningTasks = await docker
					.listTasks({
						filters: JSON.stringify({
							service: [appName],
							"desired-state": ["running"],
						}),
					})
					.then((tasks) => tasks.length > 0)
					.catch(() => true);
				return service.update({
					version: Number(inspect.Version.Index),
					...settings,
					Mode: await resolveMode(),
					// Dokploy sets no service-level labels of its own. A service update
					// replaces the whole spec, so labels added outside Dokploy (e.g.
					// traefik.* for the Swarm provider) are dropped unless carried over.
					Labels: inspect.Spec?.Labels ?? {},
					TaskTemplate: {
						...settings.TaskTemplate,
						ForceUpdate: run.forceUpdate,
					},
				});
			},
		});

	const mutateService = async () => {
		const existing = application.blueGreenEnabled
			? await docker
					.getService(appName)
					.inspect()
					.catch(() => null)
			: null;
		if (canRunBlueGreen({ existing, settings })) {
			await rolloutBlueGreen({
				docker,
				serverId: application.serverId,
				appName,
				settings,
				updateService,
			});
		} else {
			await updateService();
		}
		return true as const;
	};
	const applied = withServiceMutation
		? await withServiceMutation(mutateService)
		: await mutateService();
	if (!applied) return false as const;

	await ensureApplicationTransport(appName, application.serverId).catch(
		(error) =>
			console.error(
				`Could not update the Traefik transport of ${appName}:`,
				error,
			),
	);

	// Swarm only reports a task it can't place (e.g. insufficient resources) on the task itself.
	const deadline = Date.now() + 3000;
	while (Date.now() < deadline) {
		const tasks = await docker.listTasks({
			filters: JSON.stringify({
				service: [appName],
				"desired-state": ["running"],
			}),
		});
		const newTasks = tasks.filter(
			(task) => (task.Spec?.ForceUpdate ?? 0) === run.forceUpdate,
		);
		const unscheduled = newTasks.find(
			(task) => task.Status?.State === "pending" && task.Status?.Err,
		);
		if (unscheduled) {
			throw new Error(
				`Swarm could not start the new version: ${unscheduled.Status.Err}. Lower the memory/CPU reservation or free resources on the server.`,
			);
		}
		const scheduled =
			newTasks.length > 0 &&
			newTasks.every(
				(task) => !["new", "allocated", "pending"].includes(task.Status?.State),
			);
		if (scheduled) break;
		await sleep(300);
	}

	const { inspect } = run;
	if (
		!inspect ||
		!run.hadRunningTasks ||
		settings.Mode?.ReplicatedJob ||
		settings.Mode?.GlobalJob
	) {
		return;
	}

	await waitForSwarmServiceUpdate(docker, docker.getService(appName), {
		expectedForceUpdate: run.forceUpdate,
		previousVersion: Number(inspect.Version.Index),
		timeoutMs: getSwarmServiceUpdateTimeoutMs({
			replicas:
				settings.Mode?.Replicated?.Replicas ??
				inspect.ServiceStatus?.DesiredTasks ??
				1,
			rollbackConfig: settings.RollbackConfig,
			updateConfig: settings.UpdateConfig,
		}),
	});
};

const getImageName = async (application: ApplicationNested) => {
	const { appName, sourceType, dockerImage, registry, buildRegistry } =
		application;
	const imageName = `${appName}:latest`;
	if (sourceType === "docker") {
		return dockerImage || "ERROR-NO-IMAGE-PROVIDED";
	}

	if (registry) {
		const r = await findRegistryByIdWithCredentials(registry.registryId);
		return getRegistryTag(r, imageName);
	}
	if (buildRegistry) {
		const r = await findRegistryByIdWithCredentials(buildRegistry.registryId);
		return getRegistryTag(r, imageName);
	}

	return imageName;
};

export const getAuthConfig = async (application: ApplicationNested) => {
	const {
		registry,
		buildRegistry,
		username,
		password,
		sourceType,
		registryUrl,
	} = application;

	if (sourceType === "docker") {
		if (username && password) {
			return { password, username, serveraddress: registryUrl || "" };
		}
	} else if (registry) {
		const r = await findRegistryByIdWithCredentials(registry.registryId);
		return {
			password: r.password,
			username: r.username,
			serveraddress: r.registryUrl,
		};
	} else if (buildRegistry) {
		const r = await findRegistryByIdWithCredentials(buildRegistry.registryId);
		return {
			password: r.password,
			username: r.username,
			serveraddress: r.registryUrl,
		};
	}

	return undefined;
};
