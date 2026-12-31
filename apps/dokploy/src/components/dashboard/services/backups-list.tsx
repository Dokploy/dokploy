import { Link } from "@tanstack/react-router";
import { formatDistanceToNow } from "date-fns";
import { DatabaseBackup, SearchX } from "lucide-react";
import { useState } from "react";
import {
	EmptyState,
	LIST_ROW,
	LIST_TD,
	ListLoader,
	ListTable,
	StatusPill,
} from "~/components/shared/list-states";
import { Button } from "~/components/ui/button";
import { formatDeploymentDuration } from "~/lib/deployment-duration";
import { cn } from "~/lib/utils";
import { api, type RouterOutputs } from "~/utils/api";
import { BackupSchedules } from "./backup-schedules";
import { BACKUP_STATUS, BackupService } from "./backup-service";
import { BackupsStats } from "./backups-stats";
import { ListFilters, SearchBox } from "./list-filters";
import type { ListProps } from "./services-page";
import { SortHeader } from "./sort-header";

type Backup = RouterOutputs["overview"]["backups"][number];

const PAGE_SIZE = 100;

const CHIPS = ["done", "running", "error"] as const;

const COLUMNS = [
	{ column: "date", label: "Date", first: "desc" },
	{ column: "service", label: "Service", first: "asc" },
	{ column: "destination", label: "Destination", first: "asc" },
	{ column: "duration", label: "Duration", first: "desc" },
	{ column: "status", label: "Status", first: "asc" },
] as const;

const durationMs = ({ startedAt, finishedAt, status }: Backup) =>
	startedAt && (finishedAt || status === "running")
		? (finishedAt ? Date.parse(finishedAt) : Date.now()) - Date.parse(startedAt)
		: 0;

const SORT_VALUE: Record<string, (backup: Backup) => string> = {
	date: (backup) => backup.createdAt,
	service: (backup) => backup.serviceName,
	destination: (backup) => backup.destinationName,
	status: (backup) => backup.status ?? "",
};

const compareBy = (sort = "date-desc") => {
	const [column = "date", direction] = sort.split("-");
	const value = SORT_VALUE[column] ?? ((backup: Backup) => backup.createdAt);
	const sign = direction === "desc" ? -1 : 1;
	return (a: Backup, b: Backup) =>
		sign *
			(column === "duration"
				? durationMs(a) - durationMs(b)
				: value(a).localeCompare(value(b))) ||
		b.createdAt.localeCompare(a.createdAt);
};

