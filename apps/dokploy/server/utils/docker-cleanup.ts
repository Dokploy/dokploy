import {
	cancelDockerCleanupJob,
	findServerById,
	IS_CLOUD,
	scheduleDockerCleanupJob,
	sendDockerCleanupNotifications,
} from "@dokploy/server";
import { removeJob, updateJob } from "./backup";

/**
 * Applies the server's stored cleanup settings to the scheduler. Pass `previousCron`
 * when the schedule just changed, so the job registered under the old pattern is the
 * one removed on cloud.
 */
export const applyDockerCleanupSchedule = async (
	serverId: string,
	organizationId: string,
	enable: boolean,
	{ previousCron }: { previousCron?: string } = {},
) => {
	const { name, dockerCleanupConfig } = await findServerById(serverId);

	if (IS_CLOUD) {
		if (enable) {
			// update-backup drops whatever pattern is registered for this server before adding the new one.
			await updateJob({
				cronSchedule: dockerCleanupConfig.cron,
				serverId,
				type: "server",
			});
		} else {
			await removeJob({
				cronSchedule: previousCron ?? dockerCleanupConfig.cron,
				serverId,
				type: "server",
			});
		}
		return;
	}

	if (enable) {
		scheduleDockerCleanupJob({
			jobName: serverId,
			config: dockerCleanupConfig,
			serverId,
			onCompleted: () =>
				sendDockerCleanupNotifications(
					organizationId,
					`Docker cleanup for Server ${name} (${serverId})`,
				),
		});
	} else {
		cancelDockerCleanupJob(serverId);
	}
};
