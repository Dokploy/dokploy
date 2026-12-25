import { findPreviewDeploymentById, IS_CLOUD } from "@dokploy/server";
import type { DeploymentJob } from "@/server/queues/queue-types";
import { myQueue } from "@/server/queues/queueSetup";
import { deploy } from "@/server/utils/deploy";

export const queuePreviewDeployment = async (
	previewDeploymentId: string,
	job: Pick<DeploymentJob, "type" | "titleLog"> & { descriptionLog?: string },
) => {
	const { applicationId, application, branch, imageTag } =
		await findPreviewDeploymentById(previewDeploymentId);
	const jobData: DeploymentJob = {
		descriptionLog: imageTag ? `Tag: ${imageTag}` : `Branch: ${branch}`,
		...job,
		applicationId,
		applicationType: "application-preview",
		previewDeploymentId,
		server: !!application.serverId,
		serverId: application.serverId ?? undefined,
	};

	if (IS_CLOUD && application.serverId) {
		deploy(jobData).catch((error) => {
			console.error("Background deployment failed:", error);
		});
		return;
	}
	await myQueue.add("deployments", jobData, {
		removeOnComplete: true,
		removeOnFail: true,
	});
};
