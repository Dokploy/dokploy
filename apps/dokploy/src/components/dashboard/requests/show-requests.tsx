import {
	INVALID_CRON_MESSAGE,
	isValidCron,
} from "@dokploy/server/db/validations/cron";
import { format } from "date-fns";
import {
	Activity,
	Calendar as CalendarIcon,
	ChevronDown,
	Power,
	PowerOff,
	Trash2,
} from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { DialogAction } from "~/components/shared/dialog-action";
import { EmptyState, ListLoader } from "~/components/shared/list-states";
import { Button } from "~/components/ui/button";
import { Calendar } from "~/components/ui/calendar";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import {
	Popover,
	PopoverContent,
	PopoverTrigger,
} from "~/components/ui/popover";
import { Skeleton } from "~/components/ui/skeleton";
import { api, type RouterOutputs } from "~/utils/api";
import { normalizeRequestDateRange } from "./date-range";
import { RequestDistributionChart } from "./request-distribution-chart";
import { RequestsTable } from "./requests-table";

export type LogEntry = NonNullable<
	RouterOutputs["settings"]["readStatsLogs"]["data"]
>[0];

export const ShowRequests = () => {
	const {
		data: isActive,
		isPending: isActivePending,
		error: activeError,
		refetch,
	} = api.settings.haveActivateRequests.useQuery(undefined, { retry: false });
	const { mutateAsync: toggleRequests } =
		api.settings.toggleRequests.useMutation();

	const { data: logCleanupStatus } =
		api.settings.getLogCleanupStatus.useQuery();
	const { mutateAsync: updateLogCleanup } =
		api.settings.updateLogCleanup.useMutation();
	const [cronExpression, setCronExpression] = useState<string | null>(null);

	// Set default date range to last 3 days
	const getDefaultDateRange = () => {
		const to = new Date();
		const from = new Date();
		from.setDate(from.getDate() - 3);
		return { from, to };
	};

	const [dateRange, setDateRange] = useState<{
		from: Date | undefined;
		to: Date | undefined;
	}>(() => getDefaultDateRange());

	// Check if logs exist to determine if traefik has been reloaded
	// Only fetch when active to minimize network calls
	const { data: statsLogsCheck } = api.settings.readStatsLogs.useQuery(
		{
			page: {
				pageIndex: 0,
				pageSize: 1,
			},
		},
		{
			enabled: !!isActive,
			refetchInterval: 5000, // Check every 5 seconds when active
		},
	);

	// Determine if warning should be shown
	// Show warning only if active but no logs exist yet
	const shouldShowWarning = isActive && (statsLogsCheck?.totalCount ?? 0) === 0;

	useEffect(() => {
		if (logCleanupStatus) {
			setCronExpression(logCleanupStatus.cronExpression || "0 0 * * *");
		}
	}, [logCleanupStatus]);

	const toggle = (
		<DialogAction
			title={isActive ? "Turn off request logs" : "Turn on request logs"}
			description="Reload Traefik afterwards to apply the change."
			type={isActive ? "destructive" : "default"}
			onClick={async () => {
				await toggleRequests({ enable: !isActive })
					.then(() => {
						refetch();
						toast.success(`Requests ${isActive ? "deactivated" : "activated"}`);
					})
					.catch((err) => {
						toast.error(err.message);
					});
			}}
		>
			{isActive ? (
				<Button variant="ghost" size="sm" className="text-muted-foreground">
					<PowerOff />
					Turn off
				</Button>
			) : (
				<Button size="sm">
					<Power />
					Turn on
				</Button>
			)}
		</DialogAction>
	);

	if (activeError) {
		return (
			<p className="app-error">
				Couldn't read the Traefik configuration. {activeError.message}
			</p>
		);
	}

	if (isActivePending) {
		return <RequestsSkeleton />;
	}

	if (!isActive) {
		return (
			<EmptyState
				icon={Activity}
				title="Request logs are off"
				description="Turn them on to see the traffic that goes through Traefik."
				action={toggle}
			/>
		);
	}

	return (
		<div className="flex w-full flex-col gap-4">
			{shouldShowWarning && (
				<p className="text-xs text-yellow-600 dark:text-yellow-500">
					No requests yet. Reload Traefik with the Traefik button above to start
					collecting them.
				</p>
			)}
			<div className="flex flex-wrap items-center gap-2">
				<Popover>
					<PopoverTrigger asChild>
						<Button variant="outline" size="sm" className="font-normal">
							<CalendarIcon className="size-3.5" />
							{dateRange.from
								? dateRange.to
									? `${format(dateRange.from, "MMM d")} – ${format(dateRange.to, "MMM d")}`
									: format(dateRange.from, "MMM d")
								: "Pick dates"}
						</Button>
					</PopoverTrigger>
					<PopoverContent className="w-auto p-0" align="start">
						<Calendar
							autoFocus
							mode="range"
							defaultMonth={dateRange.from}
							selected={{ from: dateRange.from, to: dateRange.to }}
							onSelect={(range) =>
								setDateRange(normalizeRequestDateRange(range))
							}
							numberOfMonths={window.innerWidth < 640 ? 1 : 2}
						/>
					</PopoverContent>
				</Popover>
				<Button
					variant="ghost"
					size="sm"
					className="text-muted-foreground"
					onClick={() => setDateRange(getDefaultDateRange())}
				>
					Last 3 days
				</Button>
				<div className="ml-auto flex items-center gap-1">
					<Popover>
						<PopoverTrigger asChild>
							<Button
								variant="ghost"
								size="sm"
								className="text-muted-foreground"
							>
								<Trash2 />
								Cleanup · {cronExpression || "0 0 * * *"}
								<ChevronDown className="opacity-60" />
							</Button>
						</PopoverTrigger>
						<PopoverContent align="end" className="w-72">
							<form
								className="grid gap-2"
								onSubmit={async (e) => {
									e.preventDefault();
									if (!isValidCron(cronExpression ?? "")) {
										toast.error(INVALID_CRON_MESSAGE);
										return;
									}
									try {
										await updateLogCleanup({ cronExpression });
										toast.success("Log cleanup schedule updated");
									} catch (error) {
										toast.error(
											`Failed to update log cleanup schedule: ${error instanceof Error ? error.message : "Unknown error"}`,
										);
									}
								}}
							>
								<Label htmlFor="cron">Cleanup schedule</Label>
								<Input
									id="cron"
									placeholder="0 0 * * *"
									className="font-mono"
									value={cronExpression || ""}
									onChange={(e) => setCronExpression(e.target.value)}
								/>
								<p className="text-xs text-muted-foreground">
									Keeps the last 1000 entries of the access log.
								</p>
								<Button type="submit" size="sm" className="justify-self-end">
									Save
								</Button>
							</form>
						</PopoverContent>
					</Popover>
					{toggle}
				</div>
			</div>
			<div className="app-sheet p-4">
				<p className="mb-2 text-sm font-medium">Requests per hour</p>
				<RequestDistributionChart dateRange={dateRange} />
			</div>
			<RequestsTable dateRange={dateRange} />
		</div>
	);
};

const RequestsSkeleton = () => (
	<div className="flex w-full flex-col gap-4" aria-busy="true">
		<div className="flex gap-2">
			<Skeleton className="h-8 w-40" />
			<Skeleton className="h-8 w-24" />
		</div>
		<ListLoader rows={3} />
	</div>
);
