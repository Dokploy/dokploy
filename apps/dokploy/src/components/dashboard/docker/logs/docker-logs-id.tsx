import copy from "copy-to-clipboard";
import {
	Check,
	Copy,
	Download as DownloadIcon,
	Loader2,
	Pause,
	Play,
	Search,
} from "lucide-react";
import React, { useEffect, useRef } from "react";
import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";
import { api } from "~/utils/api";
import { AnalyzeLogs } from "./analyze-logs";
import { LineCountFilter } from "./line-count-filter";
import { SinceLogsFilter, type TimeFilter } from "./since-logs-filter";
import { StatusLogsFilter } from "./status-logs-filter";
import { getLogType, type LogLine, parseLogs } from "./utils";
import { VirtualLogList } from "./virtual-log-list";

interface Props {
	containerId: string;
	serverId?: string | null;
	runType: "swarm" | "native" | "kubernetes";
	serviceId?: string;
	fill?: boolean;
	listClassName?: string;
}

// Sentinel the container-picker views fall back to before a real container
// is selected/auto-selected — querying logs for it just surfaces Docker's
// raw "No such container: select-a-container" daemon error.
const PLACEHOLDER_CONTAINER_ID = "select-a-container";

export const priorities = [
	{
		label: "Info",
		value: "info",
	},
	{
		label: "Success",
		value: "success",
	},
	{
		label: "Warning",
		value: "warning",
	},
	{
		label: "Debug",
		value: "debug",
	},
	{
		label: "Error",
		value: "error",
	},
];

