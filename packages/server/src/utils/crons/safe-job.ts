import { logger } from "@dokploy/server/lib/logger";
import {
	type RecurrenceRule,
	type RecurrenceSpecDateRange,
	type RecurrenceSpecObjLit,
	scheduleJob,
} from "node-schedule";

type JobRule =
	| RecurrenceRule
	| RecurrenceSpecDateRange
	| RecurrenceSpecObjLit
	| Date
	| string
	| number;

export const scheduleSafeJob = (
	name: string,
	rule: JobRule,
	task: () => unknown,
) => {
	const job = scheduleJob(name, rule, async () => {
		try {
			await task();
		} catch (error) {
			logger.error({ err: error, job: name }, "Scheduled job failed");
		}
	});
	// node-schedule re-emits a rejected callback as an 'error' event on the Job;
	// with no listener EventEmitter throws it and Node exits the process.
	job?.on("error", (error) => {
		logger.error({ err: error, job: name }, "Scheduled job failed");
	});
	return job;
};
