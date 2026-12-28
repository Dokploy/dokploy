export type QueueJob =
	| {
			type: "backup";
			cronSchedule: string;
			backupId: string;
	  }
	| {
			type: "server";
			cronSchedule: string;
			serverId: string;
	  }
	| {
			type: "schedule";
			cronSchedule: string;
			scheduleId: string;
			timezone?: string | null;
	  }
	| {
			type: "volume-backup";
			cronSchedule: string;
			volumeBackupId: string;
	  };

export const postJob = async (path: string, job: QueueJob) => {
	const result = await fetch(`${process.env.JOBS_URL}${path}`, {
		method: "POST",
		headers: {
			"Content-Type": "application/json",
			"X-API-Key": process.env.API_KEY || "NO-DEFINED",
		},
		body: JSON.stringify(job),
	});
	const data = await result.json();
	if (!result.ok) {
		throw new Error(
			`Jobs service ${path} failed (${result.status}): ${JSON.stringify(data)}`,
		);
	}
	return data;
};
