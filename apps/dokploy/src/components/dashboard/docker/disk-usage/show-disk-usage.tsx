"use client";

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
import type { inferRouterOutputs } from "@trpc/server";
import {
	ArrowUpDown,
	Boxes,
	Database,
	HardDrive,
	Layers,
	Loader2,
	type LucideIcon,
	Trash2,
} from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import type { AppRouter } from "@/server/api/root";
import { DialogAction } from "~/components/shared/dialog-action";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import {
	Table,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
	TableRow,
} from "~/components/ui/table";
import { api } from "~/utils/api";

type DiskUsageItem =
	inferRouterOutputs<AppRouter>["dockerDiskUsage"]["getDiskUsage"][number];
type BuildCacheBase =
	inferRouterOutputs<AppRouter>["dockerDiskUsage"]["getBuildCache"][number];
type BuildCacheRow = BuildCacheBase & { key: string };

interface Props {
	serverId?: string;
}

const STAT_CARDS: { type: string; title: string; icon: LucideIcon }[] = [
	{ type: "Images", title: "Images", icon: Layers },
	{ type: "Containers", title: "Containers", icon: Boxes },
	{ type: "Local Volumes", title: "Volumes", icon: HardDrive },
	{ type: "Build Cache", title: "Build Cache", icon: Database },
];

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
		className="-ml-3 h-8"
		onClick={() => column.toggleSorting(column.getIsSorted() === "asc")}
	>
		{title}
		<ArrowUpDown className="ml-2 size-4" />
	</Button>
);

const StatCard = ({
	title,
	item,
	isLoading,
}: {
	icon: LucideIcon;
	title: string;
	item?: DiskUsageItem;
	isLoading: boolean;
}) => (
	<div className="flex min-w-0 flex-col gap-1">
		<span className="text-xs text-v2-muted">{title}</span>
		{isLoading ? (
			<Loader2 className="my-1.5 size-4 animate-spin text-v2-muted" />
		) : (
			<>
				<span className="text-lg font-medium tabular-nums">
					{item?.size ?? "—"}
				</span>
				<span className="truncate text-xs text-v2-muted">
					{item?.totalCount ?? 0} total · {item?.active ?? 0} active ·{" "}
					{item?.reclaimable ?? "—"} reclaimable
				</span>
			</>
		)}
	</div>
);

