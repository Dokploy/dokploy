import { Activity, Loader2 } from "lucide-react";
import { type ReactNode, useState } from "react";
import { EmptyState } from "~/components/shared/list-states";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "~/components/ui/select";
import { api } from "~/utils/api";
import { SetupAgentNotice } from "../setup-agent-notice";
import { MetricChart } from "./metric-chart";

const RANGES = {
	"1h": "Last hour",
	"12h": "Last 12 hours",
	"24h": "Last 24 hours",
	"7d": "Last 7 days",
	"30d": "Last 30 days",
} as const;

type Range = keyof typeof RANGES;

const RANGE_MS: Record<Range, number> = {
	"1h": 60 * 60 * 1000,
	"12h": 12 * 60 * 60 * 1000,
	"24h": 24 * 60 * 60 * 1000,
	"7d": 7 * 24 * 60 * 60 * 1000,
	"30d": 30 * 24 * 60 * 60 * 1000,
};

const MB = 1024 ** 2;

const toFixed = (value: number) => Number(value.toFixed(2));

const formatMB = (mb: number) =>
	mb >= 1024 ? `${toFixed(mb / 1024)} GB` : `${toFixed(mb)} MB`;

const formatKBs = (kb: number) =>
	kb >= 1024 ? `${toFixed(kb / 1024)} MB/s` : `${toFixed(kb)} KB/s`;

interface ContainerMetric {
	timestamp: number;
	CPU: number;
	Memory: {
		percentage: number;
		used: number;
		total: number;
		unit: string;
		usedUnit: string;
		totalUnit: string;
	};
	Network: {
		input: number;
		output: number;
		inputUnit: string;
		outputUnit: string;
	};
	BlockIO: {
		read: number;
		write: number;
		readUnit: string;
		writeUnit: string;
	};
	replicas: number;
}

interface Props {
	/** Shows all containers of the service when left out. */
	appName?: string;
	serviceId?: string;
	serverId?: string;
	toolbar?: ReactNode;
}

export const ContainerMonitoring = ({
	appName,
	serviceId,
	serverId,
	toolbar,
}: Props) => {
	const [range, setRange] = useState<Range>("1h");

	const {
		data,
		isLoading,
		error: queryError,
	} = api.server.getAgentContainerMetrics.useQuery(
		{ serverId, serviceId, appName, range },
		{ refetchInterval: 60_000, enabled: !!(appName || serviceId) },
	);

	const historicalData: ContainerMetric[] =
		data?.points.map((point) => ({
			timestamp: point.timestamp,
			CPU: point.cpu,
			Memory: {
				percentage: point.memLimit
					? toFixed((point.memUsed / point.memLimit) * 100)
					: 0,
				used: toFixed(point.memUsed / MB),
				total: toFixed(point.memLimit / MB),
				unit: "MB",
				usedUnit: "MB",
				totalUnit: "MB",
			},
			Network: {
				input: toFixed(point.netRx / 1024),
				output: toFixed(point.netTx / 1024),
				inputUnit: "KB/s",
				outputUnit: "KB/s",
			},
			BlockIO: {
				read: toFixed(point.diskRead / 1024),
				write: toFixed(point.diskWrite / 1024),
				readUnit: "KB/s",
				writeUnit: "KB/s",
			},
			replicas: point.replicas,
		})) ?? [];
	const metrics = historicalData[historicalData.length - 1];
	const now = Date.now();
	const domain: [number, number] = [
		Math.max(now - RANGE_MS[range], historicalData[0]?.timestamp ?? 0),
		metrics?.timestamp ?? now,
	];

	if (isLoading) {
		return (
			<div className="flex h-64 w-full items-center justify-center">
				<Loader2 className="size-5 animate-spin text-muted-foreground" />
			</div>
		);
	}

	if (data && !data.enabled) {
		return <SetupAgentNotice serverId={serverId} />;
	}

	if (queryError) {
		return (
			<div className="mt-5 flex min-h-[55vh] w-full items-center justify-center p-4">
				<div className="max-w-xl text-center">
					<p className="mb-2 text-base font-medium leading-none text-muted-foreground">
						Error fetching metrics for{" "}
						<strong className="text-primary">
							{appName ?? "this service"}
						</strong>
					</p>
					<p className="whitespace-pre-line text-sm text-destructive">
						{queryError instanceof Error
							? queryError.message
							: "Failed to fetch metrics, Please check your monitoring Instance is Configured correctly."}
					</p>
				</div>
			</div>
		);
	}

	return (
		<div className="@container flex flex-col gap-3">
			<div className="flex flex-wrap items-center gap-2">
				{toolbar}
				<Select value={range} onValueChange={(value: Range) => setRange(value)}>
					<SelectTrigger className="ml-auto h-9 w-[150px]">
						<SelectValue placeholder="Select range" />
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

			{!metrics ? (
				<EmptyState
					icon={Activity}
					title="No metrics for this range"
					description="Data shows up about a minute after the agent starts reporting."
				/>
			) : (
				<div className="grid grid-cols-1 gap-3 @2xl:grid-cols-2">
					<MetricChart
						title="CPU"
						value={`${metrics.CPU}%`}
						data={historicalData.map((m) => ({
							timestamp: m.timestamp,
							cpu: m.CPU,
						}))}
						series={[{ key: "cpu", label: "CPU", color: "var(--chart-1)" }]}
						domain={domain}
						format={(v) => `${toFixed(v)}%`}
						max={100}
					/>
					<MetricChart
						title="Memory"
						value={formatMB(metrics.Memory.used)}
						detail={
							metrics.Memory.total
								? `of ${formatMB(metrics.Memory.total)}`
								: undefined
						}
						data={historicalData.map((m) => ({
							timestamp: m.timestamp,
							memory: m.Memory.used,
						}))}
						series={[
							{ key: "memory", label: "Memory", color: "var(--chart-1)" },
						]}
						domain={domain}
						format={formatMB}
					/>
					<MetricChart
						title="Network"
						value={`↓ ${formatKBs(metrics.Network.input)}`}
						detail={`↑ ${formatKBs(metrics.Network.output)}`}
						data={historicalData.map((m) => ({
							timestamp: m.timestamp,
							rx: m.Network.input,
							tx: m.Network.output,
						}))}
						series={[
							{ key: "rx", label: "In", color: "var(--chart-1)" },
							{ key: "tx", label: "Out", color: "var(--chart-2)" },
						]}
						domain={domain}
						format={formatKBs}
					/>
					<MetricChart
						title="Disk I/O"
						value={`R ${formatKBs(metrics.BlockIO.read)}`}
						detail={`W ${formatKBs(metrics.BlockIO.write)}`}
						data={historicalData.map((m) => ({
							timestamp: m.timestamp,
							read: m.BlockIO.read,
							write: m.BlockIO.write,
						}))}
						series={[
							{ key: "read", label: "Read", color: "var(--chart-1)" },
							{ key: "write", label: "Write", color: "var(--chart-2)" },
						]}
						domain={domain}
						format={formatKBs}
					/>
				</div>
			)}
		</div>
	);
};
