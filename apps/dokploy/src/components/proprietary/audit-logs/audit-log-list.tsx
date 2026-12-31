import type {
	AuditAction,
	AuditLog,
	AuditResourceType,
	AuditStatus,
} from "@dokploy/server/db/schema";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { endOfDay, format, isToday, isYesterday } from "date-fns";
import {
	CalendarIcon,
	ChevronLeft,
	ChevronRight,
	ClipboardList,
	Search,
	X,
} from "lucide-react";
import React from "react";
import type { DateRange } from "react-day-picker";
import { EmptyState, ListLoader } from "~/components/shared/list-states";
import { StackedCard } from "~/components/shared/stacked-card";
import { Button } from "~/components/ui/button";
import { Calendar } from "~/components/ui/calendar";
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
import { api } from "~/utils/api";
import { AuditLogDetails } from "./audit-log-details";
import {
	type AuditLogQueryFilters,
	ExportAuditLogs,
} from "./export-audit-logs";
import {
	ACTION_CONFIG,
	describeAccess,
	describeEvent,
	parseMetadata,
	RESOURCE_LABELS,
	STATUS_LABELS,
} from "./labels";
import { StatusBadge } from "./status-badge";

const PAGE_SIZE_OPTIONS = [25, 50, 100, 200];

export interface AuditLogFilters {
	search: string;
	action: AuditAction | "";
	resourceType: AuditResourceType | "";
	status: AuditStatus | "";
	dateRange: DateRange | undefined;
}

interface AuditLogListProps {
	logs: AuditLog[];
	total: number;
	pageIndex: number;
	pageSize: number;
	filters: AuditLogFilters;
	appliedFilters: AuditLogQueryFilters;
	onPageChange: (page: number) => void;
	onPageSizeChange: (size: number) => void;
	onFilterChange: (filters: Partial<AuditLogFilters>) => void;
	isLoading?: boolean;
	isError?: boolean;
}

const formatDay = (date: Date) => {
	const day = format(date, "EEEE, MMM d, yyyy");
	if (isToday(date)) return `Today · ${day}`;
	if (isYesterday(date)) return `Yesterday · ${day}`;
	return day;
};

const groupByDay = (logs: AuditLog[]) => {
	const days = new Map<string, AuditLog[]>();
	for (const log of logs) {
		const day = formatDay(log.createdAt);
		days.set(day, [...(days.get(day) ?? []), log]);
	}
	return [...days];
};

const summarize = (log: AuditLog) => {
	if (log.changes) {
		return `Changed ${log.changes.map(({ field }) => field).join(", ")}`;
	}
	const { reason } = parseMetadata(log.metadata);
	return typeof reason === "string" ? reason : null;
};

function AuditLogRow({
	log,
	isSelected,
	onSelect,
}: {
	log: AuditLog;
	isSelected: boolean;
	onSelect: () => void;
}) {
	const ref = React.useRef<HTMLButtonElement>(null);
	const summary = summarize(log);
	const origin = [log.ip, describeAccess(log)].filter(Boolean).join(" · ");

	React.useEffect(() => {
		if (isSelected) ref.current?.scrollIntoView({ block: "nearest" });
	}, [isSelected]);

	return (
		<button
			ref={ref}
			type="button"
			onClick={onSelect}
			aria-current={isSelected || undefined}
			className="flex w-full scroll-my-16 items-start gap-3 px-4 py-3 text-left text-[14px] transition-colors hover:bg-muted focus-visible:bg-muted focus-visible:outline-none aria-[current=true]:bg-muted"
		>
			<span
				className={`mt-1.5 size-1.5 shrink-0 rounded-full ${ACTION_CONFIG[log.action as AuditAction]?.dot ?? "bg-muted-foreground/70"}`}
			/>
			<span className="grid min-w-0 flex-1 gap-x-6 gap-y-1 sm:grid-cols-[minmax(0,1fr)_minmax(0,240px)]">
				<span className="flex min-w-0 flex-col gap-0.5">
					<span className="flex min-w-0 items-center gap-2">
						<span className="truncate text-muted-foreground">
							{describeEvent(log)}
							{log.resourceName && (
								<span className="font-medium text-foreground">
									{" "}
									{log.resourceName}
								</span>
							)}
						</span>
						{log.status !== "success" && <StatusBadge status={log.status} />}
					</span>
					{summary && (
						<span className="truncate text-xs text-muted-foreground">
							{summary}
						</span>
					)}
				</span>
				<span className="flex min-w-0 flex-col gap-0.5">
					<span className="truncate text-foreground">{log.userEmail}</span>
					{origin && (
						<span className="truncate text-xs text-muted-foreground">
							{origin}
						</span>
					)}
				</span>
			</span>
			<span className="shrink-0 text-xs leading-5 tabular-nums text-muted-foreground">
				{format(log.createdAt, "HH:mm:ss")}
			</span>
		</button>
	);
}

