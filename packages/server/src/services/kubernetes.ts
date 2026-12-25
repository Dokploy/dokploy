import { db } from "@dokploy/server/db";
import {
	type apiCreateKubernetes,
	type apiSaveKubernetesDomain,
	buildAppName,
	deployments,
	kubernetes,
	kubernetesDomain,
} from "@dokploy/server/db/schema";
import { getBuilderCommand } from "@dokploy/server/utils/builders";
import {
	getRegistryCommands,
	getRegistryTag,
} from "@dokploy/server/utils/cluster/upload";
import { removeDirectoryCode } from "@dokploy/server/utils/filesystem/directory";
import {
	applyKubernetesDomains,
	deployToKubernetes,
	getKubernetesError,
	removeFromKubernetes,
} from "@dokploy/server/utils/kubernetes";
import { sendBuildErrorNotifications } from "@dokploy/server/utils/notifications/build-error";
import { getBuildErrorMessage } from "@dokploy/server/utils/notifications/build-error-message";
import { sendBuildSuccessNotifications } from "@dokploy/server/utils/notifications/build-success";
import {
	execAsync,
	execAsyncRemote,
} from "@dokploy/server/utils/process/execAsync";
import { getGitCommitInfo } from "@dokploy/server/utils/providers/git";
import { withResolvedVaultRefs } from "@dokploy/server/utils/vault";
import { TRPCError } from "@trpc/server";
import { and, eq, ne } from "drizzle-orm";
import { quote } from "shell-quote";
import type { z } from "zod";
import { getDokployUrl } from "./admin";
import { getCloneCommand } from "./application";
import {
	clearOldDeployments,
	createDeploymentKubernetes,
	updateDeployment,
	updateDeploymentStatus,
	writeDeploymentErrorLog,
} from "./deployment";
import { validUniqueServerAppName } from "./project";
import { findRegistryByIdWithCredentials } from "./registry";

export type Kubernetes = typeof kubernetes.$inferSelect;
export type KubernetesNested = Awaited<ReturnType<typeof findKubernetesById>>;

export const createKubernetes = async (
	input: z.infer<typeof apiCreateKubernetes>,
) => {
	const appName = buildAppName("kubernetes", input.appName);
	if (!(await validUniqueServerAppName(appName))) {
		throw new TRPCError({
			code: "CONFLICT",
			message: "Service with this 'AppName' already exists",
		});
	}
	const [service] = await db
		.insert(kubernetes)
		.values({ ...input, appName })
		.returning();
	return service!;
};

export const findKubernetesById = async (kubernetesId: string) => {
	const service = await db.query.kubernetes.findFirst({
		where: eq(kubernetes.kubernetesId, kubernetesId),
		with: {
			environment: { with: { project: true } },
			cluster: { columns: { name: true } },
			domains: { orderBy: (domain, { asc }) => asc(domain.createdAt) },
			server: { columns: { name: true } },
			registry: { columns: { password: false } },
			github: { columns: { gitProviderId: true } },
			gitlab: { columns: { gitProviderId: true } },
			bitbucket: { columns: { gitProviderId: true } },
			gitea: { columns: { gitProviderId: true } },
			azureDevops: { columns: { gitProviderId: true } },
		},
	});
	if (!service) {
		throw new TRPCError({ code: "NOT_FOUND", message: "Service not found" });
	}
	return service;
};

export const duplicateKubernetes = async (
	kubernetesId: string,
	environmentId: string,
	nameSuffix: string,
) => {
	const {
		kubernetesId: _,
		refreshToken,
		createdAt,
		applicationStatus,
		...service
	} = await findKubernetesById(kubernetesId);
	return createKubernetes({
		...service,
		name: `${service.name}${nameSuffix}`,
		appName: service.appName.substring(0, service.appName.lastIndexOf("-")),
		environmentId,
	});
};

export const updateKubernetes = async (
	kubernetesId: string,
	data: Partial<Kubernetes>,
) => {
	await db
		.update(kubernetes)
		.set(data)
		.where(eq(kubernetes.kubernetesId, kubernetesId));
};

const getImage = async (service: KubernetesNested, tag: string) => {
	const { appName, sourceType, dockerImage, username, password } = service;
	if (sourceType === "docker") {
		if (!dockerImage) throw new Error("Set a Docker image in Source");
		return {
			image: dockerImage,
			authConfig:
				username && password
					? { username, password, serveraddress: service.registryUrl || "" }
					: undefined,
			command: 'echo "Deploying to Kubernetes";',
		};
	}
	if (!service.registryId) {
		throw new Error(
			"Kubernetes pulls the built image from a registry. Select one in Build.",
		);
	}
	const registry = await findRegistryByIdWithCredentials(service.registryId);
	// Pods can be recreated at any time, so each deployment needs its own tag.
	const image = getRegistryTag(registry, `${appName}:${tag}`);
	return {
		image,
		authConfig: {
			username: registry.username,
			password: registry.password,
			serveraddress: registry.registryUrl,
		},
		command: `${getBuilderCommand(service)}
${getRegistryCommands(registry, `${appName}:latest`, image)}
docker rmi ${quote([image])};`,
	};
};

