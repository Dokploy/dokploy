import type { DockerCleanupConfig } from "@dokploy/server/db/schema/shared";
import { scheduledJobs, scheduleJob } from "node-schedule";
import { runDockerCleanup } from "./utils";

export const WEB_SERVER_DOCKER_CLEANUP_JOB = "docker-cleanup";

export const cancelDockerCleanupJob = (jobName: string) => {
	scheduledJobs[jobName]?.cancel();
};

/**
 * Registers (or replaces) the in-process cleanup job. `node-schedule` keeps the old job
 * running when a new one reuses its name, so the previous one is cancelled first.
 */
export const scheduleDockerCleanupJob = ({
	jobName,
	config,
	serverId,
	onCompleted,
}: {
	jobName: string;
	config: DockerCleanupConfig;
	serverId?: string;
	onCompleted: () => Promise<void>;
}) => {
	cancelDockerCleanupJob(jobName);
	scheduleJob(jobName, config.cron, async () => {
		const target = serverId ? `server ${serverId}` : "web server";
		try {
			const result = await runDockerCleanup(config, serverId);
			if (result.status === "skipped") {
				console.log(
					`[Docker Cleanup] Skipped on ${target}: disk usage ${result.diskUsage}% is below ${config.diskThreshold}%`,
				);
				return;
			}
			console.log(`[Docker Cleanup] Completed on ${target}`);
			await onCompleted();
		} catch (error) {
			console.error(`[Docker Cleanup] Failed on ${target}`, error);
		}
	});
};