export const BackupsList = ({ search, onSearchChange }: ListProps) => {
	const { data: backups, error } = api.overview.backups.useQuery(undefined, {
		refetchInterval: 30000,
	});
	const { data: schedules, error: schedulesError } =
		api.overview.backupSchedules.useQuery(undefined, {
			refetchInterval: 30000,
		});
	const [limit, setLimit] = useState(PAGE_SIZE);

	const failure = error ?? schedulesError;
	if (failure) {
		return <p className="text-sm text-destructive">{failure.message}</p>;
	}
	if (!backups || !schedules) return <ListLoader rows={6} />;
	if (backups.length === 0 && schedules.length === 0) {
		return (
			<EmptyState
				icon={DatabaseBackup}
				title="No backups configured"
				description="Schedule one from the Backups tab of a database or the Volume Backups tab of a service."
				action={
					<Button size="sm" asChild>
						<Link to="/projects">Go to projects</Link>
					</Button>
				}
			/>
		);
	}

	const destinations = new Map(
		backups.map((b) => [b.destinationId, b.destinationName]),
	);
	const services = new Map(
		backups.flatMap((b) =>
			b.serviceOwnerId ? [[b.serviceOwnerId, b.serviceName] as const] : [],
		),
	);
	const term = search.q?.trim().toLowerCase() ?? "";
	const matchesTerm = (
		backup: Pick<Backup, "serviceName" | "destinationName" | "target">,
	) =>
		[backup.serviceName, backup.destinationName, backup.target].some((value) =>
			value.toLowerCase().includes(term),
		);
	const matchingSchedules = schedules.filter(matchesTerm);
	const matching = backups.filter(
		(backup) =>
			(!search.destination || backup.destinationId === search.destination) &&
			(!search.service || backup.serviceOwnerId === search.service) &&
			matchesTerm(backup),
	);
	const shown = matching
		.filter((backup) => !search.status || backup.status === search.status)
		.sort(compareBy(search.sort));

	return (
		<>
			<BackupsStats schedules={schedules} runs={backups} />
			<SearchBox
				search={search}
				onSearchChange={onSearchChange}
				placeholder="Search backups"
			/>
			{matchingSchedules.length > 0 && (
				<BackupSchedules schedules={matchingSchedules} />
			)}
			<section className="flex flex-col gap-3.5">
				<h2 className="text-sm font-medium">History</h2>
				{backups.length === 0 ? (
					<p className="text-sm text-muted-foreground">
						No runs yet. They show up here once a backup runs.
					</p>
				) : (
					<>
						<ListFilters
							search={search}
							onSearchChange={onSearchChange}
							statuses={[
								{ label: "All", count: matching.length },
								...CHIPS.map((status) => ({
									value: status,
									label: BACKUP_STATUS[status].label,
									count: matching.filter((b) => b.status === status).length,
								})),
							]}
							filters={[
								{
									key: "destination",
									label: "Destination",
									all: "All destinations",
									options: [...destinations].map(([value, label]) => ({
										value,
										label,
									})),
								},
								{
									key: "service",
									label: "Service",
									all: "All services",
									options: [...services].map(([value, label]) => ({
										value,
										label,
									})),
								},
							]}
						/>
						{shown.length === 0 ? (
							<EmptyState
								icon={SearchX}
								title="No backups match"
								action={
									<Button
										size="sm"
										variant="outline"
										onClick={() =>
											onSearchChange({
												q: undefined,
												status: undefined,
												destination: undefined,
												service: undefined,
											})
										}
									>
										Clear filters
									</Button>
								}
							/>
						) : (
							<ListTable
								className="max-lg:[&_:is(th,td):nth-child(3)]:hidden max-lg:[&_:is(th,td):nth-child(4)]:hidden"
								columns={COLUMNS.map((column) => (
									<SortHeader
										key={column.column}
										{...column}
										sort={search.sort}
										onSortChange={(sort) => onSearchChange({ sort })}
									/>
								))}
							>
								{shown.slice(0, limit).map((backup) => {
									const status =
										backup.status &&
										BACKUP_STATUS[backup.status as keyof typeof BACKUP_STATUS];
									return (
										<tr
											key={backup.deploymentId}
											title={new Date(backup.createdAt).toLocaleString()}
											className={cn(LIST_ROW, "relative")}
										>
											<td
												className={cn(
													LIST_TD,
													"whitespace-nowrap text-muted-foreground",
												)}
											>
												{formatDistanceToNow(new Date(backup.createdAt), {
													addSuffix: true,
												})}
											</td>
											<td className={LIST_TD}>
												<BackupService
													backup={backup}
													run={{
														backup: backup.id,
														deployment: backup.deploymentId,
													}}
												/>
											</td>
											<td className={cn(LIST_TD, "text-muted-foreground")}>
												{backup.destinationName}
											</td>
											<td
												className={cn(
													LIST_TD,
													"whitespace-nowrap text-muted-foreground tabular-nums",
												)}
											>
												{formatDeploymentDuration(
													backup.startedAt,
													backup.finishedAt,
													backup.status,
												)}
											</td>
											<td className={LIST_TD}>
												{status && (
													<StatusPill tone={status.tone}>
														{status.label}
													</StatusPill>
												)}
											</td>
										</tr>
									);
								})}
							</ListTable>
						)}
						{shown.length > limit && (
							<Button
								variant="outline"
								size="sm"
								className="self-center"
								onClick={() => setLimit(limit + PAGE_SIZE)}
							>
								Show more ({shown.length - limit} left)
							</Button>
						)}
					</>
				)}
			</section>
		</>
	);
};
