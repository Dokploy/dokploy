import { Cpu, HardDrive, Loader2, MemoryStick, Network } from "lucide-react";
import { useState } from "react";
import { Card } from "~/components/ui/card";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "~/components/ui/select";
import { api } from "~/utils/api";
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
}

export const ContainerMonitoring = ({
	appName,
	serviceId,
	serverId,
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
			<div className="flex h-[400px] w-full items-center justify-center">
				<Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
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
		<>
			<div className="flex items-center justify-between flex-wrap	 gap-2">
				<h2 className="text-2xl font-bold tracking-tight">
					Container Monitoring
				</h2>
				<Select value={range} onValueChange={(value: Range) => setRange(value)}>
					<SelectTrigger className="w-[180px]">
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
				<p className="py-20 text-center text-sm text-muted-foreground">
					No data for this range yet. Data shows up a minute after the agent
					starts reporting; longer ranges fill in as averages are computed.
				</p>
			) : (
				<>
					<div className="grid gap-4 grid-cols-1 sm:grid-cols-2 xl:grid-cols-4">
						<Card className="p-6 bg-transparent">
							<div className="flex items-center gap-2">
								<Cpu className="h-4 w-4 text-muted-foreground" />
								<h3 className="text-sm font-medium">CPU Usage</h3>
							</div>
							<p className="mt-2 text-2xl font-bold">{metrics.CPU}%</p>
						</Card>

						<Card className="p-6 bg-transparent">
							<div className="flex items-center gap-2">
								<MemoryStick className="h-4 w-4 text-muted-foreground" />
								<h3 className="text-sm font-medium">Memory Usage</h3>
							</div>
							<p className="mt-2 text-2xl font-bold">
								{metrics?.Memory?.percentage}%
							</p>
							<p className="mt-1 text-sm text-muted-foreground">
								{metrics?.Memory?.used} {metrics?.Memory?.unit} /{" "}
								{metrics?.Memory?.total} {metrics?.Memory?.unit}
							</p>
						</Card>

						<Card className="p-6 bg-transparent">
							<div className="flex items-center gap-2">
								<Network className="h-4 w-4 text-muted-foreground" />
								<h3 className="text-sm font-medium">Network I/O</h3>
							</div>
							<p className="mt-2 text-2xl font-bold">
								{metrics?.Network?.input} {metrics?.Network?.inputUnit} /{" "}
								{metrics?.Network?.output} {metrics?.Network?.outputUnit}
							</p>
						</Card>

						<Card className="p-6 bg-transparent">
							<div className="flex items-center gap-2">
								<HardDrive className="h-4 w-4 text-muted-foreground" />
								<h3 className="text-sm font-medium">Block I/O</h3>
							</div>
							<p className="mt-2 text-2xl font-bold">
								{metrics?.BlockIO?.read} {metrics?.BlockIO?.readUnit} /{" "}
								{metrics?.BlockIO?.write} {metrics?.BlockIO?.writeUnit}
							</p>
						</Card>
					</div>

					<div className="grid gap-4 grid-cols-1 md:grid-cols-1 xl:grid-cols-2">
						<ContainerCPUChart data={historicalData} domain={domain} />
						<ContainerMemoryChart data={historicalData} domain={domain} />
						<ContainerBlockChart data={historicalData} domain={domain} />
						<ContainerNetworkChart data={historicalData} domain={domain} />
					</div>
				</>
			)}
		</>
	);
};
