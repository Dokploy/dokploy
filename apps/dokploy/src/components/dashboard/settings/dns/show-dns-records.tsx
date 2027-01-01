import { parspackRecordTypes } from "@dokploy/server/utils/dns/parspack-options";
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
	Cloud,
	CloudOff,
	ListTree,
	PenBoxIcon,
	PlusIcon,
	Search,
	Trash2,
} from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { BillingLink } from "~/components/shared/alert-block";
import { DialogAction } from "~/components/shared/dialog-action";
import { EmptyState, ListLoader } from "~/components/shared/list-states";
import { Button } from "~/components/ui/button";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "~/components/ui/select";
import {
	Table,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
	TableRow,
} from "~/components/ui/table";
import {
	Tooltip,
	TooltipContent,
	TooltipTrigger,
} from "~/components/ui/tooltip";
import { cn } from "~/lib/utils";
import { api } from "~/utils/api";
import {
	DNS_RECORD_TYPES,
	DnsRecordPanel,
	type DnsRecordValue,
	PROXIABLE_TYPES,
} from "./dns-record-panel";
import { DnsRecordTypeBadge } from "./dns-record-type-badge";
import { DnsBreadcrumb } from "./show-dns-zones";

interface Props {
	dnsProviderId: string;
	zoneId: string;
}

const PAGE_SIZES = [10, 20, 50, 100];

const SortableHeader = ({
	column,
	title,
	className,
}: {
	column: {
		getIsSorted: () => false | "asc" | "desc";
		toggleSorting: (asc: boolean) => void;
	};
	title: string;
	className?: string;
}) => (
	<button
		type="button"
		className={cn(
			"app-label inline-flex items-center gap-1 hover:text-foreground",
			className,
		)}
		onClick={() => column.toggleSorting(column.getIsSorted() === "asc")}
	>
		{title}
		<ArrowUpDown className="size-3" />
	</button>
);

