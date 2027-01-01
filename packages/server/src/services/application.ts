import { join } from "node:path";
import { paths } from "@dokploy/server/constants";
import { db } from "@dokploy/server/db";
import {
	type apiCreateApplication,
	applications,
	buildAppName,
} from "@dokploy/server/db/schema";
import {
	getBuildCommand,
	mechanizeDockerContainer,
} from "@dokploy/server/utils/builders";
import { mechanizePreviewDockerContainer } from "@dokploy/server/utils/builders/preview";
import { sendBuildErrorNotifications } from "@dokploy/server/utils/notifications/build-error";
import { getBuildErrorMessage } from "@dokploy/server/utils/notifications/build-error-message";
import { sendBuildSuccessNotifications } from "@dokploy/server/utils/notifications/build-success";
import {
	execAsync,
	execAsyncRemote,
} from "@dokploy/server/utils/process/execAsync";
import { cloneAzureDevopsRepository } from "@dokploy/server/utils/providers/azure-devops";
import { cloneBitbucketRepository } from "@dokploy/server/utils/providers/bitbucket";
import { buildRemoteDocker } from "@dokploy/server/utils/providers/docker";
import {
	cloneGitRepository,
	getGitCommitInfo,
} from "@dokploy/server/utils/providers/git";
import { cloneGiteaRepository } from "@dokploy/server/utils/providers/gitea";
import { cloneGithubRepository } from "@dokploy/server/utils/providers/github";
import { cloneGitlabRepository } from "@dokploy/server/utils/providers/gitlab";
import { createTraefikConfig } from "@dokploy/server/utils/traefik/application";
import { TRPCError } from "@trpc/server";
import { eq } from "drizzle-orm";
import { quote } from "shell-quote";
import type { z } from "zod";
import { withImageTag } from "../utils/image-tag";
import { getDokployUrl } from "./admin";
import {
	appendDeploymentLog,
	createDeployment,
	createDeploymentPreview,
	updateDeployment,
	updateDeploymentStatus,
	writeDeploymentErrorLog,
} from "./deployment";
import { commentPreviewStatus } from "./github";
import { generateApplyPatchesCommand } from "./patch";
import {
	assertPreviewSource,
	findPreviewDeploymentById,
	updatePreviewDeployment,
} from "./preview-deployment";
import { validUniqueServerAppName } from "./project";
import { resolveServiceResources } from "./resource-limit-profile";
export type Application = typeof applications.$inferSelect;

export const createApplication = async (
	input: z.infer<typeof apiCreateApplication>,
) => {
	const appName = buildAppName("app", input.appName);

	const valid = await validUniqueServerAppName(appName);
	if (!valid) {
		throw new TRPCError({
			code: "CONFLICT",
			message: "Application with this 'AppName' already exists",
		});
	}

	return await db.transaction(async (tx) => {
		const newApplication = await tx
			.insert(applications)
			.values({
				...input,
				appName,
			})
			.returning()
			.then((value) => value[0]);

		if (!newApplication) {
			throw new TRPCError({
				code: "BAD_REQUEST",
				message: "Error creating the application",
			});
		}

		if (process.env.NODE_ENV === "development") {
			createTraefikConfig(newApplication.appName);
		}

		return newApplication;
	});
};

export const findApplicationById = async (applicationId: string) => {
	const application = await db.query.applications.findFirst({
		where: eq(applications.applicationId, applicationId),
		with: {
			environment: { with: { project: true } },
			domains: true,
			deployments: true,
			mounts: true,
			redirects: true,
			security: true,
			ports: true,
			gitlab: {
				columns: { secret: false, accessToken: false, refreshToken: false },
			},
			github: {
				columns: {
					githubClientSecret: false,
					githubPrivateKey: false,
					githubWebhookSecret: false,
				},
			},
			bitbucket: { columns: { appPassword: false, apiToken: false } },
			gitea: {
				columns: {
					clientSecret: false,
					accessToken: false,
					refreshToken: false,
				},
			},
			azureDevops: { columns: { personalAccessToken: false } },
			server: true,
			previewDeployments: true,
			registry: { columns: { password: false } },
			buildRegistry: { columns: { password: false } },
			rollbackRegistry: { columns: { password: false } },
		},
	});
	if (!application) {
		throw new TRPCError({
			code: "NOT_FOUND",
			message: "Application not found",
		});
	}
	return application;
};

