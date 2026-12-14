import { formatDistanceToNow } from "date-fns";
import {
	AlertTriangle,
	Clock,
	Cpu,
	Globe,
	HardDrive,
	History,
	Loader2,
	MemoryStick,
	Monitor,
	Terminal,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { Card } from "~/components/ui/card";
import { Input } from "~/components/ui/input";
import { Progress } from "~/components/ui/progress";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "~/components/ui/select";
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
		placeholder="Filter..."
		value={value}
		onChange={(e) => onChange(e.target.value)}
		className="h-9 w-36"
	/>
);

const InfoItem = ({
	icon,
	children,
}: {
	icon: ReactNode;
	children: ReactNode;
}) => (
	<span className="flex items-center gap-1.5 text-sm text-muted-foreground">
		{icon}
		{children}
	</span>
);

const Stat = ({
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
		<p className="truncate text-sm font-semibold">{value}</p>
		{percent !== undefined && <Progress value={percent} className="h-1.5" />}
	</div>
);

interface Props {
	serverId?: string;
}

export const ShowServerMonitoring = ({ serverId }: Props) => {
	const [range, setRange] = useState<Range>("1h");
	const [filter, setFilter] = useState("");

	const {
		data,
		isLoading,
		error: queryError,
	} = api.server.getAgentMetrics.useQuery(
		{ serverId, range },
		{ refetchInterval: 60_000 },
	);
	const { data: latest } = api.server.getAgentLatestContainers.useQuery(
		{ serverId },
		{ refetchInterval: 60_000, enabled: !!data?.enabled },
	);

	if (isLoading) {
		return (
			<div className="flex h-[400px] w-full items-center justify-center">
				<Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
			</div>
		);
	}

	if (data && !data.enabled) {
		return <SetupAgentNotice serverId={serverId} />;
	}

	if (queryError || !data) {
		return (
			<div className="flex min-h-[55vh] w-full items-center justify-center p-4">
				<div className="max-w-xl text-center">
					<p className="mb-2 text-base font-medium leading-none text-muted-foreground">
						Error fetching metrics
					</p>
					<p className="whitespace-pre-line text-sm text-destructive">
						{queryError?.message ?? "Failed to fetch metrics"}
					</p>
				</div>
			</div>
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
	const isUp = !!latest?.timestamp && now - latest.timestamp < 3 * 60 * 1000;

	const dockerSeries = (rows: Record<string, number>[]) => {
		const totals = new Map<string, number>();
		for (const row of rows) {
			for (const [key, value] of Object.entries(row)) {
				if (key !== "timestamp")
					totals.set(key, (totals.get(key) ?? 0) + value);
			}
		}
		const names = [...totals].sort((a, b) => b[1] - a[1]).map(([name]) => name);
		return names
			.map((name, i) => ({ key: name, label: name, color: seriesColor(i) }))
			.filter((s) => s.key.toLowerCase().includes(filter.toLowerCase()));
	};

	return (
		<div className="flex w-full flex-col gap-4 pt-5 pb-10 md:px-4">
			{!isUp && (
				<div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-red-500/50 bg-red-500/10 p-4">
					<div className="flex items-start gap-3">
						<AlertTriangle className="mt-0.5 size-5 shrink-0 text-red-500" />
						<div className="space-y-1">
							<p className="font-semibold text-red-600 dark:text-red-400">
								Server is down
							</p>
							<p className="text-sm text-muted-foreground">
								{latest?.timestamp
									? `No metrics received since ${formatDistanceToNow(latest.timestamp, { addSuffix: true })}. The server may be offline or the agent was removed.`
									: "The agent has not reported yet. The server may be offline or the agent was removed."}
							</p>
						</div>
					</div>
					<RedeployAgentButton serverId={serverId} />
				</div>
			)}
			<Card className="bg-transparent p-6">
				<div className="flex flex-wrap items-start justify-between gap-4">
					<div className="space-y-2">
						<h2 className="text-2xl font-bold tracking-tight">
							{data.info?.hostname || "Dokploy Server"}
						</h2>
						<div className="flex flex-wrap items-center gap-x-4 gap-y-2">
							<span className="flex items-center gap-1.5 text-sm">
								<span
									className={cn(
										"size-2.5 rounded-full",
										isUp ? "bg-green-500" : "animate-pulse bg-red-500",
									)}
								/>
								<span className={cn(!isUp && "font-medium text-red-500")}>
									{isUp ? "Up" : "Down"}
								</span>
							</span>
							{data.ip && (
								<InfoItem icon={<Globe className="size-4" />}>
									{data.ip}
								</InfoItem>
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
				{last && (
					<div className="mt-6 grid grid-cols-2 gap-4 border-t pt-6 md:grid-cols-3 xl:grid-cols-6">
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
			</Card>

			{!last ? (
				<p className="py-20 text-center text-sm text-muted-foreground">
					No data for this range yet. Data shows up a minute after the agent
					starts reporting; longer ranges fill in as averages are computed.
				</p>
			) : (
				<>
					<div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
						<MetricChart
							title="CPU Usage"
							description="Average system-wide CPU utilization"
							data={points}
							domain={domain}
							format={formatPercent}
							series={[{ key: "cpu", label: "CPU", color: seriesColor(0) }]}
						/>
						<MetricChart
							title="Docker CPU Usage"
							description="CPU utilization of containers"
							data={data.docker.cpu}
							domain={domain}
							format={formatPercent}
							series={dockerSeries(data.docker.cpu)}
							stacked
							action={<DockerFilter value={filter} onChange={setFilter} />}
						/>
						<MetricChart
							title="Memory Usage"
							description="Used and available memory"
							data={points}
							domain={domain}
							format={formatBytes}
							yDomain={[0, last.memTotal]}
							stacked
							series={[
								{ key: "memUsed", label: "Used", color: seriesColor(1) },
								{ key: "memCache", label: "Available", color: seriesColor(2) },
							]}
						/>
						<MetricChart
							title="Docker Memory Usage"
							description="Memory usage of containers"
							data={data.docker.memory}
							domain={domain}
							format={formatBytes}
							series={dockerSeries(data.docker.memory)}
							stacked
							action={<DockerFilter value={filter} onChange={setFilter} />}
						/>
						<MetricChart
							title="Disk Usage"
							description={`${formatBytes(last.diskUsed)} of ${formatBytes(last.diskTotal)} used`}
							data={points}
							domain={domain}
							format={formatBytes}
							yDomain={[0, last.diskTotal]}
							series={[
								{ key: "diskUsed", label: "Used", color: seriesColor(4) },
							]}
						/>
						<MetricChart
							title="Disk I/O"
							description="Read and write throughput"
							data={points}
							domain={domain}
							format={formatRate}
							series={[
								{ key: "diskRead", label: "Read", color: seriesColor(0) },
								{ key: "diskWrite", label: "Write", color: seriesColor(3) },
							]}
						/>
						<MetricChart
							title="Bandwidth"
							description="Network traffic of physical interfaces"
							data={points}
							domain={domain}
							format={formatRate}
							series={[
								{ key: "netRx", label: "Received", color: seriesColor(2) },
								{ key: "netTx", label: "Sent", color: seriesColor(3) },
							]}
						/>
						<MetricChart
							title="Docker Network I/O"
							description="Network traffic of containers"
							data={data.docker.network}
							domain={domain}
							format={formatRate}
							series={dockerSeries(data.docker.network)}
							stacked
							action={<DockerFilter value={filter} onChange={setFilter} />}
						/>
						<MetricChart
							title="Load Average"
							description="System load averages over time"
							data={points}
							domain={domain}
							format={(value) => value.toFixed(2)}
							className="xl:col-span-2"
							lines
							series={[
								{ key: "load1", label: "1 min", color: seriesColor(0) },
								{ key: "load5", label: "5 min", color: seriesColor(1) },
								{ key: "load15", label: "15 min", color: seriesColor(3) },
							]}
						/>
					</div>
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