export const deployKubernetes = async ({
	kubernetesId,
	titleLog,
	descriptionLog,
	pullCode,
}: {
	kubernetesId: string;
	titleLog: string;
	descriptionLog: string;
	pullCode: boolean;
}) => {
	const service = await findKubernetesById(kubernetesId);
	const { environment, serverId, sourceType } = service;
	const { project } = environment;
	const deployment = await createDeploymentKubernetes(service, {
		title: titleLog,
		description: descriptionLog,
	});
	const notification = {
		projectName: project.name,
		applicationName: service.name,
		applicationType: "kubernetes",
		buildLink: `${await getDokployUrl()}/project/${project.projectId}?environmentId=${environment.environmentId}&service=${kubernetesId}&tab=deployments`,
		organizationId: project.organizationId,
		projectId: project.projectId,
	};

	try {
		const resolved = await withResolvedVaultRefs(service);
		const { image, authConfig, command } = await getImage(
			resolved,
			`deploy-${deployment.deploymentId}`,
		);
		const cloneCommand = pullCode ? await getCloneCommand(service) : "";
		const commandWithLog = `(set -e;${cloneCommand}${command}) >> ${deployment.logPath} 2>&1`;
		if (serverId) {
			await execAsyncRemote(serverId, commandWithLog);
		} else {
			await execAsync(commandWithLog);
		}

		const stillExists = await db.query.kubernetes.findFirst({
			columns: { kubernetesId: true },
			where: eq(kubernetes.kubernetesId, kubernetesId),
		});
		if (!stillExists) return;

		await deployToKubernetes(resolved, image, authConfig);
		await updateDeploymentStatus(deployment.deploymentId, "done");
		await updateKubernetes(kubernetesId, { applicationStatus: "done" });
		await sendBuildSuccessNotifications({
			...notification,
			domains: [],
			environmentName: environment.name,
		});
	} catch (error) {
		const errorMessage = await getBuildErrorMessage(
			error,
			deployment.logPath,
			serverId,
		);
		await writeDeploymentErrorLog(deployment, serverId, error);
		await updateDeploymentStatus(deployment.deploymentId, "error");
		await updateKubernetes(kubernetesId, { applicationStatus: "error" });
		await sendBuildErrorNotifications({ ...notification, errorMessage });
		throw error;
	} finally {
		if (pullCode && sourceType !== "docker") {
			const commit = await getGitCommitInfo({
				appName: service.appName,
				type: "application",
				serverId,
			});
			if (commit) {
				await updateDeployment(deployment.deploymentId, {
					title: commit.message,
					description: `Commit: ${commit.hash}`,
				});
			}
		}
	}
};

const applyDomains = (
	service: KubernetesNested,
	domains: Parameters<typeof applyKubernetesDomains>[1],
) =>
	applyKubernetesDomains(service, domains).catch((error) => {
		throw new TRPCError({
			code: "BAD_REQUEST",
			message: `The cluster rejected the change: ${getKubernetesError(error)}`,
		});
	});

export const saveKubernetesDomain = async (
	service: KubernetesNested,
	{ kubernetesDomainId, ...values }: z.infer<typeof apiSaveKubernetesDomain>,
) => {
	const others = service.domains.filter(
		(domain) => domain.kubernetesDomainId !== kubernetesDomainId,
	);
	if (kubernetesDomainId && others.length === service.domains.length) {
		throw new TRPCError({ code: "NOT_FOUND", message: "Domain not found" });
	}
	const [taken] = await db
		.select({ name: kubernetes.name })
		.from(kubernetesDomain)
		.innerJoin(
			kubernetes,
			eq(kubernetes.kubernetesId, kubernetesDomain.kubernetesId),
		)
		.where(
			and(
				eq(kubernetes.kubernetesClusterId, service.kubernetesClusterId),
				eq(kubernetesDomain.host, values.host),
				eq(kubernetesDomain.path, values.path),
				kubernetesDomainId
					? ne(kubernetesDomain.kubernetesDomainId, kubernetesDomainId)
					: undefined,
			),
		);
	if (taken) {
		throw new TRPCError({
			code: "CONFLICT",
			message: `${values.host}${values.path} is already used by "${taken.name}"`,
		});
	}

	await applyDomains(service, [...others, values]);
	if (kubernetesDomainId) {
		await db
			.update(kubernetesDomain)
			.set(values)
			.where(eq(kubernetesDomain.kubernetesDomainId, kubernetesDomainId));
	} else {
		await db.insert(kubernetesDomain).values(values);
	}
};

export const removeKubernetesDomain = async (
	service: KubernetesNested,
	kubernetesDomainId: string,
) => {
	await applyDomains(
		service,
		service.domains.filter(
			(domain) => domain.kubernetesDomainId !== kubernetesDomainId,
		),
	);
	await db
		.delete(kubernetesDomain)
		.where(eq(kubernetesDomain.kubernetesDomainId, kubernetesDomainId));
};

export const cancelKubernetesDeployments = async (kubernetesId: string) => {
	await db
		.update(deployments)
		.set({ status: "cancelled", finishedAt: new Date().toISOString() })
		.where(
			and(
				eq(deployments.kubernetesId, kubernetesId),
				eq(deployments.status, "running"),
			),
		);
	await updateKubernetes(kubernetesId, { applicationStatus: "idle" });
};

export const removeKubernetes = async (service: KubernetesNested) => {
	await db
		.delete(kubernetes)
		.where(eq(kubernetes.kubernetesId, service.kubernetesId));
	const cleanups = await Promise.allSettled([
		removeFromKubernetes(service),
		removeDirectoryCode(service.appName, service.serverId),
		clearOldDeployments(service.appName, service.serverId),
	]);
	for (const cleanup of cleanups) {
		if (cleanup.status === "rejected") {
			console.error(`Error removing ${service.appName}`, cleanup.reason);
		}
	}
};