export const findApplicationByName = async (appName: string) => {
	const application = await db.query.applications.findFirst({
		where: eq(applications.appName, appName),
	});

	return application;
};

export const updateApplication = async (
	applicationId: string,
	applicationData: Partial<Application>,
) => {
	const { appName, ...rest } = applicationData;
	const application = await db
		.update(applications)
		.set({
			...rest,
		})
		.where(eq(applications.applicationId, applicationId))
		.returning();

	return application[0];
};

export const updateApplicationStatus = async (
	applicationId: string,
	applicationStatus: Application["applicationStatus"],
) => {
	const application = await db
		.update(applications)
		.set({
			applicationStatus: applicationStatus,
		})
		.where(eq(applications.applicationId, applicationId))
		.returning();

	return application;
};

const getCloneCommand = async (
	application: Awaited<ReturnType<typeof findApplicationById>> & {
		pullRequestNumber?: string | null;
	},
) => {
	switch (application.sourceType) {
		case "github":
			return cloneGithubRepository(application);
		case "gitlab":
			return cloneGitlabRepository(application);
		case "gitea":
			return cloneGiteaRepository(application);
		case "azure-devops":
			return cloneAzureDevopsRepository(application);
		case "bitbucket":
			return cloneBitbucketRepository(application);
		case "git":
			return cloneGitRepository(application);
		default:
			return "";
	}
};

const saveCommitInfo = async (
	application: Application,
	deploymentId: string,
	descriptionLog: string,
) => {
	if (
		application.sourceType === "docker" ||
		application.sourceType === "drop"
	) {
		return;
	}
	const commitInfo = await getGitCommitInfo({
		appName: application.appName,
		type: "application",
		serverId: application.serverId,
	});
	if (commitInfo) {
		await updateDeployment(deploymentId, {
			title: commitInfo.message,
			description: descriptionLog.startsWith("Tag: ")
				? `${descriptionLog}\nCommit: ${commitInfo.hash}`
				: `Commit: ${commitInfo.hash}`,
		});
	}
};

export const deployApplication = async ({
	applicationId,
	titleLog = "Manual deployment",
	descriptionLog = "",
}: {
	applicationId: string;
	titleLog: string;
	descriptionLog: string;
}) => {
	const application = await findApplicationById(applicationId);
	const serverId = application.buildServerId || application.serverId;
	const applicationEntity = {
		...application,
		serverId: serverId,
	};

	const buildLink = `${await getDokployUrl()}/project/${application.environment.projectId}?environmentId=${application.environmentId}&service=${application.applicationId}&tab=deployments`;
	const deployment = await createDeployment({
		applicationId: applicationId,
		title: titleLog,
		description: descriptionLog,
	});

	try {
		let command = "set -e;";
		if (application.sourceType === "docker") {
			command += await buildRemoteDocker(application);
		} else {
			command += await getCloneCommand(applicationEntity);
		}

		if (application.sourceType !== "docker") {
			command += await generateApplyPatchesCommand({
				id: application.applicationId,
				type: "application",
				serverId,
			});
		}

		command += await getBuildCommand(application);

		const commandWithLog = `(${command}) >> ${deployment.logPath} 2>&1`;
		if (serverId) {
			await execAsyncRemote(serverId, commandWithLog);
		} else {
			await execAsync(commandWithLog);
		}

		const stillExists = await db.query.applications.findFirst({
			columns: { applicationId: true },
			where: eq(applications.applicationId, applicationId),
		});
		if (!stillExists) return;

		await mechanizeDockerContainer(application);
		await appendDeploymentLog(
			deployment,
			serverId,
			(await resolveServiceResources(application, "application")).adjustments,
		);
		// API clients stop reading the deployment once it has a final status.
		await saveCommitInfo(
			applicationEntity,
			deployment.deploymentId,
			descriptionLog,
		);
		await updateDeploymentStatus(deployment.deploymentId, "done");
		await updateApplicationStatus(applicationId, "done");

		await sendBuildSuccessNotifications({
			projectName: application.environment.project.name,
			applicationName: application.name,
			applicationType: "application",
			buildLink,
			organizationId: application.environment.project.organizationId,
			projectId: application.environment.project.projectId,
			domains: application.domains,
			environmentName: application.environment.name,
		});
	} catch (error) {
		const errorMessage = await getBuildErrorMessage(
			error,
			deployment.logPath,
			serverId,
		);
		await writeDeploymentErrorLog(deployment, serverId, error);
		await saveCommitInfo(
			applicationEntity,
			deployment.deploymentId,
			descriptionLog,
		);
		await updateDeploymentStatus(deployment.deploymentId, "error");
		await updateApplicationStatus(applicationId, "error");

		await sendBuildErrorNotifications({
			projectName: application.environment.project.name,
			applicationName: application.name,
			applicationType: "application",
			errorMessage,
			buildLink,
			organizationId: application.environment.project.organizationId,
			projectId: application.environment.project.projectId,
		});

		throw error;
	}
	return true;
};

