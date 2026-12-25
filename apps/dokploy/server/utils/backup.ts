import {
	type BackupScheduleList,
	IS_CLOUD,
	removeScheduleBackup,
} from "@dokploy/server/index";
import {
	postJob,
	type QueueJob,
} from "@dokploy/server/utils/backups/jobs-service";

export const schedule = (job: QueueJob) => postJob("/create-backup", job);

export const removeJob = (job: QueueJob) => postJob("/remove-job", job);

export const updateJob = (job: QueueJob) => postJob("/update-backup", job);

export const cancelJobs = async (backups: BackupScheduleList) => {
	for (const backup of backups) {
		if (backup.enabled) {
			if (IS_CLOUD) {
				await removeJob({
					cronSchedule: backup.schedule,
					backupId: backup.backupId,
					type: "backup",
				});
			} else {
				removeScheduleBackup(backup.backupId);
			}
		}
	}
};
