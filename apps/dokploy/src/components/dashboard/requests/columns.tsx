import type { ColumnDef } from "@tanstack/react-table";
import { format } from "date-fns";
import { ArrowUpDown } from "lucide-react";
import { Button } from "~/components/ui/button";
import type { LogEntry } from "./show-requests";

export const getStatusColor = (status: number) => {
	if (status === 0) {
		return "secondary";
	}
	if (status >= 100 && status < 200) {
		return "outline";
	}
	if (status >= 200 && status < 300) {
		return "default";
	}
	if (status >= 300 && status < 400) {
		return "outline";
	}
	if (status >= 400 && status < 500) {
		return "destructive";
	}
	return "destructive";
};

const formatStatusLabel = (status: number) => {
	if (status === 0) {
		return "N/A";
	}
	return status;
};

const formatDuration = (nanos: number) => {
	const ms = nanos / 1000000;
	if (ms < 1) {
		return `${(nanos / 1000).toFixed(2)} µs`;
	}
	if (ms < 1000) {
		return `${ms.toFixed(2)} ms`;
	}
	return `${(ms / 1000).toFixed(2)} s`;
};

export const columns: ColumnDef<LogEntry>[] = [
	{
		accessorKey: "level",
		header: () => {
			return <Button variant="ghost">Level</Button>;
		},
		cell: ({ row }) => {
			return <div>{row.original.level}</div>;
		},
	},
	{
		accessorKey: "RequestPath",
		header: ({ column }) => {
			return (
				<Button
					variant="ghost"
					onClick={() => column.toggleSorting(column.getIsSorted() === "asc")}
				>
					Message
					<ArrowUpDown className="ml-2 h-4 w-4" />
				</Button>
			);
		},
		cell: ({ row }) => {
			const log = row.original;
			return (
				<div className="flex min-w-0 flex-col gap-0.5">
					<div className="flex min-w-0 items-baseline gap-2 text-sm">
						<span className="shrink-0 font-medium">{log.RequestMethod}</span>
						<span className="truncate">
							<span className="text-v2-muted">{log.RequestAddr}</span>
							{log.RequestPath}
						</span>
					</div>
					<div className="flex flex-wrap items-center gap-x-3 text-xs text-v2-muted">
						<span
							className={statusTextColor(
								log.OriginStatus || log.DownstreamStatus,
							)}
						>
							{formatStatusLabel(log.OriginStatus || log.DownstreamStatus)}
						</span>
						<span>{formatDuration(log.Duration)}</span>
						<span>{log.ClientAddr}</span>
					</div>
				</div>
			);
		},
	},
	{
		accessorKey: "time",
		header: ({ column }) => {
			return (
				<Button
					variant="ghost"
					onClick={() => column.toggleSorting(column.getIsSorted() === "asc")}
				>
					Time
					<ArrowUpDown className="ml-2 h-4 w-4" />
				</Button>
			);
		},
		cell: ({ row }) => {
			const log = row.original;
			return (
				<span className="whitespace-nowrap text-xs text-v2-muted">
					{format(new Date(log.StartUTC), "MMM d, HH:mm:ss")}
				</span>
			);
		},
	},
];

const statusTextColor = (status?: number) => {
	if (!status) return "text-v2-muted";
	if (status >= 500) return "text-red-500";
	if (status >= 400) return "text-amber-500";
	if (status >= 300) return "text-sky-500";
	return "text-emerald-500";
};
