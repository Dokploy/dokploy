import { formatDistanceToNowStrict } from "date-fns";
import { ClipboardList, Clock, Loader2, Play, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { DialogAction } from "~/components/shared/dialog-action";
import {
	EmptyState,
	ListLoader,
	Row,
	RowList,
	StatusPill,
} from "~/components/shared/list-states";
import { Button } from "~/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "~/components/ui/card";
import { api } from "~/utils/api";
import { ShowDeploymentsModal } from "../deployments/show-deployments-modal";
import { HandleSchedules, type ScheduleType } from "./handle-schedules";

interface Props {
	id: string;
	scheduleType?: ScheduleType;
}

export const ShowSchedules = ({ id, scheduleType = "application" }: Props) => {
	const [runningSchedules, setRunningSchedules] = useState<Set<string>>(
		new Set(),
	);
	const {
		data: schedules,
		isLoading: isLoadingSchedules,
		refetch: refetchSchedules,
	} = api.schedule.list.useQuery(
		{
			id: id || "",
			scheduleType,
		},
		{
			enabled: !!id,
		},
	);
	const utils = api.useUtils();
	const { mutateAsync: deleteSchedule, isPending: isDeleting } =
		api.schedule.delete.useMutation();
	const { mutateAsync: runManually } = api.schedule.runManually.useMutation();

	const handleRunManually = async (scheduleId: string) => {
		setRunningSchedules((prev) => new Set(prev).add(scheduleId));
		try {
			const result = await runManually({ scheduleId });
			if (result.status === "error") {
				toast.error("Schedule run failed, check the deployment logs");
			} else {
				toast.success("Schedule run successfully");
			}
			await refetchSchedules();
		} catch {
			toast.error("Error running schedule");
		} finally {
			setRunningSchedules((prev) => {
				const newSet = new Set(prev);
				newSet.delete(scheduleId);
				return newSet;
			});
		}
	};

	const { data: permissions } = api.user.getPermissions.useQuery();
	const addButton = permissions?.schedule.create && (
		<HandleSchedules id={id} scheduleType={scheduleType} />
	);

	return (
		<Card>
			<CardHeader className="flex flex-row items-center justify-between gap-4">
				<CardTitle>Scheduled tasks</CardTitle>
				{!!schedules?.length && addButton}
			</CardHeader>
			<CardContent>
				{isLoadingSchedules ? (
					<ListLoader rows={2} />
				) : !schedules?.length ? (
					<EmptyState
						icon={Clock}
						title="No scheduled tasks"
						description="Run commands on a cron schedule, like cleanups or reports."
						action={addButton}
					/>
				) : (
					<RowList>
						{schedules.map((schedule) => {
							const serverId =
								schedule.serverId ||
								schedule.application?.serverId ||
								schedule.compose?.serverId ||
								schedule.postgres?.serverId ||
								schedule.mysql?.serverId ||
								schedule.mariadb?.serverId ||
								schedule.mongo?.serverId ||
								schedule.redis?.serverId ||
								schedule.libsql?.serverId;
							const lastRun = schedule.deployments?.[0];
							const isRunning = runningSchedules.has(schedule.scheduleId);
							return (
								<Row
									key={schedule.scheduleId}
									dimmed={!schedule.enabled}
									stackActions
									title={<span className="truncate">{schedule.name}</span>}
									meta={
										<>
											<span className="font-mono">
												{schedule.cronExpression}
											</span>
											{schedule.command && (
												<span className="font-mono @max-[30rem]:hidden">
													{" · "}
													{schedule.command}
												</span>
											)}
										</>
									}
									status={
										!schedule.enabled ? (
											<StatusPill>Paused</StatusPill>
										) : lastRun ? (
											<StatusPill tone={RUN_TONE[lastRun.status ?? ""]}>
												{formatDistanceToNowStrict(
													new Date(lastRun.createdAt),
													{
														addSuffix: true,
													},
												)}
											</StatusPill>
										) : (
											<StatusPill>Never run</StatusPill>
										)
									}
									actions={
										<>
											<ShowDeploymentsModal
												id={schedule.scheduleId}
												type="schedule"
												serverId={serverId || undefined}
											>
												<Button
													variant="ghost"
													size="icon-sm"
													className="text-muted-foreground"
													aria-label="Runs"
												>
													<ClipboardList className="size-3.5" />
												</Button>
											</ShowDeploymentsModal>
											{permissions?.schedule.create && (
												<Button
													variant="ghost"
													size="icon-sm"
													className="text-muted-foreground"
													aria-label="Run now"
													disabled={isRunning}
													onClick={() => handleRunManually(schedule.scheduleId)}
												>
													{isRunning ? (
														<Loader2 className="size-3.5 animate-spin" />
													) : (
														<Play className="size-3.5" />
													)}
												</Button>
											)}
											{permissions?.schedule.update && (
												<HandleSchedules
													scheduleId={schedule.scheduleId}
													id={id}
													scheduleType={scheduleType}
												/>
											)}
											{permissions?.schedule.delete && (
												<DialogAction
													title="Delete schedule"
													description={`${schedule.name} will stop running.`}
													type="destructive"
													onClick={async () => {
														await deleteSchedule({
															scheduleId: schedule.scheduleId,
														})
															.then(() => {
																utils.schedule.list.invalidate({
																	id,
																	scheduleType,
																});
																toast.success("Schedule deleted");
															})
															.catch(() => {
																toast.error("Error deleting schedule");
															});
													}}
												>
													<Button
														variant="ghost"
														size="icon-sm"
														className="text-muted-foreground hover:text-destructive"
														aria-label="Delete"
														disabled={isDeleting}
													>
														<Trash2 className="size-3.5" />
													</Button>
												</DialogAction>
											)}
										</>
									}
								/>
							);
						})}
					</RowList>
				)}
			</CardContent>
		</Card>
	);
};

const RUN_TONE: Record<string, "success" | "warning" | "error" | "muted"> = {
	done: "success",
	running: "warning",
	error: "error",
};
