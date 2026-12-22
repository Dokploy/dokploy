import {
	type ColumnDef,
	flexRender,
	getCoreRowModel,
	getPaginationRowModel,
	getSortedRowModel,
	type PaginationState,
	type SortingState,
	useReactTable,
} from "@tanstack/react-table";
import {
	ArrowUpDown,
	ChevronLeft,
	ChevronRight,
	RefreshCw,
} from "lucide-react";
import { useMemo, useState } from "react";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "~/components/ui/select";
import { Skeleton } from "~/components/ui/skeleton";
import { Switch } from "~/components/ui/switch";
import {
	Table,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
	TableRow,
} from "~/components/ui/table";
import { cn } from "~/lib/utils";
import { api, type RouterOutputs } from "~/utils/api";

interface Props {
	serverId?: string;
}

type DockerEvent = RouterOutputs["docker"]["getEvents"]["events"][number];
type EventRow = DockerEvent & { key: string };

const RANGE_OPTIONS = [
	{ label: "Last 5 minutes", value: 5 },
	{ label: "Last 15 minutes", value: 15 },
	{ label: "Last hour", value: 60 },
	{ label: "Last 6 hours", value: 360 },
	{ label: "Last 24 hours", value: 1440 },
];

type BadgeVariant = "blue" | "green" | "yellow" | "orange" | "red" | "blank";

const TYPE_VARIANTS: Record<string, BadgeVariant> = {
	container: "blue",
	image: "green",
	volume: "yellow",
	network: "orange",
	service: "blue",
	node: "orange",
};

const ACTION_VARIANTS: Record<string, BadgeVariant> = {
	create: "green",
	start: "green",
	pull: "green",
	connect: "green",
	die: "red",
	destroy: "red",
	kill: "red",
	stop: "red",
	remove: "red",
	disconnect: "red",
	pause: "yellow",
	unpause: "yellow",
};

const getTypeVariant = (type?: string): BadgeVariant =>
	(type && TYPE_VARIANTS[type]) || "blank";

const getActionVariant = (action?: string): BadgeVariant =>
	(action && ACTION_VARIANTS[action]) || "blank";

const getResource = (event: DockerEvent) =>
	event.Actor?.Attributes?.name ?? event.Actor?.ID ?? "-";

const getAttributesText = (event: DockerEvent) => {
	const attributes = Object.entries(event.Actor?.Attributes ?? {}).filter(
		([key]) => key !== "name",
	);
	return attributes.map(([key, value]) => `${key}=${value}`).join(" ") || "-";
};

const SortableHeader = ({
	column,
	title,
}: {
	column: {
		getIsSorted: () => false | "asc" | "desc";
		toggleSorting: (asc: boolean) => void;
	};
	title: string;
}) => (
	<Button
		variant="ghost"
		size="sm"
		className="-ml-2 h-7 px-2 text-xs font-normal text-muted-foreground"
		onClick={() => column.toggleSorting(column.getIsSorted() === "asc")}
	>
		{title}
		<ArrowUpDown className="size-3" />
	</Button>
);