export const rebuildApplication = async ({
	applicationId,
	titleLog = "Rebuild deployment",
	descriptionLog = "",
}: {
	applicationId: string;
	titleLog: string;
	descriptionLog: string;
}) => {
	const application = await findApplicationById(applicationId);
	const serverId = application.buildServerId || application.serverId;
	const buildLink = `${await getDokployUrl()}/project/${application.environment.projectId}?environmentId=${application.environmentId}&service=${application.applicationId}&tab=deployments`;

	const deployment = await createDeployment({
		applicationId: applicationId,
		title: titleLog,
		description: descriptionLog,
	});

	try {
		let command = "set -e;";
		// Check case for docker only
		command += await getBuildCommand(application);
		const commandWithLog = `(${command}) >> ${deployment.logPath} 2>&1`;
		if (serverId) {
			await execAsyncRemote(serverId, commandWithLog);
		} else {
			await execAsync(commandWithLog);
		}
		const stillExists = await db.query.applications.findFirst({
			columns: { applicationId: true },
			where: eq(applications.applicationId, applicationId),
		});
		if (!stillExists) return;

		await mechanizeDockerContainer(application);
		await appendDeploymentLog(
			deployment,
			serverId,
			(await resolveServiceResources(application, "application")).adjustments,
		);
		await updateDeploymentStatus(deployment.deploymentId, "done");
		await updateApplicationStatus(applicationId, "done");

		await sendBuildSuccessNotifications({
			projectName: application.environment.project.name,
			applicationName: application.name,
			applicationType: "application",
			buildLink,
			organizationId: application.environment.project.organizationId,
			projectId: application.environment.project.projectId,
			domains: application.domains,
			environmentName: application.environment.name,
		});
	} catch (error) {
		await writeDeploymentErrorLog(deployment, serverId, error);
		await updateDeploymentStatus(deployment.deploymentId, "error");
		await updateApplicationStatus(applicationId, "error");
		throw error;
	}

	return true;
};

interface PreviewDeploymentJob {
	applicationId: string;
	titleLog: string;
	descriptionLog: string;
	previewDeploymentId: string;
}

