import { formatDistanceToNow } from "date-fns";
import {
	AlertTriangle,
	Clock,
	Cpu,
	Globe,
	HardDrive,
	History,
	MemoryStick,
	Monitor,
	ServerCrash,
	Terminal,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { Input } from "~/components/ui/input";
import { Progress } from "~/components/ui/progress";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "~/components/ui/select";
import { Skeleton } from "~/components/ui/skeleton";
import { cn } from "~/lib/utils";
import { api } from "~/utils/api";
import { AgentSettings } from "../agent-settings";
import { RedeployAgentButton } from "../redeploy-agent-button";
import { SetupAgentNotice } from "../setup-agent-notice";
import {
	formatBytes,
	formatPercent,
	formatRate,
	MetricChart,
	seriesColor,
} from "./metric-chart";
import { ShowProjectUsage } from "./show-project-usage";
import { ShowServerContainers } from "./show-server-containers";

const RANGES = {
	"1h": "1 hour",
	"12h": "12 hours",
	"24h": "24 hours",
	"7d": "7 days",
	"30d": "30 days",
} as const;

type Range = keyof typeof RANGES;

const RANGE_MS: Record<Range, number> = {
	"1h": 60 * 60 * 1000,
	"12h": 12 * 60 * 60 * 1000,
	"24h": 24 * 60 * 60 * 1000,
	"7d": 7 * 24 * 60 * 60 * 1000,
	"30d": 30 * 24 * 60 * 60 * 1000,
};

// The agent sends its first report ~5s after starting, then once per interval
// (60s by default), so poll fast until that first report lands.
const AWAITING_FIRST_REPORT_MS = 5_000;

const DOCKER_TOP = 5;
const OTHER_KEY = "__other";

const formatUptime = (seconds: number) => {
	const days = Math.floor(seconds / 86400);
	if (days > 0) return `${days} ${days === 1 ? "day" : "days"}`;
	const hours = Math.floor(seconds / 3600);
	if (hours > 0) return `${hours} ${hours === 1 ? "hour" : "hours"}`;
	return `${Math.floor(seconds / 60)} min`;
};

const DockerFilter = ({
	value,
	onChange,
}: {
	value: string;
	onChange: (value: string) => void;
}) => (
	<Input
		placeholder="Filter containers"
		value={value}
		onChange={(e) => onChange(e.target.value)}
		className="h-8 w-44 text-xs"
	/>
);

const InfoItem = ({
	icon,
	children,
}: {
	icon: ReactNode;
	children: ReactNode;
}) => (
	<span className="flex items-center gap-1.5 text-xs text-muted-foreground [&_svg]:size-3.5">
		{icon}
		{children}
	</span>
);

export const Stat = ({
	label,
	value,
	percent,
}: {
	label: string;
	value: string;
	percent?: number;
}) => (
	<div className="space-y-1.5">
		<p className="text-xs text-muted-foreground">{label}</p>
		<p className="truncate text-sm font-semibold" title={value}>
			{value}
		</p>
		{percent !== undefined && <Progress value={percent} className="h-1.5" />}
	</div>
);

interface Props {
	serverId?: string;
	className?: string;
}

export const ShowServerMonitoring = ({ serverId, className }: Props) => {
	const [range, setRange] = useState<Range>("1h");
	const [filter, setFilter] = useState("");

	const {
		data,
		isLoading,
		error: queryError,
	} = api.server.getAgentMetrics.useQuery(
		{ serverId, range },
		{
			refetchInterval: (query) =>
				query.state.data?.enabled && query.state.data.points.length === 0
					? AWAITING_FIRST_REPORT_MS
					: 60_000,
		},
	);
	const { data: latest, isLoading: isLoadingLatest } =
		api.server.getAgentLatestContainers.useQuery(
			{ serverId },
			{
				refetchInterval: (query) =>
					query.state.data?.timestamp ? 60_000 : AWAITING_FIRST_REPORT_MS,
				enabled: !!data?.enabled,
			},
		);

	const isUp =
		!!latest?.timestamp && Date.now() - latest.timestamp < 3 * 60 * 1000;
	const { data: sendError } = api.server.getAgentSendError.useQuery(
		{ serverId },
		{
			enabled: !!data?.enabled && !isLoadingLatest && !isUp,
			refetchInterval: 10_000,
		},
	);

	if (isLoading || isLoadingLatest) {
		return <MonitoringSkeleton className={className} />;
	}

	if (data && !data.enabled) {
		return <SetupAgentNotice serverId={serverId} />;
	}

	if (queryError || !data) {
		return (
			<p className="app-error">Couldn't load metrics. {queryError?.message}</p>
		);
	}

	const points = data.points.map((point) => ({
		timestamp: point.timestamp,
		cpu: point.cpu,
		memUsed: point.memUsed,
		memCache: Math.max(point.memTotal - point.memUsed, 0),
		diskUsed: point.diskUsed,
		diskRead: point.diskRead,
		diskWrite: point.diskWrite,
		netRx: point.netRx,
		netTx: point.netTx,
		load1: point.load[0],
		load5: point.load[1],
		load15: point.load[2],
	}));
	const last = data.points[data.points.length - 1];
	const now = Date.now();
	const domain: [number, number] = [
		Math.max(now - RANGE_MS[range], points[0]?.timestamp ?? 0),
		last?.timestamp ?? now,
	];

	const dockerTop = (rows: Record<string, number>[]) => {
		const totals = new Map<string, number>();
		for (const row of rows) {
			for (const [key, value] of Object.entries(row)) {
				if (key !== "timestamp")
					totals.set(key, (totals.get(key) ?? 0) + value);
			}
		}
		const names = [...totals]
			.sort((a, b) => b[1] - a[1])
			.map(([name]) => name)
			.filter((name) => name.toLowerCase().includes(filter.toLowerCase()));
		const top = names.slice(0, DOCKER_TOP);
		const rest = names.slice(DOCKER_TOP);
		const series = top.map((name, i) => ({
			key: name,
			label: name,
			color: seriesColor(i),
		}));
		if (rest.length > 0) {
			series.push({
				key: OTHER_KEY,
				label: `Other (${rest.length})`,
				color: "var(--muted-foreground)",
			});
		}
		const data = rows.map((row) => {
			const point: Record<string, number> = { timestamp: row.timestamp ?? 0 };
			for (const name of top) point[name] = row[name] ?? 0;
			if (rest.length > 0) {
				point[OTHER_KEY] = rest.reduce(
					(sum, name) => sum + (row[name] ?? 0),
					0,
				);
			}
			return point;
		});
		return { data, series };
	};
	const dockerCpu = dockerTop(data.docker.cpu);
	const dockerMemory = dockerTop(data.docker.memory);
	const dockerNetwork = dockerTop(data.docker.network);

	if (!latest?.timestamp && !last) {
		return (
			<div className="flex flex-col items-center gap-4 rounded-lg border border-border px-6 py-14 text-center">
				<div className="flex size-12 items-center justify-center rounded-full bg-destructive/10">
					<ServerCrash className="size-6 text-destructive" />
				</div>
				<div className="max-w-md space-y-1">
					<p className="font-semibold">
						{sendError
							? "The agent can't reach the panel"
							: "The agent hasn't reported yet"}
					</p>
					<p className="text-sm text-muted-foreground">
						{sendError
							? `The agent is running but its reports fail: ${sendError}. ${serverId ? "Check that the panel can reach this server over SSH, then redeploy the agent." : "Redeploy the agent from the monitoring settings."}`
							: "The server may be offline, or the monitoring agent isn't running on it. Redeploy the agent once the server is reachable."}
					</p>
				</div>
				<RedeployAgentButton serverId={serverId} />
			</div>
		);
	}

	return (
		<div
			className={cn("flex w-full flex-col gap-4 pt-5 pb-10 md:px-4", className)}
		>
			{!isUp && (
				<div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-destructive/40 bg-destructive/10 p-4">
					<div className="flex items-start gap-3">
						<AlertTriangle className="mt-0.5 size-5 shrink-0 text-destructive" />
						<div className="space-y-1">
							<p className="font-semibold text-destructive">
								{sendError
									? "The agent can't reach the panel"
									: "Server is down"}
							</p>
							<p className="text-sm text-muted-foreground">
								{sendError
									? `The agent is running but its reports fail: ${sendError}. ${serverId ? "Check that the panel can reach this server over SSH, then redeploy the agent." : "Redeploy the agent from the monitoring settings."}`
									: latest?.timestamp
										? `No metrics received since ${formatDistanceToNow(latest.timestamp, { addSuffix: true })}. The server may be offline or the agent was removed.`
										: "The agent has not reported yet. The server may be offline or the agent was removed."}
							</p>
						</div>
					</div>
					<RedeployAgentButton serverId={serverId} />
				</div>
			)}
			<div className="flex flex-col gap-5">
				<div className="flex flex-col gap-2">
					<div className="flex flex-wrap items-center justify-between gap-3">
						<h2 className="text-base font-medium">
							{data.info?.hostname || "Dokploy Server"}
						</h2>
						<div className="flex items-center gap-2">
							<AgentSettings serverId={serverId} />
							<Select
								value={range}
								onValueChange={(value: Range) => setRange(value)}
							>
								<SelectTrigger className="w-[150px]">
									<History className="size-4 text-muted-foreground" />
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									{Object.entries(RANGES).map(([value, label]) => (
										<SelectItem key={value} value={value}>
											{label}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
						</div>
					</div>
					<div className="flex flex-wrap items-center gap-x-4 gap-y-2">
						<span className="flex items-center gap-1.5 text-xs">
							<span
								className={cn(
									"size-2 rounded-full",
									isUp
										? "bg-green-600 dark:bg-green-500"
										: "animate-pulse bg-destructive",
								)}
							/>
							<span className={cn(!isUp && "font-medium text-destructive")}>
								{isUp ? "Up" : "Down"}
							</span>
						</span>
						{data.ip && (
							<InfoItem icon={<Globe className="size-4" />}>{data.ip}</InfoItem>
						)}
						{last && (
							<InfoItem icon={<Clock className="size-4" />}>
								{formatUptime(last.uptime)}
							</InfoItem>
						)}
						<InfoItem icon={<Monitor className="size-4" />}>
							{data.info?.os || "Unknown OS"}
						</InfoItem>
						{data.info?.kernel && (
							<InfoItem icon={<Terminal className="size-4" />}>
								{data.info.kernel} ({data.info.arch})
							</InfoItem>
						)}
						<InfoItem icon={<Cpu className="size-4" />}>
							{data.info?.cpuModel || "Unknown CPU"}
							{!!data.info?.cpuCores && ` · ${data.info.cpuCores} cores`}
						</InfoItem>
						{last && (
							<InfoItem icon={<MemoryStick className="size-4" />}>
								{formatBytes(last.memTotal)}
							</InfoItem>
						)}
						{last && (
							<InfoItem icon={<HardDrive className="size-4" />}>
								{formatBytes(last.diskTotal)}
							</InfoItem>
						)}
					</div>
				</div>
				{last && (
					<div className="grid grid-cols-2 gap-x-6 gap-y-4 rounded-lg border border-border p-4 md:grid-cols-3 xl:grid-cols-6">
						<Stat
							label="CPU"
							value={formatPercent(last.cpu)}
							percent={last.cpu}
						/>
						<Stat
							label="Memory"
							value={`${formatBytes(last.memUsed)} / ${formatBytes(last.memTotal)}`}
							percent={last.memTotal ? (last.memUsed / last.memTotal) * 100 : 0}
						/>
						<Stat
							label="Disk"
							value={`${formatBytes(last.diskUsed)} / ${formatBytes(last.diskTotal)}`}
							percent={
								last.diskTotal ? (last.diskUsed / last.diskTotal) * 100 : 0
							}
						/>
						<Stat
							label="Swap"
							value={
								last.swapTotal
									? `${formatBytes(last.swapUsed)} / ${formatBytes(last.swapTotal)}`
									: "Disabled"
							}
							percent={
								last.swapTotal
									? (last.swapUsed / last.swapTotal) * 100
									: undefined
							}
						/>
						<Stat
							label="Load average"
							value={last.load.map((value) => value.toFixed(2)).join(" · ")}
						/>
						<Stat
							label="Network"
							value={`↓ ${formatRate(last.netRx)} · ↑ ${formatRate(last.netTx)}`}
						/>
					</div>
				)}
			</div>

			{!last ? (
				<p className="py-20 text-center text-sm text-muted-foreground">
					No data for this range yet. Data shows up a minute after the agent
					starts reporting; longer ranges fill in as averages are computed.
				</p>
			) : (
				<>
					<section className="flex flex-col gap-3">
						<h3 className="app-label">System</h3>
						<div className="grid grid-cols-1 items-start gap-3 xl:grid-cols-2">
							<MetricChart
								title="CPU"
								data={points}
								domain={domain}
								format={formatPercent}
								series={[{ key: "cpu", label: "CPU", color: seriesColor(0) }]}
							/>
							<MetricChart
								title="Memory"
								data={points}
								domain={domain}
								format={formatBytes}
								yDomain={[0, last.memTotal]}
								series={[
									{ key: "memUsed", label: "Used", color: seriesColor(0) },
								]}
							/>
							<MetricChart
								title="Disk I/O"
								data={points}
								domain={domain}
								format={formatRate}
								series={[
									{ key: "diskRead", label: "Read", color: seriesColor(0) },
									{ key: "diskWrite", label: "Write", color: seriesColor(1) },
								]}
							/>
							<MetricChart
								title="Network"
								data={points}
								domain={domain}
								format={formatRate}
								series={[
									{ key: "netRx", label: "Received", color: seriesColor(0) },
									{ key: "netTx", label: "Sent", color: seriesColor(1) },
								]}
							/>
							<MetricChart
								title="Load average"
								data={points}
								domain={domain}
								format={(value) => value.toFixed(2)}
								className="xl:col-span-2"
								lines
								series={[
									{ key: "load1", label: "1 min", color: seriesColor(0) },
									{ key: "load5", label: "5 min", color: seriesColor(1) },
									{ key: "load15", label: "15 min", color: seriesColor(2) },
								]}
							/>
						</div>
					</section>
					<section className="flex flex-col gap-3">
						<div className="flex items-center justify-between gap-3">
							<h3 className="app-label">Containers</h3>
							<DockerFilter value={filter} onChange={setFilter} />
						</div>
						<div className="grid grid-cols-1 items-start gap-3 xl:grid-cols-2">
							<MetricChart
								title="CPU"
								data={dockerCpu.data}
								domain={domain}
								format={formatPercent}
								series={dockerCpu.series}
								stacked
							/>
							<MetricChart
								title="Memory"
								data={dockerMemory.data}
								domain={domain}
								format={formatBytes}
								series={dockerMemory.series}
								stacked
							/>
							<MetricChart
								title="Network"
								data={dockerNetwork.data}
								domain={domain}
								format={formatRate}
								series={dockerNetwork.series}
								stacked
								className="xl:col-span-2"
							/>
						</div>
					</section>
					<ShowProjectUsage containers={latest?.containers ?? []} />
					<ShowServerContainers
						serverId={serverId}
						containers={latest?.containers ?? []}
						timestamp={latest?.timestamp ?? null}
					/>
				</>
			)}
		</div>
	);
};

const MonitoringSkeleton = ({ className }: { className?: string }) => (
	<div aria-busy="true" className={cn("flex w-full flex-col gap-4", className)}>
		<div className="flex items-center justify-between">
			<Skeleton className="h-5 w-36" />
			<Skeleton className="h-9 w-36" />
		</div>
		<div className="flex flex-wrap gap-4">
			{[12, 24, 16, 28, 20].map((w) => (
				<Skeleton key={w} className="h-3" style={{ width: `${w * 4}px` }} />
			))}
		</div>
		<div className="grid grid-cols-2 gap-6 rounded-lg border border-border p-4 md:grid-cols-3 lg:grid-cols-6">
			{Array.from({ length: 6 }, (_, i) => (
				<div key={i} className="flex flex-col gap-2">
					<Skeleton className="h-2.5 w-14" />
					<Skeleton className="h-4 w-20" />
					<Skeleton className="h-1.5 w-full" />
				</div>
			))}
		</div>
		<div className="grid gap-3 lg:grid-cols-2">
			{Array.from({ length: 4 }, (_, i) => (
				<div
					key={i}
					className="flex h-[236px] flex-col gap-4 rounded-lg border border-border p-4"
				>
					<Skeleton className="h-3.5 w-20" />
					<Skeleton className="w-full flex-1 bg-foreground/[0.04]" />
				</div>
			))}
		</div>
	</div>
);
