import {
	applications,
	compose,
	deployments,
	previewDeployments,
	schedules,
} from "@dokploy/server/db/schema";
import { eq, inArray, or } from "drizzle-orm";
import { db } from "../../db/index";
import { startServiceStoppedByBackup } from "../volume-backups/utils";

export const initCancelDeployments = async () => {
	try {
		console.log("Setting up cancel deployments....");

		const runningDeployments = await db
			.select({
				deploymentId: deployments.deploymentId,
				scheduleId: deployments.scheduleId,
				scheduleType: schedules.scheduleType,
			})
			.from(deployments)
			.leftJoin(schedules, eq(deployments.scheduleId, schedules.scheduleId))
			.where(eq(deployments.status, "running"));

		const deploymentIdsToCancel = runningDeployments
			.filter(
				(deployment) =>
					!deployment.scheduleId ||
					deployment.scheduleType === "dokploy-server",
			)
			.map((deployment) => deployment.deploymentId);

		const result =
			deploymentIdsToCancel.length > 0
				? await db
						.update(deployments)
						.set({
							status: "cancelled",
						})
						.where(inArray(deployments.deploymentId, deploymentIdsToCancel))
						.returning()
				: [];

		const applicationIds = [
			...new Set(
				result
					.map((deployment) => deployment.applicationId)
					.filter((id): id is string => !!id),
			),
		];
		const composeIds = [
			...new Set(
				result
					.map((deployment) => deployment.composeId)
					.filter((id): id is string => !!id),
			),
		];
		const previewDeploymentIds = [
			...new Set(
				result
					.map((deployment) => deployment.previewDeploymentId)
					.filter((id): id is string => !!id),
			),
		];

		await db
			.update(applications)
			.set({ applicationStatus: "idle" })
			.where(
				applicationIds.length > 0
					? or(
							eq(applications.applicationStatus, "running"),
							inArray(applications.applicationId, applicationIds),
						)
					: eq(applications.applicationStatus, "running"),
			);

		await db
			.update(compose)
			.set({ composeStatus: "idle" })
			.where(
				composeIds.length > 0
					? or(
							eq(compose.composeStatus, "running"),
							inArray(compose.composeId, composeIds),
						)
					: eq(compose.composeStatus, "running"),
			);

		await db
			.update(previewDeployments)
			.set({ previewStatus: "idle" })
			.where(
				previewDeploymentIds.length > 0
					? or(
							eq(previewDeployments.previewStatus, "running"),
							inArray(
								previewDeployments.previewDeploymentId,
								previewDeploymentIds,
							),
						)
					: eq(previewDeployments.previewStatus, "running"),
			);

		for (const { volumeBackupId } of result) {
			if (volumeBackupId) {
				await startServiceStoppedByBackup(volumeBackupId).catch(console.error);
			}
		}

		console.log(`Cancelled ${result.length} deployments`);
	} catch (error) {
		console.error(error);
	}
};