export function AuditLogList({
	logs,
	total,
	pageIndex,
	pageSize,
	filters,
	appliedFilters,
	onPageChange,
	onPageSizeChange,
	onFilterChange,
	isLoading,
	isError,
}: AuditLogListProps) {
	const { event } = useSearch({ strict: false });
	const navigate = useNavigate();
	const listed = logs.find((log) => log.id === event);
	const { data: linked, isError: isMissing } = api.auditLog.one.useQuery(
		{ id: event ?? "" },
		{ enabled: !!event && !isLoading && !listed, retry: false },
	);
	const selected = event ? (listed ?? linked ?? null) : null;

	const select = (id: string | undefined) =>
		navigate({
			to: ".",
			search: (prev) => ({ ...prev, event: id }),
			replace: true,
			resetScroll: false,
		});

	const move = (step: 1 | -1) => {
		const index = logs.findIndex((log) => log.id === event);
		const next = logs[index === -1 ? 0 : index + step];
		if (next) select(next.id);
	};

	React.useEffect(() => {
		if (!selected) return;
		const handleKeyDown = (e: KeyboardEvent) => {
			if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
			const target = e.target as HTMLElement;
			if (
				target.closest(
					"input, [role=combobox], [role=listbox], [role=menu], [role=grid]",
				)
			) {
				return;
			}
			e.preventDefault();
			move(e.key === "ArrowDown" ? 1 : -1);
		};
		window.addEventListener("keydown", handleKeyDown);
		return () => window.removeEventListener("keydown", handleKeyDown);
	});

	const pageCount = Math.ceil(total / pageSize);
	const hasFilters =
		filters.search ||
		filters.action ||
		filters.resourceType ||
		filters.status ||
		filters.dateRange;

	return (
		<div className="flex w-full flex-col gap-3">
			<div className="flex flex-wrap items-center gap-2">
				<label className="app-field flex h-8 min-w-[200px] flex-1 items-center gap-2 border px-2.5 text-sm">
					<Search className="size-3.5 shrink-0 text-muted-foreground/70" />
					<input
						type="search"
						placeholder="Search user, name or IP"
						value={filters.search}
						onChange={(e) => onFilterChange({ search: e.target.value })}
						className="min-w-0 flex-1 bg-transparent text-foreground outline-none placeholder:text-muted-foreground/70 [&::-webkit-search-cancel-button]:hidden"
					/>
				</label>
				<Select
					value={filters.action || "__all__"}
					onValueChange={(value) =>
						onFilterChange({
							action: value === "__all__" ? "" : (value as AuditAction),
						})
					}
				>
					<SelectTrigger size="sm" className="w-[130px] data-[size=sm]:h-8">
						<SelectValue placeholder="All actions" />
					</SelectTrigger>
					<SelectContent>
						<SelectItem value="__all__">All actions</SelectItem>
						{Object.entries(ACTION_CONFIG).map(([value, { label }]) => (
							<SelectItem key={value} value={value}>
								{label}
							</SelectItem>
						))}
					</SelectContent>
				</Select>
				<Select
					value={filters.resourceType || "__all__"}
					onValueChange={(value) =>
						onFilterChange({
							resourceType:
								value === "__all__" ? "" : (value as AuditResourceType),
						})
					}
				>
					<SelectTrigger size="sm" className="w-[140px] data-[size=sm]:h-8">
						<SelectValue placeholder="All resources" />
					</SelectTrigger>
					<SelectContent>
						<SelectItem value="__all__">All resources</SelectItem>
						{Object.entries(RESOURCE_LABELS).map(([value, label]) => (
							<SelectItem key={value} value={value}>
								{label}
							</SelectItem>
						))}
					</SelectContent>
				</Select>
				<Select
					value={filters.status || "__all__"}
					onValueChange={(value) =>
						onFilterChange({
							status: value === "__all__" ? "" : (value as AuditStatus),
						})
					}
				>
					<SelectTrigger size="sm" className="w-[120px] data-[size=sm]:h-8">
						<SelectValue placeholder="All results" />
					</SelectTrigger>
					<SelectContent>
						<SelectItem value="__all__">All results</SelectItem>
						{Object.entries(STATUS_LABELS).map(([value, label]) => (
							<SelectItem key={value} value={value}>
								{label}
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
								onFilterChange({
									dateRange: range?.to
										? { ...range, to: endOfDay(range.to) }
										: range,
								})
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
						onClick={() =>
							onFilterChange({
								search: "",
								action: "",
								resourceType: "",
								status: "",
								dateRange: undefined,
							})
						}
						className="h-8 text-muted-foreground"
					>
						<X className="size-3.5" />
						Clear
					</Button>
				)}
				<ExportAuditLogs filters={appliedFilters} total={total} />
			</div>

			{event && isMissing && !listed && (
				<p className="text-[14px] text-destructive">
					The linked event was not found in this organization.
				</p>
			)}

			{isLoading ? (
				<ListLoader rows={6} />
			) : isError ? (
				<p className="app-sheet px-4 py-10 text-center text-[14px] text-destructive">
					The audit logs could not be loaded. Reload the page to try again.
				</p>
			) : total === 0 && !hasFilters ? (
				<StackedCard title="Activity" className="p-0">
					<EmptyState
						icon={ClipboardList}
						title="No activity yet"
						description="Actions by members of this organization will show up here."
					/>
				</StackedCard>
			) : logs.length === 0 ? (
				<p className="app-sheet px-4 py-10 text-center text-[14px] text-muted-foreground">
					No entries match these filters.
				</p>
			) : (
				groupByDay(logs).map(([day, dayLogs]) => (
					<section key={day} className="flex flex-col gap-2 pt-2">
						<h3 className="app-label">{day}</h3>
						<div className="divide-y divide-border overflow-hidden app-sheet">
							{dayLogs.map((log) => (
								<AuditLogRow
									key={log.id}
									log={log}
									isSelected={log.id === event}
									onSelect={() => select(log.id)}
								/>
							))}
						</div>
					</section>
				))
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
							size="sm"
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
							size="sm"
							onClick={() => onPageChange(pageIndex + 1)}
							disabled={pageIndex + 1 >= pageCount}
						>
							Next
							<ChevronRight />
						</Button>
					</div>
				</div>
			)}
			<AuditLogDetails
				log={selected}
				onClose={() => select(undefined)}
				onMove={move}
			/>
		</div>
	);
}