export const DockerLogsId: React.FC<Props> = ({
	containerId,
	serverId,
	runType,
	serviceId,
	fill,
	listClassName,
}) => {
	const hasContainer =
		!!containerId && containerId !== PLACEHOLDER_CONTAINER_ID;

	const { data: permissions } = api.user.getPermissions.useQuery();
	const { data } = api.docker.getConfig.useQuery(
		{
			containerId,
			serverId: serverId ?? undefined,
		},
		{
			enabled:
				hasContainer && runType !== "kubernetes" && !!permissions?.docker.read,
		},
	);

	const [rawLogs, setRawLogs] = React.useState("");
	const [filteredLogs, setFilteredLogs] = React.useState<LogLine[]>([]);
	const [lines, setLines] = React.useState<number>(100);
	const [search, setSearch] = React.useState<string>("");
	const [showTimestamp, setShowTimestamp] = React.useState(true);
	const [since, setSince] = React.useState<TimeFilter>("all");
	const [typeFilter, setTypeFilter] = React.useState<string[]>([]);
	const [isPaused, setIsPaused] = React.useState(false);
	const [messageBuffer, setMessageBuffer] = React.useState<string[]>([]);
	const isPausedRef = useRef(false);
	const [isLoading, setIsLoading] = React.useState(false);
	const [copied, setCopied] = React.useState(false);

	const handleSearch = (e: React.ChangeEvent<HTMLInputElement>) => {
		setSearch(e.target.value || "");
	};

	const handleLines = (lines: number) => {
		setRawLogs("");
		setFilteredLogs([]);
		setMessageBuffer([]);
		setLines(lines);
	};

	const handleSince = (value: TimeFilter) => {
		setRawLogs("");
		setFilteredLogs([]);
		setMessageBuffer([]);
		setSince(value);
	};

	const handlePauseResume = () => {
		if (isPaused) {
			// Resume: Apply all buffered messages
			if (messageBuffer.length > 0) {
				const bufferedContent = messageBuffer.join("");
				setRawLogs((prev) => {
					const updated = prev + bufferedContent;
					const splitLines = updated.split("\n");
					if (splitLines.length > lines) {
						return splitLines.slice(-lines).join("\n");
					}
					return updated;
				});
				setMessageBuffer([]);
			}
		}
		const newPausedState = !isPaused;
		setIsPaused(newPausedState);
		isPausedRef.current = newPausedState;
	};

	useEffect(() => {
		if (!hasContainer) return;

		let isCurrentConnection = true;
		let noDataTimeout: NodeJS.Timeout;
		setIsLoading(true);
		setRawLogs("");
		setFilteredLogs([]);
		setMessageBuffer([]);
		// Reset pause state when container changes
		setIsPaused(false);
		isPausedRef.current = false;

		const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
		const params = new globalThis.URLSearchParams({
			containerId,
			tail: lines.toString(),
			since,
			search,
			runType,
		});

		if (serverId) {
			params.append("serverId", serverId);
		}

		if (serviceId) {
			params.append("serviceId", serviceId);
		}

		const wsUrl = `${protocol}//${
			window.location.host
		}/${runType === "kubernetes" ? "kubernetes-logs" : "docker-container-logs"}?${params.toString()}`;
		const ws = new WebSocket(wsUrl);

		const resetNoDataTimeout = () => {
			if (noDataTimeout) clearTimeout(noDataTimeout);
			noDataTimeout = setTimeout(() => {
				if (isCurrentConnection) {
					setIsLoading(false);
				}
			}, 2000); // Wait 2 seconds for data before showing "No logs found"
		};

		ws.onopen = () => {
			if (!isCurrentConnection) {
				ws.close();
				return;
			}
			resetNoDataTimeout();
		};

		ws.onmessage = (e) => {
			if (!isCurrentConnection) return;

			if (isPausedRef.current) {
				// When paused, buffer the messages instead of displaying them
				setMessageBuffer((prev) => [...prev, e.data]);
			} else {
				// When not paused, display messages normally
				setRawLogs((prev) => {
					const updated = prev + e.data;
					const splitLines = updated.split("\n");
					if (splitLines.length > lines) {
						return splitLines.slice(-lines).join("\n");
					}
					return updated;
				});
			}

			setIsLoading(false);
			if (noDataTimeout) clearTimeout(noDataTimeout);
		};

		ws.onerror = (error) => {
			if (!isCurrentConnection) return;
			console.error("WebSocket error:", error);
			setIsLoading(false);
			if (noDataTimeout) clearTimeout(noDataTimeout);
		};

		ws.onclose = (e) => {
			if (!isCurrentConnection) return;
			console.log("WebSocket closed:", e.reason);
			setIsLoading(false);
			if (noDataTimeout) clearTimeout(noDataTimeout);
		};

		return () => {
			isCurrentConnection = false;
			if (noDataTimeout) clearTimeout(noDataTimeout);
			if (ws.readyState === WebSocket.OPEN) {
				ws.close();
			}
		};
	}, [containerId, serverId, serviceId, lines, search, since]);

	const handleDownload = () => {
		const logContent = filteredLogs
			.map(
				({ timestamp, message }: { timestamp: Date | null; message: string }) =>
					`${timestamp?.toISOString() || "No timestamp"} ${message}`,
			)
			.join("\n");

		const blob = new Blob([logContent], { type: "text/plain" });
		const url = URL.createObjectURL(blob);
		const a = document.createElement("a");
		const appName = data?.Name.replace("/", "") || "app";
		const isoDate = new Date().toISOString();
		a.href = url;
		a.download = `${appName}-${isoDate.slice(0, 10).replace(/-/g, "")}_${isoDate
			.slice(11, 19)
			.replace(/:/g, "")}.log.txt`;
		document.body.appendChild(a);
		a.click();
		document.body.removeChild(a);
		URL.revokeObjectURL(url);
	};

	const handleCopy = async () => {
		const logContent = filteredLogs
			.map(
				({
					timestamp,
					message,
				}: {
					timestamp: Date | null;
					message: string;
				}) =>
					showTimestamp
						? `${timestamp?.toISOString() || "No timestamp"} ${message}`
						: message,
			)
			.join("\n");

		const success = copy(logContent);
		if (success) {
			setCopied(true);
			setTimeout(() => setCopied(false), 2000);
		}
	};

	const handleFilter = (logs: LogLine[]) => {
		return logs.filter((log) => {
			const logType = getLogType(log.message).type;

			if (typeFilter.length === 0) {
				return true;
			}

			return typeFilter.includes(logType);
		});
	};

	// Sync isPausedRef with isPaused state
	useEffect(() => {
		isPausedRef.current = isPaused;
	}, [isPaused]);

	useEffect(() => {
		setRawLogs("");
		setFilteredLogs([]);
		setMessageBuffer([]);
	}, [containerId]);

	useEffect(() => {
		const logs = parseLogs(rawLogs);
		const filtered = handleFilter(logs);
		setFilteredLogs(filtered);
	}, [rawLogs, search, lines, since, typeFilter]);

	return (
		<div className={cn("flex flex-col gap-3", fill && "min-h-0 flex-1")}>
			<div className="flex flex-wrap items-center gap-1.5">
				<label className="app-field flex h-8 min-w-36 flex-1 items-center gap-2.5 border px-3">
					<Search className="size-3.5 shrink-0 text-muted-foreground/70" />
					<input
						type="search"
						placeholder="Filter logs"
						value={search}
						onChange={handleSearch}
						className="min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground/70 [&::-webkit-search-cancel-button]:hidden"
					/>
				</label>
				<LineCountFilter value={lines} onValueChange={handleLines} />
				<SinceLogsFilter
					value={since}
					onValueChange={handleSince}
					showTimestamp={showTimestamp}
					onTimestampChange={setShowTimestamp}
				/>
				<StatusLogsFilter
					value={typeFilter}
					setValue={setTypeFilter}
					title="Type"
					options={priorities}
				/>
				<div className="flex items-center gap-0.5">
					<Button
						variant="ghost"
						size="icon-sm"
						className={cn(
							"text-muted-foreground",
							isPaused && "text-yellow-600 dark:text-yellow-500",
						)}
						onClick={handlePauseResume}
						aria-label={isPaused ? "Resume logs" : "Pause logs"}
						title={isPaused ? "Resume" : "Pause"}
					>
						{isPaused ? (
							<Play className="size-3.5" />
						) : (
							<Pause className="size-3.5" />
						)}
					</Button>
					<Button
						variant="ghost"
						size="icon-sm"
						className="text-muted-foreground"
						onClick={handleCopy}
						disabled={filteredLogs.length === 0}
						aria-label="Copy logs"
						title="Copy"
					>
						{copied ? (
							<Check className="size-3.5" />
						) : (
							<Copy className="size-3.5" />
						)}
					</Button>
					<Button
						variant="ghost"
						size="icon-sm"
						className="text-muted-foreground"
						onClick={handleDownload}
						disabled={filteredLogs.length === 0}
						aria-label="Download logs"
						title="Download"
					>
						<DownloadIcon className="size-3.5" />
					</Button>
					<AnalyzeLogs logs={filteredLogs} context="runtime" />
				</div>
			</div>
			{isPaused && (
				<p className="flex items-center gap-2 text-xs text-yellow-600 dark:text-yellow-500">
					<Pause className="size-3" />
					Paused
					{messageBuffer.length > 0 &&
						` · ${messageBuffer.length} new lines buffered`}
				</p>
			)}
			<VirtualLogList
				logs={filteredLogs}
				searchTerm={search}
				noTimestamp={!showTimestamp}
				className={cn(
					"bg-card",
					fill ? "min-h-0 flex-1" : (listClassName ?? "h-[50vh] sm:h-[680px]"),
				)}
			>
				{isLoading ? (
					<div className="flex h-full items-center justify-center text-muted-foreground">
						<Loader2 className="size-5 animate-spin" />
					</div>
				) : hasContainer ? (
					<div className="flex h-full items-center justify-center text-sm text-muted-foreground">
						No logs yet
					</div>
				) : (
					<div className="flex h-full items-center justify-center px-8 text-center text-sm text-muted-foreground">
						Select a container to view its logs.
					</div>
				)}
			</VirtualLogList>
		</div>
	);
};
