import type { AuditLog } from "@dokploy/server/db/schema";
import {
	type ColumnDef,
	flexRender,
	getCoreRowModel,
	getSortedRowModel,
	type SortingState,
	useReactTable,
	type VisibilityState,
} from "@tanstack/react-table";
import { endOfDay, format } from "date-fns";
import {
	CalendarIcon,
	ChevronLeft,
	ChevronRight,
	ClipboardList,
	Columns3,
	Search,
	X,
} from "lucide-react";
import React from "react";
import type { DateRange } from "react-day-picker";
import { EmptyState, ListLoader } from "~/components/shared/list-states";
import { Button } from "~/components/ui/button";
import { Calendar } from "~/components/ui/calendar";
import {
	DropdownMenu,
	DropdownMenuCheckboxItem,
	DropdownMenuContent,
	DropdownMenuTrigger,
} from "~/components/ui/dropdown-menu";
import {
	Popover,
	PopoverContent,
	PopoverTrigger,
} from "~/components/ui/popover";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "~/components/ui/select";
import {
	type AuditLogQueryFilters,
	ExportAuditLogs,
} from "./export-audit-logs";

const ACTION_OPTIONS = [
	{ value: "create", label: "Created" },
	{ value: "update", label: "Updated" },
	{ value: "delete", label: "Deleted" },
	{ value: "deploy", label: "Deployed" },
	{ value: "cancel", label: "Cancelled" },
	{ value: "redeploy", label: "Redeployed" },
	{ value: "login", label: "Login" },
	{ value: "logout", label: "Logout" },
	{ value: "download", label: "Downloaded" },
];

const RESOURCE_OPTIONS = [
	{ value: "project", label: "Projects" },
	{ value: "service", label: "Applications / Services" },
	{ value: "environment", label: "Environments" },
	{ value: "deployment", label: "Deployments" },
	{ value: "user", label: "Users" },
	{ value: "invitation", label: "Invitations" },
	{ value: "customRole", label: "Custom Roles" },
	{ value: "domain", label: "Domains" },
	{ value: "certificate", label: "Certificates" },
	{ value: "registry", label: "Registries" },
	{ value: "server", label: "Remote Servers" },
	{ value: "sshKey", label: "SSH Keys" },
	{ value: "gitProvider", label: "Git Providers" },
	{ value: "notification", label: "Notifications" },
	{ value: "settings", label: "Settings" },
	{ value: "session", label: "Sessions (Login/Logout)" },
];

const PAGE_SIZE_OPTIONS = [25, 50, 100, 200];

type AuditAction =
	| "create"
	| "update"
	| "delete"
	| "deploy"
	| "cancel"
	| "redeploy"
	| "login"
	| "logout"
	| "download";
type AuditResourceType =
	| "project"
	| "service"
	| "environment"
	| "deployment"
	| "user"
	| "invitation"
	| "customRole"
	| "domain"
	| "certificate"
	| "registry"
	| "server"
	| "sshKey"
	| "gitProvider"
	| "notification"
	| "settings"
	| "session";

export interface AuditLogFilters {
	userEmail: string;
	resourceName: string;
	action: AuditAction | "";
	resourceType: AuditResourceType | "";
	dateRange: DateRange | undefined;
}

interface DataTableProps {
	columns: ColumnDef<AuditLog>[];
	data: AuditLog[];
	total: number;
	exportLimit?: number;
	pageIndex: number;
	pageSize: number;
	filters: AuditLogFilters;
	appliedFilters: AuditLogQueryFilters;
	onPageChange: (page: number) => void;
	onPageSizeChange: (size: number) => void;
	onFilterChange: <K extends keyof AuditLogFilters>(
		key: K,
		value: AuditLogFilters[K],
	) => void;
	isLoading?: boolean;
}

