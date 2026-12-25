import { db } from "@dokploy/server/db";
import {
	databaseScheduleTypes,
	schedules,
} from "@dokploy/server/db/schema/schedule";
import {
	type BackupScheduleList,
	IS_CLOUD,
	removeScheduleBackup,
	removeScheduleJob,
} from "@dokploy/server/index";
import {
	postJob,
	type QueueJob,
} from "@dokploy/server/utils/backups/jobs-service";
import { inArray, or } from "drizzle-orm";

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

export const cancelDatabaseSchedules = async (databaseIds: string[]) => {
	if (databaseIds.length === 0) return;
	const jobs = await db.query.schedules.findMany({
		where: or(
			...databaseScheduleTypes.map((type) =>
				inArray(schedules[`${type}Id`], databaseIds),
			),
		),
		columns: { scheduleId: true, cronExpression: true, timezone: true },
	});
	for (const { scheduleId, cronExpression, timezone } of jobs) {
		if (!IS_CLOUD) {
			removeScheduleJob(scheduleId);
			continue;
		}
		try {
			await removeJob({
				type: "schedule",
				scheduleId,
				cronSchedule: cronExpression,
				timezone,
			});
		} catch (error) {
			console.error(`Could not cancel schedule ${scheduleId}`, error);
		}
	}
};