export const ShowDockerEvents = ({ serverId }: Props) => {
	const [minutes, setMinutes] = useState(15);
	const [search, setSearch] = useState("");
	const [hideHealthChecks, setHideHealthChecks] = useState(true);
	const [sorting, setSorting] = useState<SortingState>([
		{ id: "time", desc: true },
	]);
	const [pagination, setPagination] = useState<PaginationState>({
		pageIndex: 0,
		pageSize: 15,
	});

	const { data, isLoading, isRefetching, refetch, error } =
		api.docker.getEvents.useQuery({
			serverId,
			minutes,
		});

	const events = useMemo<EventRow[]>(
		() =>
			(data?.events ?? []).map((event, index) => ({
				...event,
				key: `${event.time}-${event.Action}-${index}`,
			})),
		[data],
	);

	const filteredEvents = useMemo(() => {
		const visible = hideHealthChecks
			? events.filter((event) => !event.Action?.startsWith("exec_"))
			: events;
		if (!search.trim()) return visible;
		const query = search.toLowerCase();
		return visible.filter((event) => {
			return (
				event.Type?.toLowerCase().includes(query) ||
				event.Action?.toLowerCase().includes(query) ||
				event.Actor?.Attributes?.name?.toLowerCase().includes(query) ||
				event.Actor?.ID?.toLowerCase().includes(query)
			);
		});
	}, [events, search, hideHealthChecks]);

	const columns = useMemo<ColumnDef<EventRow>[]>(
		() => [
			{
				id: "time",
				accessorFn: (event) => event.time ?? 0,
				header: ({ column }) => <SortableHeader column={column} title="Time" />,
				cell: ({ row }) => (
					<span className="text-xs text-muted-foreground whitespace-nowrap">
						{row.original.time
							? new Date(row.original.time * 1000).toLocaleTimeString()
							: "-"}
					</span>
				),
			},
			{
				id: "action",
				accessorFn: (event) => event.Action ?? "",
				header: ({ column }) => (
					<SortableHeader column={column} title="Event" />
				),
				cell: ({ row }) => (
					<div className="flex max-w-[420px] items-baseline gap-2 text-xs">
						<span className="shrink-0 text-muted-foreground">
							{row.original.Type ?? "unknown"}
						</span>
						<span
							className={cn(
								"truncate",
								getActionVariant(row.original.Action) === "red"
									? "text-destructive"
									: "text-foreground",
							)}
							title={row.original.Action}
						>
							{row.original.Action ?? "-"}
						</span>
					</div>
				),
			},
			{
				id: "resource",
				accessorFn: (event) => getResource(event),
				header: ({ column }) => (
					<SortableHeader column={column} title="Resource" />
				),
				cell: ({ row }) => {
					const resource = getResource(row.original);
					return (
						<div
							className="max-w-[320px] truncate text-xs text-muted-foreground"
							title={getAttributesText(row.original) || resource}
						>
							{resource}
						</div>
					);
				},
			},
		],
		[],
	);

	const table = useReactTable({
		data: filteredEvents,
		columns,
		getRowId: (row) => row.key,
		state: {
			sorting,
			pagination,
		},
		onSortingChange: setSorting,
		onPaginationChange: setPagination,
		getCoreRowModel: getCoreRowModel(),
		getSortedRowModel: getSortedRowModel(),
		getPaginationRowModel: getPaginationRowModel(),
	});

	return (
		<div className="flex w-full flex-col gap-3">
			{error && <p className="text-sm text-destructive">{error.message}</p>}
			<div className="flex flex-wrap items-center gap-2">
				<div className="w-full max-w-xs">
					<Input
						placeholder="Filter by type, action or name"
						value={search}
						onChange={(e) => {
							setSearch(e.target.value);
							setPagination((prev) => ({ ...prev, pageIndex: 0 }));
						}}
					/>
				</div>
				<div className="ml-auto flex items-center gap-2">
					<Switch
						id="hide-health-checks"
						checked={hideHealthChecks}
						onCheckedChange={setHideHealthChecks}
					/>
					<label
						htmlFor="hide-health-checks"
						className="text-xs text-muted-foreground"
					>
						Hide health checks
					</label>
				</div>
				<Select
					value={String(minutes)}
					onValueChange={(value) => setMinutes(Number(value))}
				>
					<SelectTrigger className="w-[160px]">
						<SelectValue />
					</SelectTrigger>
					<SelectContent>
						{RANGE_OPTIONS.map((option) => (
							<SelectItem key={option.value} value={String(option.value)}>
								{option.label}
							</SelectItem>
						))}
					</SelectContent>
				</Select>
				<Button
					variant="outline"
					size="icon"
					aria-label="Refresh"
					onClick={() => refetch()}
					disabled={isRefetching}
				>
					<RefreshCw className={cn("size-4", isRefetching && "animate-spin")} />
				</Button>
			</div>
			<div className="rounded-md border overflow-x-auto">
				<Table>
					<TableHeader>
						{table.getHeaderGroups().map((headerGroup) => (
							<TableRow key={headerGroup.id}>
								{headerGroup.headers.map((header) => (
									<TableHead key={header.id}>
										{header.isPlaceholder
											? null
											: flexRender(
													header.column.columnDef.header,
													header.getContext(),
												)}
									</TableHead>
								))}
							</TableRow>
						))}
					</TableHeader>
					<TableBody>
						{isLoading ? (
							Array.from({ length: 6 }, (_, i) => (
								<TableRow key={i} style={{ opacity: 1 - i * 0.14 }}>
									<TableCell>
										<Skeleton className="h-3 w-28" />
									</TableCell>
									<TableCell>
										<Skeleton className="h-3 w-36" />
									</TableCell>
									<TableCell>
										<Skeleton className="h-3 w-44" />
									</TableCell>
								</TableRow>
							))
						) : table.getRowModel().rows?.length ? (
							table.getRowModel().rows.map((row) => (
								<TableRow key={row.id}>
									{row.getVisibleCells().map((cell) => (
										<TableCell key={cell.id}>
											{flexRender(
												cell.column.columnDef.cell,
												cell.getContext(),
											)}
										</TableCell>
									))}
								</TableRow>
							))
						) : (
							<TableRow>
								<TableCell
									colSpan={columns.length}
									className="h-24 text-center text-muted-foreground"
								>
									{hideHealthChecks && events.length > 0
										? "Only health checks in this range."
										: "No events in this range."}
								</TableCell>
							</TableRow>
						)}
					</TableBody>
				</Table>
			</div>
			{table.getPageCount() > 1 && (
				<div className="flex items-center justify-end gap-4">
					<span className="text-xs text-muted-foreground">
						Page {table.getState().pagination.pageIndex + 1} of{" "}
						{table.getPageCount()}
					</span>
					<div className="flex gap-2">
						<Button
							variant="outline"
							size="xs"
							onClick={() => table.previousPage()}
							disabled={!table.getCanPreviousPage()}
						>
							<ChevronLeft />
							Previous
						</Button>
						<Button
							variant="outline"
							size="xs"
							onClick={() => table.nextPage()}
							disabled={!table.getCanNextPage()}
						>
							Next
							<ChevronRight />
						</Button>
					</div>
				</div>
			)}
		</div>
	);
};