const runPreviewDeployment = async (
	{
		applicationId,
		titleLog,
		descriptionLog,
		previewDeploymentId,
	}: PreviewDeploymentJob,
	pullCode: boolean,
) => {
	const application = await findApplicationById(applicationId);
	const preview = await findPreviewDeploymentById(previewDeploymentId);
	const deployment = await createDeploymentPreview({
		title: titleLog,
		description: descriptionLog,
		previewDeploymentId,
	});

	const buildServerId = application.buildServerId || application.serverId;
	const runOn = (serverId: string | null, command: string) =>
		serverId ? execAsyncRemote(serverId, command) : execAsync(command);

	if (pullCode) {
		await updatePreviewDeployment(previewDeploymentId, {
			createdAt: new Date().toISOString(),
		});
	}

	try {
		assertPreviewSource(application.sourceType, preview);
		await commentPreviewStatus(application, preview, "running");

		const sourceAppName = application.appName;
		const deployUrl = `DOKPLOY_DEPLOY_URL=${preview.domain?.host}`;
		application.appName = preview.appName;
		application.env = `${application.previewEnv ?? ""}\n${deployUrl}`;
		application.buildArgs = `${application.previewBuildArgs ?? ""}\n${deployUrl}`;
		application.buildSecrets = `${application.previewBuildSecrets ?? ""}\n${deployUrl}`;
		application.rollbackActive = false;
		application.rollbackRegistry = null;
		// The source application already holds its published ports.
		application.ports = [];
		if (application.endpointSpecSwarm) {
			application.endpointSpecSwarm.Ports = [];
		}
		if (application.dockerImage && preview.imageTag) {
			application.dockerImage = withImageTag(
				application.dockerImage,
				preview.imageTag,
			);
		}
		if (application.previewIsolatedVolumes) {
			application.mounts = application.mounts
				.filter((mount) => mount.type !== "bind")
				.map((mount) =>
					mount.type === "volume"
						? {
								...mount,
								volumeName: `${preview.appName}-${mount.volumeName}`,
							}
						: mount,
				);
		}

		const codePath = join(
			paths(!!buildServerId).APPLICATIONS_PATH,
			preview.appName,
			"code",
		);
		const hasCode =
			!pullCode &&
			application.sourceType !== "docker" &&
			(await runOn(
				buildServerId,
				`git --git-dir=${quote([join(codePath, ".git")])} rev-parse --verify --quiet HEAD`,
			).then(
				() => true,
				() => false,
			));

		let command = "set -e;";
		if (application.sourceType === "docker") {
			command += await buildRemoteDocker(application);
		} else if (!hasCode) {
			command += await getCloneCommand({
				...application,
				serverId: buildServerId,
				branch: preview.branch,
				gitlabBranch: preview.branch,
				giteaBranch: preview.branch,
				bitbucketBranch: preview.branch,
				azureDevopsBranch: preview.branch,
				customGitBranch: preview.branch,
				pullRequestNumber: preview.pullRequestNumber,
			});
		}
		command += await getBuildCommand(application);
		await runOn(buildServerId, `(${command}) >> ${deployment.logPath} 2>&1`);

		if (application.mounts.some((mount) => mount.type === "file")) {
			const { APPLICATIONS_PATH } = paths(!!application.serverId);
			const from = join(APPLICATIONS_PATH, sourceAppName, "files");
			const to = join(APPLICATIONS_PATH, preview.appName, "files");
			await runOn(
				application.serverId,
				`mkdir -p ${quote([to])} && cp -a ${quote([`${from}/.`])} ${quote([to])}`,
			);
		}

		const isActive = await mechanizePreviewDockerContainer(
			application,
			previewDeploymentId,
		);
		if (!isActive) return false;

		await updateDeploymentStatus(deployment.deploymentId, "done");
		await updatePreviewDeployment(previewDeploymentId, {
			previewStatus: "done",
		});
		await commentPreviewStatus(application, preview, "success");
	} catch (error) {
		await writeDeploymentErrorLog(deployment, buildServerId, error);
		await updateDeploymentStatus(deployment.deploymentId, "error");
		await updatePreviewDeployment(previewDeploymentId, {
			previewStatus: "error",
		});
		await commentPreviewStatus(application, preview, "error");
		throw error;
	}

	return true;
};

export const deployPreviewApplication = (job: PreviewDeploymentJob) =>
	runPreviewDeployment(job, true);

export const rebuildPreviewApplication = (job: PreviewDeploymentJob) =>
	runPreviewDeployment(job, false);