export function DataTable({
	columns,
	data,
	total,
	exportLimit,
	pageIndex,
	pageSize,
	filters,
	appliedFilters,
	onPageChange,
	onPageSizeChange,
	onFilterChange,
	isLoading,
}: DataTableProps) {
	const [sorting, setSorting] = React.useState<SortingState>([
		{ id: "createdAt", desc: true },
	]);
	const [columnVisibility, setColumnVisibility] =
		React.useState<VisibilityState>({});

	const table = useReactTable({
		data,
		columns,
		onSortingChange: setSorting,
		getCoreRowModel: getCoreRowModel(),
		getSortedRowModel: getSortedRowModel(),
		onColumnVisibilityChange: setColumnVisibility,
		manualPagination: true,
		manualFiltering: true,
		rowCount: total,
		state: {
			sorting,
			columnVisibility,
		},
	});

	const pageCount = Math.ceil(total / pageSize);
	const hasFilters =
		filters.userEmail ||
		filters.resourceName ||
		filters.action ||
		filters.resourceType ||
		filters.dateRange;

	return (
		<div className="flex w-full flex-col gap-3">
			<div className="flex items-center gap-2 flex-wrap">
				<label className="app-field flex h-8 w-[150px] items-center gap-2 border px-2.5 text-sm">
					<Search className="size-3.5 shrink-0 text-muted-foreground/70" />
					<input
						type="search"
						placeholder="Search user"
						value={filters.userEmail}
						onChange={(e) => onFilterChange("userEmail", e.target.value)}
						className="min-w-0 flex-1 bg-transparent text-foreground outline-none placeholder:text-muted-foreground/70 [&::-webkit-search-cancel-button]:hidden"
					/>
				</label>
				<label className="app-field flex h-8 w-[150px] items-center gap-2 border px-2.5 text-sm">
					<Search className="size-3.5 shrink-0 text-muted-foreground/70" />
					<input
						type="search"
						placeholder="Search name"
						value={filters.resourceName}
						onChange={(e) => onFilterChange("resourceName", e.target.value)}
						className="min-w-0 flex-1 bg-transparent text-foreground outline-none placeholder:text-muted-foreground/70 [&::-webkit-search-cancel-button]:hidden"
					/>
				</label>
				<Select
					value={filters.action || "__all__"}
					onValueChange={(value) =>
						onFilterChange(
							"action",
							value === "__all__" ? "" : (value as AuditAction),
						)
					}
				>
					<SelectTrigger size="sm" className="w-[130px] data-[size=sm]:h-8">
						<SelectValue placeholder="All actions" />
					</SelectTrigger>
					<SelectContent>
						<SelectItem value="__all__">All actions</SelectItem>
						{ACTION_OPTIONS.map((opt) => (
							<SelectItem key={opt.value} value={opt.value}>
								{opt.label}
							</SelectItem>
						))}
					</SelectContent>
				</Select>
				<Select
					value={filters.resourceType || "__all__"}
					onValueChange={(value) =>
						onFilterChange(
							"resourceType",
							value === "__all__" ? "" : (value as AuditResourceType),
						)
					}
				>
					<SelectTrigger size="sm" className="w-[140px] data-[size=sm]:h-8">
						<SelectValue placeholder="All resources" />
					</SelectTrigger>
					<SelectContent>
						<SelectItem value="__all__">All resources</SelectItem>
						{RESOURCE_OPTIONS.map((opt) => (
							<SelectItem key={opt.value} value={opt.value}>
								{opt.label}
							</SelectItem>
						))}
					</SelectContent>
				</Select>
				<Popover>
					<PopoverTrigger asChild>
						<Button variant="outline" size="sm" className="h-8 font-normal">
							<CalendarIcon className="size-3.5" />
							{filters.dateRange?.from ? (
								filters.dateRange.to ? (
									`${format(filters.dateRange.from, "MMM d")} – ${format(filters.dateRange.to, "MMM d, yyyy")}`
								) : (
									format(filters.dateRange.from, "MMM d, yyyy")
								)
							) : (
								<span className="text-muted-foreground">Date range</span>
							)}
						</Button>
					</PopoverTrigger>
					<PopoverContent className="w-auto p-0" align="start">
						<Calendar
							mode="range"
							selected={filters.dateRange}
							onSelect={(range) =>
								onFilterChange(
									"dateRange",
									range?.to ? { ...range, to: endOfDay(range.to) } : range,
								)
							}
							numberOfMonths={window.innerWidth < 640 ? 1 : 2}
							autoFocus
						/>
					</PopoverContent>
				</Popover>
				{hasFilters && (
					<Button
						variant="ghost"
						size="sm"
						onClick={() => {
							onFilterChange("userEmail", "");
							onFilterChange("resourceName", "");
							onFilterChange("action", "");
							onFilterChange("resourceType", "");
							onFilterChange("dateRange", undefined);
						}}
						className="h-8 text-muted-foreground"
					>
						<X className="size-3.5" />
						Clear
					</Button>
				)}
				<div className="ml-auto flex items-center gap-2">
					<ExportAuditLogs
						filters={appliedFilters}
						total={total}
						exportLimit={exportLimit}
					/>
					<DropdownMenu>
						<DropdownMenuTrigger asChild>
							<Button
								variant="outline"
								size="icon-sm"
								className="size-8"
								aria-label="Columns"
								title="Columns"
							>
								<Columns3 className="size-3.5" />
							</Button>
						</DropdownMenuTrigger>
						<DropdownMenuContent align="end">
							{table
								.getAllColumns()
								.filter((col) => col.getCanHide())
								.map((col) => (
									<DropdownMenuCheckboxItem
										key={col.id}
										checked={col.getIsVisible()}
										onCheckedChange={(value) => col.toggleVisibility(!!value)}
									>
										{(col.columnDef.meta as { label?: string } | undefined)
											?.label ?? col.id}
									</DropdownMenuCheckboxItem>
								))}
						</DropdownMenuContent>
					</DropdownMenu>
				</div>
			</div>

			{isLoading ? (
				<ListLoader rows={6} />
			) : total === 0 && !hasFilters ? (
				<EmptyState
					icon={ClipboardList}
					title="No activity yet"
					description="Actions by members of this organization will show up here."
				/>
			) : (
				<div className="overflow-x-auto rounded-lg border border-border">
					<table className="w-full text-left text-[13px]">
						<thead>
							{table.getHeaderGroups().map((headerGroup) => (
								<tr key={headerGroup.id}>
									{headerGroup.headers.map((header) => (
										<th
											key={header.id}
											className="app-label whitespace-nowrap border-border border-b px-4 py-2.5 font-normal"
										>
											{header.isPlaceholder
												? null
												: flexRender(
														header.column.columnDef.header,
														header.getContext(),
													)}
										</th>
									))}
								</tr>
							))}
						</thead>
						<tbody>
							{table.getRowModel().rows.length ? (
								table.getRowModel().rows.map((row) => (
									<tr
										key={row.id}
										className="transition-colors hover:bg-muted [&:last-child>td]:border-b-0"
									>
										{row.getVisibleCells().map((cell) => (
											<td
												key={cell.id}
												className="whitespace-nowrap border-border border-b px-4 py-2 align-middle"
											>
												{flexRender(
													cell.column.columnDef.cell,
													cell.getContext(),
												)}
											</td>
										))}
									</tr>
								))
							) : (
								<tr>
									<td
										colSpan={columns.length}
										className="px-4 py-10 text-center text-muted-foreground"
									>
										No entries match these filters.
									</td>
								</tr>
							)}
						</tbody>
					</table>
				</div>
			)}

			{!isLoading && total > 0 && (
				<div className="flex flex-wrap items-center justify-between gap-3 text-xs text-muted-foreground">
					<span className="tabular-nums">
						{total} {total === 1 ? "entry" : "entries"}
					</span>
					<div className="flex items-center gap-1">
						<Select
							value={String(pageSize)}
							onValueChange={(value) => onPageSizeChange(Number(value))}
						>
							<SelectTrigger
								size="sm"
								className="mr-2 w-[110px] data-[size=sm]:h-8"
							>
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								{PAGE_SIZE_OPTIONS.map((size) => (
									<SelectItem key={size} value={String(size)}>
										{size} / page
									</SelectItem>
								))}
							</SelectContent>
						</Select>
						<Button
							variant="ghost"
							size="xs"
							onClick={() => onPageChange(pageIndex - 1)}
							disabled={pageIndex === 0}
						>
							<ChevronLeft />
							Previous
						</Button>
						<span className="whitespace-nowrap px-1 tabular-nums">
							{pageIndex + 1} / {Math.max(1, pageCount)}
						</span>
						<Button
							variant="ghost"
							size="xs"
							onClick={() => onPageChange(pageIndex + 1)}
							disabled={pageIndex + 1 >= pageCount}
						>
							Next
							<ChevronRight />
						</Button>
					</div>
				</div>
			)}
		</div>
	);
}
