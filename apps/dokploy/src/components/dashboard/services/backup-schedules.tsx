import { formatDistanceToNow } from "date-fns";
import { useState } from "react";
import {
	LIST_ROW,
	LIST_TD,
	ListTable,
	StatusPill,
} from "~/components/shared/list-states";
import { StackedCard } from "~/components/shared/stacked-card";
import { cn } from "~/lib/utils";
import { commonCronExpressions } from "../application/schedules/schedule-fields";
import {
	BACKUP_STATUS,
	type BackupSchedule,
	BackupService,
} from "./backup-service";

const LIMIT = 10;

const priority = ({ enabled, lastRun }: BackupSchedule) =>
	!enabled ? 2 : lastRun?.status === "error" ? 0 : 1;

export const BackupSchedules = ({
	schedules,
}: {
	schedules: BackupSchedule[];
}) => {
	const [showAll, setShowAll] = useState(false);
	const sorted = [...schedules].sort(
		(a, b) =>
			priority(a) - priority(b) || a.serviceName.localeCompare(b.serviceName),
	);

	return (
		<StackedCard
			title="Scheduled"
			className="p-0"
			action={
				!showAll &&
				sorted.length > LIMIT && (
					<button
						type="button"
						className="transition-colors hover:text-foreground"
						onClick={() => setShowAll(true)}
					>
						Show all ({sorted.length})
					</button>
				)
			}
		>
			<ListTable
				columns={["Service", "Schedule", "Destination", "Keep", "Last run"]}
				className="max-xl:[&_:is(th,td):nth-child(3)]:hidden max-xl:[&_:is(th,td):nth-child(4)]:hidden max-md:[&_:is(th,td):nth-child(5)]:hidden"
			>
				{(showAll ? sorted : sorted.slice(0, LIMIT)).map((schedule) => {
					const { lastRun } = schedule;
					const status =
						lastRun?.status &&
						BACKUP_STATUS[lastRun.status as keyof typeof BACKUP_STATUS];
					const preset = commonCronExpressions.find(
						({ value }) => value === schedule.schedule,
					);
					return (
						<tr key={schedule.id} className={cn(LIST_ROW, "relative")}>
							<td className={LIST_TD}>
								<BackupService backup={schedule} />
							</td>
							<td className={cn(LIST_TD, "xl:whitespace-nowrap")}>
								<div className="flex flex-wrap items-center gap-x-2 gap-y-1">
									{preset && <span>{preset.label}</span>}
									<span className="font-mono text-xs text-muted-foreground">
										{schedule.schedule}
									</span>
									{!schedule.enabled && <StatusPill>Paused</StatusPill>}
								</div>
							</td>
							<td className={cn(LIST_TD, "text-muted-foreground")}>
								{schedule.destinationName}
							</td>
							<td
								className={cn(
									LIST_TD,
									"whitespace-nowrap text-muted-foreground",
								)}
							>
								{schedule.keepLatestCount
									? `Last ${schedule.keepLatestCount}`
									: "All"}
							</td>
							<td className={cn(LIST_TD, "whitespace-nowrap")}>
								{lastRun ? (
									<div
										title={new Date(lastRun.createdAt).toLocaleString()}
										className="flex items-center gap-2 text-muted-foreground"
									>
										{status && (
											<StatusPill tone={status.tone}>{status.label}</StatusPill>
										)}
										{formatDistanceToNow(new Date(lastRun.createdAt), {
											addSuffix: true,
										})}
									</div>
								) : (
									<span className="text-muted-foreground">Never</span>
								)}
							</td>
						</tr>
					);
				})}
			</ListTable>
		</StackedCard>
	);
};
