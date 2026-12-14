import {
	deployApplication,
	deployCompose,
	deployPreviewApplication,
	rebuildApplication,
	rebuildCompose,
	rebuildPreviewApplication,
	updateApplicationStatus,
	updateCompose,
	updatePreviewDeployment,
} from "@dokploy/server";
import { finishImageDeployment } from "@dokploy/server/services/image-deployment";
import type { InMemoryJob, InMemoryQueue } from "./in-memory-queue";

/**
 * Processes a single deployment job. Shared by the in-memory queue worker and
 * (in cloud) the direct background execution path.
 */
export const processDeploymentJob = async (
	job: InMemoryJob,
	queue?: Pick<InMemoryQueue, "getJobs">,
) => {
	try {
		if (job.data.applicationType === "application") {
			if (!job.data.imageDeployment)
				await updateApplicationStatus(job.data.applicationId, "running");

			if (job.data.type === "redeploy") {
				await rebuildApplication({
					applicationId: job.data.applicationId,
					titleLog: job.data.titleLog,
					descriptionLog: job.data.descriptionLog,
				});
			} else if (job.data.type === "deploy") {
				await deployApplication({
					imageDeployment: job.data.imageDeployment,
					applicationId: job.data.applicationId,
					titleLog: job.data.titleLog,
					descriptionLog: job.data.descriptionLog,
				});
				const committed = job.data.imageDeployment;
				if (queue && committed) {
					// Advance only the expected baseline. The queued target and ID are immutable.
					// Failed jobs never advance the baseline or invalidate a previous success.
					for (const { data } of await queue.getJobs(["waiting"])) {
						if (
							data.applicationType !== "application" ||
							data.applicationId !== job.data.applicationId
						)
							continue;
						const next = data.imageDeployment;
						if (
							next &&
							next.previousImage === committed.previousImage &&
							next.environmentId === committed.environmentId &&
							next.organizationId === committed.organizationId &&
							next.serverId === committed.serverId
						) {
							next.previousImage = committed.dockerImage;
						}
					}
				}
			}
		} else if (job.data.applicationType === "compose") {
			await updateCompose(job.data.composeId, {
				composeStatus: "running",
			});
			if (job.data.type === "deploy") {
				await deployCompose({
					composeId: job.data.composeId,
					titleLog: job.data.titleLog,
					descriptionLog: job.data.descriptionLog,
					freshVolumes: job.data.freshVolumes,
				});
			} else if (job.data.type === "redeploy") {
				await rebuildCompose({
					composeId: job.data.composeId,
					titleLog: job.data.titleLog,
					descriptionLog: job.data.descriptionLog,
					freshVolumes: job.data.freshVolumes,
				});
			}
		} else if (job.data.applicationType === "application-preview") {
			await updatePreviewDeployment(job.data.previewDeploymentId, {
				previewStatus: "running",
			});

			if (job.data.type === "redeploy") {
				await rebuildPreviewApplication({
					applicationId: job.data.applicationId,
					titleLog: job.data.titleLog,
					descriptionLog: job.data.descriptionLog,
					previewDeploymentId: job.data.previewDeploymentId,
				});
			} else if (job.data.type === "deploy") {
				await deployPreviewApplication({
					applicationId: job.data.applicationId,
					titleLog: job.data.titleLog,
					descriptionLog: job.data.descriptionLog,
					previewDeploymentId: job.data.previewDeploymentId,
				});
			}
		}
	} catch (error) {
		if (
			job.data.applicationType === "application" &&
			job.data.imageDeployment
		) {
			await finishImageDeployment(
				job.data.imageDeployment.deploymentId,
				"error",
				"Could not start image deployment",
			);
		}
		console.log("Error", error);
	}
};