export const ShowDnsRecords = ({ dnsProviderId, zoneId }: Props) => {
	const utils = api.useUtils();
	const [isPanelOpen, setIsPanelOpen] = useState(false);
	const [editing, setEditing] = useState<DnsRecordValue | null>(null);
	const [deletingId, setDeletingId] = useState<string | null>(null);
	const [search, setSearch] = useState("");
	const [typeFilter, setTypeFilter] = useState("all");
	const [sorting, setSorting] = useState<SortingState>([
		{ id: "name", desc: false },
	]);
	const [pagination, setPagination] = useState<PaginationState>({
		pageIndex: 0,
		pageSize: 10,
	});

	const { data: provider } = api.dnsProvider.one.useQuery({ dnsProviderId });
	const { data: zones } = api.dnsProvider.listZones.useQuery({ dnsProviderId });
	const { data, isPending, isError, error } =
		api.dnsProvider.listRecords.useQuery(
			{ dnsProviderId, zoneId },
			{ retry: false },
		);
	const { data: permissions } = api.user.getPermissions.useQuery();
	const { mutateAsync: deleteRecord } =
		api.dnsProvider.deleteRecord.useMutation();

	const zoneName = zones?.find((zone) => zone.id === zoneId)?.name ?? "";
	const isCloudflare = provider?.providerType === "cloudflare";
	const isParspack = provider?.providerType === "parspack";
	const recordTypes: readonly string[] = isParspack
		? parspackRecordTypes
		: DNS_RECORD_TYPES;
	const canWrite = !!permissions?.dnsProvider.update;
	const canDelete = !!permissions?.dnsProvider.delete;

	const openEdit = (record: DnsRecordValue) => {
		setEditing(record);
		setIsPanelOpen(true);
	};

	const availableTypes = useMemo(
		() => [...new Set((data ?? []).map((record) => record.type))].sort(),
		[data],
	);

	const filteredRecords = useMemo(() => {
		const query = search.trim().toLowerCase();
		return (data ?? []).filter((record) => {
			if (typeFilter !== "all" && record.type !== typeFilter) return false;
			if (!query) return true;
			return (
				record.name.toLowerCase().includes(query) ||
				record.content.toLowerCase().includes(query) ||
				record.type.toLowerCase().includes(query)
			);
		});
	}, [data, search, typeFilter]);

	const handleDelete = async (record: DnsRecordValue) => {
		setDeletingId(record.id);
		await deleteRecord({ dnsProviderId, zoneId, recordId: record.id })
			.then(() => {
				toast.success("Record deleted");
				utils.dnsProvider.listRecords.invalidate({ dnsProviderId, zoneId });
				if (editing?.id === record.id) setIsPanelOpen(false);
			})
			.catch(() => {
				toast.error("Error deleting the record");
			})
			.finally(() => setDeletingId(null));
	};

	const columns = useMemo<ColumnDef<DnsRecordValue>[]>(
		() => [
			{
				accessorKey: "type",
				header: ({ column }) => <SortableHeader column={column} title="Type" />,
				cell: ({ row }) => <DnsRecordTypeBadge type={row.original.type} />,
			},
			{
				accessorKey: "name",
				header: ({ column }) => <SortableHeader column={column} title="Name" />,
				cell: ({ row }) => (
					<span
						className="block max-w-[22ch] truncate font-medium"
						title={row.original.name}
					>
						{row.original.name}
					</span>
				),
			},
			{
				accessorKey: "content",
				header: ({ column }) => (
					<SortableHeader column={column} title="Value" />
				),
				cell: ({ row }) => (
					<span
						className="block max-w-[32ch] truncate text-muted-foreground"
						title={row.original.content}
					>
						{row.original.content}
					</span>
				),
			},
			{
				accessorKey: "ttl",
				header: ({ column }) => <SortableHeader column={column} title="TTL" />,
				cell: ({ row }) => (
					<span className="text-xs text-muted-foreground tabular-nums">
						{row.original.ttl === 1 ? "Auto" : row.original.ttl}
					</span>
				),
			},
			...(isCloudflare
				? [
						{
							accessorKey: "proxied",
							header: ({ column }) => (
								<SortableHeader column={column} title="Proxy" />
							),
							cell: ({ row }) => {
								if (!PROXIABLE_TYPES.includes(row.original.type)) {
									return null;
								}
								const proxied = !!row.original.proxied;
								return (
									<Tooltip>
										<TooltipTrigger asChild>
											<span className="inline-flex">
												{proxied ? (
													<Cloud className="size-4 text-[#f6821f]" />
												) : (
													<CloudOff className="size-4 text-muted-foreground" />
												)}
												<span className="sr-only">
													{proxied ? "Proxied" : "DNS only"}
												</span>
											</span>
										</TooltipTrigger>
										<TooltipContent>
											{proxied ? "Proxied" : "DNS only"}
										</TooltipContent>
									</Tooltip>
								);
							},
						} satisfies ColumnDef<DnsRecordValue>,
					]
				: []),
			{
				id: "actions",
				enableSorting: false,
				header: () => <span className="sr-only">Actions</span>,
				cell: ({ row }) => {
					const record = row.original;
					const isEditable = recordTypes.includes(record.type);
					return (
						<div className="app-row-actions flex items-center justify-end">
							{canWrite && isEditable && (
								<Tooltip>
									<TooltipTrigger asChild>
										<Button
											variant="ghost"
											size="icon-sm"
											className="text-muted-foreground"
											onClick={() => openEdit(record)}
										>
											<PenBoxIcon className="size-4" />
											<span className="sr-only">Edit record</span>
										</Button>
									</TooltipTrigger>
									<TooltipContent>Edit record</TooltipContent>
								</Tooltip>
							)}
							{canDelete && (!isParspack || isEditable) && (
								<Tooltip>
									<DialogAction
										title="Delete Record"
										description={
											isParspack
												? `Remove "${record.content}" from the ${record.type} records for ${record.name}?`
												: `Delete the ${record.type} record "${record.name}"? This removes it from the DNS provider, not just from Dokploy.`
										}
										type="destructive"
										onClick={() => handleDelete(record)}
									>
										<TooltipTrigger asChild>
											<Button
												variant="ghost"
												size="icon-sm"
												className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
												isLoading={deletingId === record.id}
											>
												<Trash2 className="size-4" />
												<span className="sr-only">Delete record</span>
											</Button>
										</TooltipTrigger>
									</DialogAction>
									<TooltipContent>Delete record</TooltipContent>
								</Tooltip>
							)}
						</div>
					);
				},
			},
		],
		[
			canWrite,
			canDelete,
			deletingId,
			editing?.id,
			isCloudflare,
			recordTypes,
			isParspack,
		],
	);

	const pageCount = Math.max(
		1,
		Math.ceil(filteredRecords.length / pagination.pageSize),
	);
	const pageIndex = Math.min(pagination.pageIndex, pageCount - 1);

	const resetToFirstPage = () =>
		setPagination((previous) => ({ ...previous, pageIndex: 0 }));

	const table = useReactTable({
		data: filteredRecords,
		columns,
		getRowId: (row) => row.id,
		state: {
			sorting,
			pagination: { pageIndex, pageSize: pagination.pageSize },
		},
		onSortingChange: setSorting,
		onPaginationChange: setPagination,
		getCoreRowModel: getCoreRowModel(),
		getSortedRowModel: getSortedRowModel(),
		getPaginationRowModel: getPaginationRowModel(),
	});

	return (
		<div className="flex flex-col gap-4">
			<div className="flex flex-wrap items-center justify-between gap-3">
				<DnsBreadcrumb
					providerName={provider?.name}
					dnsProviderId={dnsProviderId}
					zoneName={zoneName || undefined}
				/>
				{canWrite && (
					<Button
						size="sm"
						onClick={() => {
							setEditing(null);
							setIsPanelOpen(true);
						}}
					>
						<PlusIcon className="size-4" />
						Add record
					</Button>
				)}
			</div>
			<div>
				{isError && (
					<p className="app-error">
						{error.message}
						<BillingLink message={error.message} />
					</p>
				)}
				<div
					className={cn(
						"flex flex-col-reverse lg:flex-row lg:items-start",
						isPanelOpen && "gap-4",
					)}
				>
					<div className="flex min-w-0 flex-1 flex-col gap-4">
						{isError ? null : isPending ? (
							<ListLoader rows={6} />
						) : data?.length === 0 ? (
							<EmptyState
								icon={ListTree}
								title="No records in this zone"
								description="Add an A or CNAME record to point this domain at a server."
							/>
						) : (
							<>
								<div className="flex flex-wrap items-center gap-2">
									<label className="app-field flex h-9 min-w-52 flex-1 items-center gap-2.5 border px-3">
										<Search className="size-3.5 shrink-0 text-muted-foreground/70" />
										<input
											type="search"
											placeholder="Search records"
											value={search}
											onChange={(e) => {
												setSearch(e.target.value);
												resetToFirstPage();
											}}
											className="min-w-0 flex-1 bg-transparent text-foreground outline-none placeholder:text-muted-foreground/70 [&::-webkit-search-cancel-button]:hidden"
										/>
									</label>
									<Select
										value={typeFilter}
										onValueChange={(value) => {
											setTypeFilter(value);
											resetToFirstPage();
										}}
									>
										<SelectTrigger className="h-9 w-36">
											<SelectValue />
										</SelectTrigger>
										<SelectContent>
											<SelectItem value="all">All types</SelectItem>
											{availableTypes.map((type) => (
												<SelectItem key={type} value={type}>
													{type}
												</SelectItem>
											))}
										</SelectContent>
									</Select>
								</div>

								<div className="overflow-hidden rounded-lg border">
									<Table>
										<TableHeader className="[&_tr]:border-b">
											{table.getHeaderGroups().map((headerGroup) => (
												<TableRow
													key={headerGroup.id}
													className="hover:bg-transparent"
												>
													{headerGroup.headers.map((header) => (
														<TableHead
															key={header.id}
															className={cn(
																"app-label h-10 px-4 font-normal",
																header.id === "actions" && "text-right",
															)}
														>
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
											{table.getRowModel().rows.length ? (
												table.getRowModel().rows.map((row) => {
													const isEditable = recordTypes.includes(
														row.original.type,
													);
													const isSelected =
														isPanelOpen && editing?.id === row.original.id;
													return (
														<TableRow
															key={row.id}
															data-state={isSelected ? "selected" : undefined}
															onClick={
																canWrite && isEditable
																	? () => openEdit(row.original)
																	: undefined
															}
															className={cn(
																"duration-150 ease-out",
																canWrite && isEditable && "cursor-pointer",
															)}
														>
															{row.getVisibleCells().map((cell) => (
																<TableCell
																	key={cell.id}
																	onClick={
																		cell.column.id === "actions"
																			? (event) => event.stopPropagation()
																			: undefined
																	}
																	className="px-4 py-2 text-[13px]"
																>
																	{flexRender(
																		cell.column.columnDef.cell,
																		cell.getContext(),
																	)}
																</TableCell>
															))}
														</TableRow>
													);
												})
											) : (
												<TableRow className="hover:bg-transparent">
													<TableCell
														colSpan={columns.length}
														className="h-24 text-center text-muted-foreground"
													>
														No records match your filters.
													</TableCell>
												</TableRow>
											)}
										</TableBody>
									</Table>
								</div>

								<div className="flex flex-wrap items-center justify-between gap-3 text-[13px] text-muted-foreground">
									<span>
										{filteredRecords.length}{" "}
										{filteredRecords.length === 1 ? "record" : "records"}
									</span>
									<div className="flex items-center gap-4">
										<Select
											value={String(pagination.pageSize)}
											onValueChange={(value) =>
												setPagination({ pageIndex: 0, pageSize: Number(value) })
											}
										>
											<SelectTrigger className="h-8 w-[110px]">
												<SelectValue />
											</SelectTrigger>
											<SelectContent>
												{PAGE_SIZES.map((size) => (
													<SelectItem key={size} value={String(size)}>
														{size} / page
													</SelectItem>
												))}
											</SelectContent>
										</Select>
										<button
											type="button"
											className="app-label hover:text-foreground disabled:opacity-40"
											onClick={() => table.previousPage()}
											disabled={!table.getCanPreviousPage()}
										>
											← Prev
										</button>
										<span className="whitespace-nowrap tabular-nums">
											{pageIndex + 1} / {pageCount}
										</span>
										<button
											type="button"
											className="app-label hover:text-foreground disabled:opacity-40"
											onClick={() => table.nextPage()}
											disabled={!table.getCanNextPage()}
										>
											Next →
										</button>
									</div>
								</div>
							</>
						)}
					</div>

					<div
						className={cn(
							"t-panel-track grid lg:shrink-0 lg:grid-rows-[1fr]",
							isPanelOpen
								? "grid-rows-[1fr] lg:grid-cols-[1fr]"
								: "grid-rows-[0fr] lg:grid-cols-[0fr]",
						)}
					>
						<div className="overflow-hidden">
							<div
								data-open={isPanelOpen}
								className="t-panel-slide-x w-full lg:w-[380px]"
							>
								{canWrite && (
									<DnsRecordPanel
										key={editing?.id ?? "new"}
										dnsProviderId={dnsProviderId}
										zoneId={zoneId}
										zoneName={zoneName}
										record={editing}
										onClose={() => setIsPanelOpen(false)}
									/>
								)}
							</div>
						</div>
					</div>
				</div>
			</div>
		</div>
	);
};
