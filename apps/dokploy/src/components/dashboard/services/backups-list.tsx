import { Link } from "@tanstack/react-router";
import { DatabaseBackup, SearchX, ServerIcon } from "lucide-react";
import { useState } from "react";
import {
	EmptyState,
	LIST_ROW,
	LIST_TD,
	ListLoader,
	ListTable,
	StatusPill,
} from "~/components/shared/list-states";
import { ServiceTypeIcon } from "~/components/shared/service-type-icon";
import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";
import { api, type RouterOutputs } from "~/utils/api";
import { ListFilters } from "./list-filters";
import type { ListProps } from "./services-page";
import { SortHeader } from "./sort-header";

type Backup = RouterOutputs["overview"]["backups"][number];

const PAGE_SIZE = 100;

const STATUS = {
	done: { label: "Successful", tone: "success" },
	running: { label: "Running", tone: "warning" },
	error: { label: "Failed", tone: "error" },
	cancelled: { label: "Cancelled", tone: "muted" },
} as const;
const CHIPS = ["done", "running", "error"] as const;

const KIND_LABEL = { backup: "Database", volumeBackup: "Volume" };

const COLUMNS = [
	{ column: "date", label: "Date", first: "desc" },
	{ column: "service", label: "Service", first: "asc" },
	{ column: "destination", label: "Destination", first: "asc" },
	{ column: "kind", label: "Kind", first: "asc" },
	{ column: "status", label: "Status", first: "asc" },
] as const;

const SORT_VALUE: Record<string, (backup: Backup) => string> = {
	date: (backup) => backup.createdAt,
	service: (backup) => backup.serviceName,
	destination: (backup) => backup.destinationName,
	kind: (backup) => KIND_LABEL[backup.kind],
	status: (backup) => backup.status ?? "",
};

const compareBy = (sort = "date-desc") => {
	const [column = "date", direction] = sort.split("-");
	const value = SORT_VALUE[column] ?? ((backup: Backup) => backup.createdAt);
	const sign = direction === "desc" ? -1 : 1;
	return (a: Backup, b: Backup) =>
		sign * value(a).localeCompare(value(b)) ||
		b.createdAt.localeCompare(a.createdAt);
};

const BackupIcon = ({ backup }: { backup: Backup }) => {
	const type = backup.databaseType ?? backup.serviceOwnerType;
	return type === "web-server" ? (
		<ServerIcon className="size-5 shrink-0" />
	) : (
		<ServiceTypeIcon type={type as never} className="size-5 shrink-0" />
	);
};

export const BackupsList = ({ search, onSearchChange }: ListProps) => {
	const {
		data: backups,
		isPending,
		error,
	} = api.overview.backups.useQuery(undefined, { refetchInterval: 30000 });
	const [limit, setLimit] = useState(PAGE_SIZE);

	if (isPending) return <ListLoader rows={6} />;
	if (error) {
		return <p className="text-sm text-destructive">{error.message}</p>;
	}
	if (backups.length === 0) {
		return (
			<EmptyState
				icon={DatabaseBackup}
				title="No backups yet"
				description="Backups show up here once they run."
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
	const matching = backups.filter(
		(backup) =>
			(!search.destination || backup.destinationId === search.destination) &&
			(!search.service || backup.serviceOwnerId === search.service) &&
			[backup.serviceName, backup.destinationName].some((value) =>
				value.toLowerCase().includes(term),
			),
	);
	const shown = matching
		.filter((backup) => !search.status || backup.status === search.status)
		.sort(compareBy(search.sort));

	return (
		<>
			<ListFilters
				search={search}
				onSearchChange={onSearchChange}
				placeholder="Search backups"
				statuses={[
					{ label: "All", count: matching.length },
					...CHIPS.map((status) => ({
						value: status,
						label: STATUS[status].label,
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
						options: [...services].map(([value, label]) => ({ value, label })),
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
							backup.status && STATUS[backup.status as keyof typeof STATUS];
						return (
							<tr key={backup.deploymentId} className={LIST_ROW}>
								<td
									className={cn(
										LIST_TD,
										"whitespace-nowrap text-muted-foreground",
									)}
								>
									{new Date(backup.createdAt).toLocaleString()}
								</td>
								<td className={LIST_TD}>
									<div className="flex items-center gap-3 text-sm font-medium">
										<BackupIcon backup={backup} />
										{backup.projectId && backup.serviceOwnerId ? (
											<Link
												to="/project/$projectId"
												params={{ projectId: backup.projectId }}
												search={{
													environmentId: backup.environmentId ?? undefined,
													service: backup.serviceOwnerId,
													tab:
														backup.kind === "backup"
															? "backups"
															: "volume-backups",
												}}
												className="hover:underline"
											>
												{backup.serviceName}
											</Link>
										) : (
											backup.serviceName
										)}
									</div>
								</td>
								<td className={cn(LIST_TD, "text-muted-foreground")}>
									{backup.destinationName}
								</td>
								<td className={cn(LIST_TD, "text-muted-foreground")}>
									{KIND_LABEL[backup.kind]}
								</td>
								<td className={LIST_TD}>
									{status && (
										<StatusPill tone={status.tone}>{status.label}</StatusPill>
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
	);
};
