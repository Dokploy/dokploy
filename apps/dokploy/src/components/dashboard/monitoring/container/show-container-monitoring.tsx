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
import { Stat } from "../server/show-server-monitoring";
import { SetupAgentNotice } from "../setup-agent-notice";
import { ContainerBlockChart } from "./container-block-chart";
import { ContainerCPUChart } from "./container-cpu-chart";
import { ContainerMemoryChart } from "./container-memory-chart";
import { ContainerNetworkChart } from "./container-network-chart";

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
	appName: string;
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
		{ refetchInterval: 60_000, enabled: !!appName },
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
						<strong className="text-primary">{appName}</strong>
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
		<div className="flex flex-col gap-4">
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
				<>
					<div className="grid grid-cols-2 gap-x-6 gap-y-4 rounded-lg border p-4 md:grid-cols-4">
						<Stat label="CPU" value={`${metrics.CPU}%`} percent={metrics.CPU} />
						<Stat
							label="Memory"
							value={`${metrics.Memory.used} MB / ${metrics.Memory.total} MB`}
							percent={metrics.Memory.percentage}
						/>
						<Stat
							label="Network"
							value={`↓ ${metrics.Network.input} KB/s · ↑ ${metrics.Network.output} KB/s`}
						/>
						<Stat
							label="Block I/O"
							value={`R ${metrics.BlockIO.read} KB/s · W ${metrics.BlockIO.write} KB/s`}
						/>
					</div>

					<div className="grid gap-4 grid-cols-1 md:grid-cols-1 xl:grid-cols-2">
						<ContainerCPUChart data={historicalData} domain={domain} />
						<ContainerMemoryChart data={historicalData} domain={domain} />
						<ContainerBlockChart data={historicalData} domain={domain} />
						<ContainerNetworkChart data={historicalData} domain={domain} />
					</div>
				</>
			)}
		</div>
	);
};
