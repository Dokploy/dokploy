import { format } from "date-fns";
import {
	ArrowDown,
	ArrowUp,
	ChevronLeft,
	ChevronRight,
	Download,
	Inbox,
} from "lucide-react";
import { useState } from "react";
import { BillingLink } from "~/components/shared/alert-block";
import {
	EmptyState,
	LIST_ROW,
	LIST_TD,
	LIST_TH,
	ListLoader,
} from "~/components/shared/list-states";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import {
	Sheet,
	SheetContent,
	SheetHeader,
	SheetTitle,
} from "~/components/ui/sheet";
import { cn } from "~/lib/utils";
import { api } from "~/utils/api";
import type { LogEntry } from "./show-requests";
import { DataTableFacetedFilter } from "./status-request-filter";

const STATUS_OPTIONS = [
	{ label: "1xx", value: "info" },
	{ label: "2xx", value: "success" },
	{ label: "3xx", value: "redirect" },
	{ label: "4xx", value: "client" },
	{ label: "5xx", value: "server" },
];

const PAGE_SIZE = 20;

const DURATION_KEYS = ["Duration", "OriginDuration", "Overhead"];

const formatDuration = (nanos: number) => {
	const ms = nanos / 1_000_000;
	if (ms < 1) return `${(nanos / 1000).toFixed(0)} µs`;
	if (ms < 1000) return `${ms.toFixed(0)} ms`;
	return `${(ms / 1000).toFixed(2)} s`;
};

const statusTextColor = (status?: number) => {
	if (!status) return "text-muted-foreground";
	if (status >= 500) return "text-destructive";
	if (status >= 400) return "text-yellow-600 dark:text-yellow-500";
	if (status >= 300) return "text-sky-500";
	return "text-green-600 dark:text-green-500";
};

const statusOf = (log: LogEntry) => log.OriginStatus || log.DownstreamStatus;

interface Props {
	dateRange?: {
		from: Date | undefined;
		to: Date | undefined;
	};
}