export const ShowDiskUsage = ({ serverId }: Props) => {
	const utils = api.useUtils();
	const [sorting, setSorting] = useState<SortingState>([
		{ id: "Size", desc: true },
	]);
	const [globalFilter, setGlobalFilter] = useState("");
	const [pagination, setPagination] = useState<PaginationState>({
		pageIndex: 0,
		pageSize: 10,
	});

	const { data: diskUsage, isLoading: isLoadingDiskUsage } =
		api.dockerDiskUsage.getDiskUsage.useQuery({ serverId });
	const { data: buildCache, isLoading: isLoadingBuildCache } =
		api.dockerDiskUsage.getBuildCache.useQuery({ serverId });
	const { mutateAsync: pruneBuildCache, isPending: isPruning } =
		api.dockerDiskUsage.pruneBuildCache.useMutation();

	const usageByType = useMemo(
		() => new Map((diskUsage ?? []).map((item) => [item.type, item])),
		[diskUsage],
	);

	const rows = useMemo<BuildCacheRow[]>(
		() =>
			(buildCache ?? []).map((entry) => ({
				...entry,
				key: entry.id,
			})),
		[buildCache],
	);

	const filteredData = useMemo(() => {
		if (!globalFilter.trim()) {
			return rows;
		}
		const query = globalFilter.toLowerCase();
		return rows.filter(
			(entry) =>
				entry.id.toLowerCase().includes(query) ||
				entry.description.toLowerCase().includes(query) ||
				entry.type.toLowerCase().includes(query),
		);
	}, [rows, globalFilter]);

	const handlePrune = async () => {
		try {
			await pruneBuildCache({ serverId });
			toast.success("Build cache pruned");
			await Promise.all([
				utils.dockerDiskUsage.getBuildCache.invalidate(),
				utils.dockerDiskUsage.getDiskUsage.invalidate(),
			]);
		} catch (error) {
			toast.error("Error pruning build cache", {
				description: error instanceof Error ? error.message : "Unknown error",
			});
		}
	};

	const columns = useMemo<ColumnDef<BuildCacheRow>[]>(
		() => [
			{
				accessorKey: "id",
				header: ({ column }) => (
					<SortableHeader column={column} title="Cache ID" />
				),
				cell: ({ row }) => (
					<span className="font-mono text-xs text-muted-foreground">
						{row.original.id.slice(0, 16)}
					</span>
				),
			},
			{
				accessorKey: "type",
				header: ({ column }) => <SortableHeader column={column} title="Type" />,
				cell: ({ row }) => (
					<span className="text-xs text-v2-muted">{row.original.type}</span>
				),
			},
			{
				accessorKey: "description",
				header: "Description",
				enableSorting: false,
				cell: ({ row }) => (
					<div
						className="max-w-[360px] truncate text-xs text-muted-foreground"
						title={row.original.description}
					>
						{row.original.description || "-"}
					</div>
				),
			},
			{
				id: "Size",
				accessorFn: (entry) => entry.sizeBytes,
				header: ({ column }) => <SortableHeader column={column} title="Size" />,
				cell: ({ row }) => (
					<span className="text-xs text-v2-muted">{row.original.size}</span>
				),
			},
			{
				id: "created",
				accessorKey: "createdSince",
				header: "Created",
				enableSorting: false,
				cell: ({ row }) => (
					<span className="text-xs text-muted-foreground whitespace-nowrap">
						{row.original.createdSince}
					</span>
				),
			},
			{
				id: "lastUsed",
				accessorKey: "lastUsedSince",
				header: "Last Used",
				enableSorting: false,
				cell: ({ row }) => (
					<span className="text-xs text-muted-foreground whitespace-nowrap">
						{row.original.lastUsedSince}
					</span>
				),
			},
			{
				accessorKey: "usageCount",
				header: ({ column }) => (
					<SortableHeader column={column} title="Usage" />
				),
				cell: ({ row }) => (
					<span className="text-muted-foreground">
						{row.original.usageCount}
					</span>
				),
			},
			{
				id: "flags",
				enableSorting: false,
				header: "Flags",
				cell: ({ row }) => (
					<div className="flex gap-1">
						{row.original.inUse && (
							<span className="text-xs text-emerald-500">in use</span>
						)}
						{row.original.shared && (
							<span className="text-xs text-v2-muted">shared</span>
						)}
					</div>
				),
			},
		],
		[],
	);

	const table = useReactTable({
		data: filteredData,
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
		<div className="flex w-full flex-col gap-4">
			<div className="grid grid-cols-2 gap-x-6 gap-y-4 rounded-lg border border-v2-line-2 p-4 lg:grid-cols-4">
				{STAT_CARDS.map((stat) => (
					<StatCard
						key={stat.type}
						icon={stat.icon}
						title={stat.title}
						item={usageByType.get(stat.type)}
						isLoading={isLoadingDiskUsage}
					/>
				))}
			</div>
			<section className="flex flex-col gap-3">
				<div className="flex flex-wrap items-center gap-2">
					<h3 className="v2-label mr-2">Build cache</h3>
					{!!buildCache?.length && (
						<div className="w-full max-w-xs">
							<Input
								placeholder="Search by id, type or description"
								value={globalFilter}
								onChange={(e) => setGlobalFilter(e.target.value)}
							/>
						</div>
					)}
					<DialogAction
						type="destructive"
						title="Prune build cache"
						description="This will remove all build cache entries that are not currently in use. This action cannot be undone."
						onClick={handlePrune}
						disabled={isPruning}
					>
						<Button
							variant="outline"
							size="sm"
							className="ml-auto"
							disabled={isPruning}
						>
							<Trash2 className="size-3.5" />
							Prune
						</Button>
					</DialogAction>
				</div>
				{isLoadingBuildCache ? (
					<div className="flex flex-row gap-2 items-center justify-center text-sm text-muted-foreground py-10">
						<span>Loading...</span>
						<Loader2 className="animate-spin size-4" />
					</div>
				) : !buildCache?.length ? (
					<div className="flex w-full flex-col items-center justify-center gap-4 rounded-lg border border-dashed p-8">
						<div className="rounded-full bg-muted p-4">
							<Database className="size-10 text-muted-foreground" />
						</div>
						<div className="space-y-1 text-center">
							<p className="text-sm font-medium">No build cache found</p>
							<p className="max-w-sm text-sm text-muted-foreground">
								Layers cached by "docker build" on this server will appear here.
							</p>
						</div>
					</div>
				) : (
					<>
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
									{table.getRowModel().rows?.length ? (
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
												No build cache entries match your filters.
											</TableCell>
										</TableRow>
									)}
								</TableBody>
							</Table>
						</div>
						{table.getPageCount() > 1 && (
							<div className="flex items-center justify-end gap-4">
								<span className="text-sm text-muted-foreground">
									Page {table.getState().pagination.pageIndex + 1} of{" "}
									{table.getPageCount()}
								</span>
								<div className="flex gap-2">
									<Button
										variant="outline"
										size="sm"
										onClick={() => table.previousPage()}
										disabled={!table.getCanPreviousPage()}
									>
										Previous
									</Button>
									<Button
										variant="outline"
										size="sm"
										onClick={() => table.nextPage()}
										disabled={!table.getCanNextPage()}
									>
										Next
									</Button>
								</div>
							</div>
						)}
					</>
				)}
			</section>
		</div>
	);
};
