import { formatDistanceToNow } from "date-fns";
import type { RouterOutputs } from "~/utils/api";
import { Stat } from "../projects/projects-stats";
import type { BackupSchedule } from "./backup-service";

const DAY_MS = 24 * 60 * 60 * 1000;

interface Props {
	schedules: BackupSchedule[];
	runs: RouterOutputs["overview"]["backups"];
}

export const BackupsStats = ({ schedules, runs }: Props) => {
	const active = schedules.filter((schedule) => schedule.enabled);
	const paused = schedules.length - active.length;
	const failing = active.filter(
		(schedule) => schedule.lastRun?.status === "error",
	);
	const today = runs.filter(
		(run) => Date.now() - Date.parse(run.createdAt) < DAY_MS,
	);
	const failedToday = today.filter((run) => run.status === "error").length;
	const lastSuccess = runs
		.filter((run) => run.status === "done")
		.sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];

	return (
		<div className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-px overflow-hidden rounded-lg border border-border bg-border">
			<Stat
				label="Active"
				value={active.length}
				hint={paused > 0 ? `${paused} paused` : "None paused"}
			/>
			<Stat
				label="Failing"
				status={failing.length ? "error" : undefined}
				value={failing.length}
				hint={
					failing.map((schedule) => schedule.serviceName).join(", ") ||
					"No failing backups"
				}
			/>
			<Stat
				label="Runs in 24 h"
				value={today.length}
				hint={failedToday > 0 ? `${failedToday} failed` : "None failed"}
			/>
			<Stat
				label="Last successful"
				value={
					lastSuccess
						? formatDistanceToNow(new Date(lastSuccess.createdAt), {
								addSuffix: true,
							})
						: "—"
				}
				hint={lastSuccess?.serviceName ?? "No successful runs"}
			/>
		</div>
	);
};