export const RequestsTable = ({ dateRange }: Props) => {
	const [statusFilter, setStatusFilter] = useState<string[]>([]);
	const [search, setSearch] = useState("");
	const [selected, setSelected] = useState<LogEntry>();
	const [newestFirst, setNewestFirst] = useState(true);
	const [pageIndex, setPageIndex] = useState(0);

	const { data, isPending, error } = api.settings.readStatsLogs.useQuery(
		{
			sort: { id: "time", desc: newestFirst },
			page: { pageIndex, pageSize: PAGE_SIZE },
			search,
			status: statusFilter,
			dateRange: dateRange
				? {
						start: dateRange.from?.toISOString(),
						end: dateRange.to?.toISOString(),
					}
				: undefined,
		},
		{ refetchInterval: 5000, placeholderData: (previous) => previous },
	);

	const total = data?.totalCount ?? 0;
	const rows = data?.data ?? [];
	const lastPage = Math.max(0, Math.ceil(total / PAGE_SIZE) - 1);

	const download = () => {
		const element = document.createElement("a");
		element.href = `data:application/json;charset=utf-8,${encodeURIComponent(JSON.stringify(selected, null, 2))}`;
		element.download = "request.json";
		element.click();
	};

	return (
		<div className="flex flex-col gap-3">
			<div className="flex items-center gap-2">
				<div className="w-64 max-sm:flex-1">
					<Input
						placeholder="Filter by host"
						value={search}
						onChange={(e) => {
							setSearch(e.target.value);
							setPageIndex(0);
						}}
						className="h-8"
					/>
				</div>
				<DataTableFacetedFilter
					value={statusFilter}
					setValue={(value) => {
						setStatusFilter(value);
						setPageIndex(0);
					}}
					title="Status"
					options={STATUS_OPTIONS}
				/>
			</div>
			{isPending ? (
				<ListLoader rows={5} />
			) : error ? (
				<p className="app-error">
					{error.message}
					<BillingLink message={error.message} />
				</p>
			) : rows.length === 0 ? (
				<EmptyState icon={Inbox} title="No requests in this range" />
			) : (
				<div className="overflow-x-auto rounded-lg border border-border">
					<table className="w-full text-left text-[13px]">
						<thead>
							<tr>
								<th className={cn(LIST_TH, "w-16")}>Status</th>
								<th className={LIST_TH}>Request</th>
								<th className={cn(LIST_TH, "w-0 max-md:hidden")}>Client</th>
								<th className={cn(LIST_TH, "w-0 text-right max-sm:hidden")}>
									Duration
								</th>
								<th className={cn(LIST_TH, "w-0 text-right")}>
									<button
										type="button"
										onClick={() => setNewestFirst((v) => !v)}
										className="app-label inline-flex items-center gap-1 hover:text-foreground"
									>
										Time
										{newestFirst ? (
											<ArrowDown className="size-3" />
										) : (
											<ArrowUp className="size-3" />
										)}
									</button>
								</th>
							</tr>
						</thead>
						<tbody>
							{rows.map((log, i) => (
								<tr
									key={`${log.StartUTC}-${i}`}
									className={cn(LIST_ROW, "cursor-pointer")}
									onClick={() => setSelected(log)}
								>
									<td
										className={cn(
											LIST_TD,
											"py-2 font-mono",
											statusTextColor(statusOf(log)),
										)}
									>
										{statusOf(log) || "—"}
									</td>
									<td className={cn(LIST_TD, "max-w-0 py-2")}>
										<div className="flex min-w-0 items-baseline gap-2">
											<span className="shrink-0 font-mono text-xs text-muted-foreground">
												{log.RequestMethod}
											</span>
											<span className="truncate">
												<span className="text-muted-foreground">
													{log.RequestHost}
												</span>
												{log.RequestPath}
											</span>
										</div>
									</td>
									<td
										className={cn(
											LIST_TD,
											"py-2 font-mono text-xs whitespace-nowrap text-muted-foreground max-md:hidden",
										)}
									>
										{log.ClientHost}
									</td>
									<td
										className={cn(
											LIST_TD,
											"py-2 text-right font-mono text-xs whitespace-nowrap text-muted-foreground max-sm:hidden",
										)}
									>
										{formatDuration(log.Duration)}
									</td>
									<td
										className={cn(
											LIST_TD,
											"py-2 text-right text-xs whitespace-nowrap text-muted-foreground",
										)}
									>
										{format(new Date(log.StartUTC), "MMM d, HH:mm:ss")}
									</td>
								</tr>
							))}
						</tbody>
					</table>
				</div>
			)}
			{total > 0 && (
				<div className="flex items-center justify-end gap-2">
					<span className="text-xs text-muted-foreground">
						{pageIndex * PAGE_SIZE + 1}–
						{Math.min((pageIndex + 1) * PAGE_SIZE, total)} of {total}
					</span>
					<Button
						variant="outline"
						size="xs"
						onClick={() => setPageIndex((p) => p - 1)}
						disabled={pageIndex === 0}
					>
						<ChevronLeft />
						Previous
					</Button>
					<Button
						variant="outline"
						size="xs"
						onClick={() => setPageIndex((p) => p + 1)}
						disabled={pageIndex >= lastPage}
					>
						Next
						<ChevronRight />
					</Button>
				</div>
			)}
			<Sheet
				open={!!selected}
				onOpenChange={(open) => !open && setSelected(undefined)}
			>
				<SheetContent className="flex w-full flex-col gap-0 sm:max-w-[640px]!">
					<SheetHeader className="gap-1 border-b border-border pr-12">
						<SheetTitle className="flex min-w-0 items-baseline gap-2 text-base">
							<span
								className={cn(
									"font-mono",
									statusTextColor(selected && statusOf(selected)),
								)}
							>
								{selected && (statusOf(selected) || "—")}
							</span>
							<span className="truncate">
								{selected?.RequestMethod} {selected?.RequestHost}
								{selected?.RequestPath}
							</span>
						</SheetTitle>
						{selected && (
							<p className="text-xs text-muted-foreground">
								{format(new Date(selected.StartUTC), "MMM d, HH:mm:ss")} ·{" "}
								{formatDuration(selected.Duration)}
							</p>
						)}
					</SheetHeader>
					<div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
						<dl className="divide-y divide-border overflow-hidden rounded-lg border border-border">
							{Object.entries(selected ?? {}).map(([key, value]) => (
								<div
									key={key}
									className="grid grid-cols-[180px_minmax(0,1fr)] gap-3 px-4 py-2"
								>
									<dt className="text-xs text-muted-foreground">{key}</dt>
									<dd className="font-mono text-xs break-all whitespace-pre-wrap">
										{typeof value === "object" && value !== null
											? JSON.stringify(value, null, 2)
											: DURATION_KEYS.includes(key)
												? formatDuration(Number(value))
												: String(value === "" ? "—" : value)}
									</dd>
								</div>
							))}
						</dl>
					</div>
					<div className="flex justify-end border-t border-border px-6 py-3">
						<Button variant="outline" size="sm" onClick={download}>
							<Download className="size-3.5" />
							Download JSON
						</Button>
					</div>
				</SheetContent>
			</Sheet>
		</div>
	);
};
