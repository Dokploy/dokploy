import { Download, Loader2, RefreshCw } from "lucide-react";
import { useState } from "react";
import { CodeEditor } from "~/components/shared/code-editor";
import { Row, RowList, StatusPill } from "~/components/shared/list-states";
import { Button } from "~/components/ui/button";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "~/components/ui/select";
import { cn } from "~/lib/utils";
import { api } from "~/utils/api";

interface Props {
	serverId?: string;
}

const bytesToGb = (bytes: number) => (bytes / 1024 ** 3).toFixed(1);
const nanoCpusToCores = (nanoCpus: number) => (nanoCpus / 1e9).toFixed(2);
const pct = (used: number, total: number) =>
	Math.min(100, Math.round((used / (total || 1)) * 100));

const SINCE_HOURS_OPTIONS = [
	{ label: "Last hour", value: 1 },
	{ label: "Last 6 hours", value: 6 },
	{ label: "Last 24 hours", value: 24 },
	{ label: "Last 7 days", value: 168 },
];

export const ShowHealth = ({ serverId }: Props) => {
	const [sinceHours, setSinceHours] = useState(24);
	const {
		data: health,
		isFetching,
		refetch,
		isFetched,
	} = api.docker.getServerHealth.useQuery(
		{ serverId, sinceHours },
		{ refetchOnMount: false, refetchOnWindowFocus: false },
	);

	const memUsedPct = health
		? pct(health.resources.memUsedBytes, health.resources.memTotalBytes)
		: 0;
	const diskUsedPct = health
		? pct(health.disk.usedBytes, health.disk.totalBytes)
		: 0;
	const inotifyUsedPct = health
		? pct(health.inotify.currentInstances, health.inotify.maxInstances)
		: 0;

	const daemonLogsWindowText = health?.daemonLogsWindow
		? `Logs from ${new Date(health.daemonLogsWindow.fromEpoch * 1000).toLocaleString()} to ${new Date(health.daemonLogsWindow.toEpoch * 1000).toLocaleString()}`
		: null;
	const daemonErrorsText = [
		daemonLogsWindowText,
		health && health.daemonErrors.length > 0
			? health.daemonErrors.join("\n")
			: "(no daemon errors matched in this window)",
	]
		.filter(Boolean)
		.join("\n\n");

	const buildHealthReport = () => {
		if (!health) return "";
		const lines: string[] = [];
		lines.push("# Dokploy server health report");
		lines.push(`Generated: ${new Date(health.checkedAt).toLocaleString()}`);
		lines.push(
			`Window: ${SINCE_HOURS_OPTIONS.find((o) => o.value === sinceHours)?.label ?? `${sinceHours}h`}`,
		);
		lines.push("");

		lines.push("## Containers & services");
		lines.push(`Containers: ${health.containers.containerCount}`);
		lines.push(`Swarm services: ${health.containers.serviceCount}`);
		lines.push("");

		lines.push("## Host resources");
		lines.push(
			`Memory: ${bytesToGb(health.resources.memUsedBytes)} / ${bytesToGb(health.resources.memTotalBytes)} GB`,
		);
		lines.push(`CPU cores: ${health.resources.cpuCount}`);
		lines.push("");

		lines.push("## Disk (/)");
		lines.push(
			`${bytesToGb(health.disk.usedBytes)} / ${bytesToGb(health.disk.totalBytes)} GB`,
		);
		lines.push("");

		lines.push("## Inotify");
		lines.push(
			`max_user_instances: ${health.inotify.currentInstances} / ${health.inotify.maxInstances}`,
		);
		lines.push(`max_user_watches: ${health.inotify.maxWatches}`);
		lines.push(`max_queued_events: ${health.inotify.maxQueuedEvents}`);
		lines.push(
			`Persisted in sysctl: ${health.inotify.persisted ? "yes" : "no"}`,
		);
		lines.push("");

		lines.push("## Docker networks");
		lines.push(`Total networks: ${health.dockerNetworks.count}`);
		if (health.dockerNetworks.addressPools) {
			lines.push(
				`default-address-pools: ${JSON.stringify(health.dockerNetworks.addressPools)}`,
			);
		}
		if (health.dockerNetworks.usageError) {
			lines.push(
				`Could not read network IP usage: ${health.dockerNetworks.usageError}`,
			);
		} else if (health.dockerNetworks.usage.length > 0) {
			lines.push("");
			lines.push(
				"| Network | Driver | Subnet | IPs in use | Capacity | Usage |",
			);
			lines.push("|---|---|---|---|---|---|");
			for (const n of health.dockerNetworks.usage) {
				lines.push(
					`| ${n.name} | ${n.driver} | ${n.subnet ?? "auto"} | ${n.containersInUse} | ${n.capacity ?? "—"} | ${n.percentUsed ?? "—"}% |`,
				);
			}
		}
		lines.push("");

		if (health.reservation) {
			lines.push("## Memory/CPU reservation");
			lines.push(
				`Reserved memory: ${bytesToGb(health.reservation.memoryReservedBytes)} GB`,
			);
			lines.push(
				`Reserved CPU: ${nanoCpusToCores(health.reservation.cpuReservedNanoCpus)} cores`,
			);
			lines.push(`Across ${health.reservation.appCount} Application services`);
			if (health.reservation.unsupportedComposeCount > 0) {
				lines.push(
					`${health.reservation.unsupportedComposeCount} Compose service(s) not included (not tracked per-service)`,
				);
			}
			lines.push("");
		}

		lines.push("## Docker daemon errors (raw)");
		lines.push("```");
		lines.push(daemonErrorsText);
		lines.push("```");

		return lines.join("\n");
	};

	const handleDownload = () => {
		const report = buildHealthReport();
		if (!report) return;
		const blob = new Blob([report], { type: "text/markdown" });
		const url = URL.createObjectURL(blob);
		const a = document.createElement("a");
		a.href = url;
		a.download = `dokploy-health-report-${new Date().toISOString().replace(/[:.]/g, "-")}.md`;
		a.click();
		URL.revokeObjectURL(url);
	};

	const hasMem = !!health?.resources.memTotalBytes;
	const hasDisk = !!health?.disk.totalBytes;
	const stats = health && [
		{
			label: "Containers",
			value: String(health.containers.containerCount),
			note: `${health.containers.serviceCount} swarm services`,
		},
		{
			label: "Memory",
			value: hasMem ? `${memUsedPct}%` : "—",
			note: hasMem
				? `${bytesToGb(health.resources.memUsedBytes)} of ${bytesToGb(health.resources.memTotalBytes)} GB`
				: "Not reported",
		},
		{
			label: "Disk",
			value: hasDisk ? `${diskUsedPct}%` : "—",
			note: hasDisk
				? `${bytesToGb(health.disk.usedBytes)} of ${bytesToGb(health.disk.totalBytes)} GB`
				: "Not reported",
		},
		{
			label: "Inotify",
			value: health.inotify.maxInstances ? `${inotifyUsedPct}%` : "—",
			note: health.inotify.maxInstances
				? `${health.inotify.currentInstances} of ${health.inotify.maxInstances.toLocaleString()} instances`
				: "Not reported",
		},
		{
			label: "Networks",
			value: String(health.dockerNetworks.count),
			note: health.dockerNetworks.addressPools
				? "Custom address pool"
				: "Default address pool",
		},
		...(health.reservation
			? [
					{
						label: "Reserved",
						value: `${nanoCpusToCores(health.reservation.cpuReservedNanoCpus)} CPU`,
						note: `${bytesToGb(health.reservation.memoryReservedBytes)} GB memory`,
					},
				]
			: []),
	];
	const nearPoolLimit =
		!!health &&
		!health.dockerNetworks.addressPools &&
		health.dockerNetworks.count >= 25;

	return (
		<div className="flex w-full flex-col gap-4">
			<div className="flex flex-wrap items-center gap-2">
				<Select
					value={String(sinceHours)}
					onValueChange={(v) => setSinceHours(Number(v))}
				>
					<SelectTrigger className="w-[160px]">
						<SelectValue />
					</SelectTrigger>
					<SelectContent>
						{SINCE_HOURS_OPTIONS.map((opt) => (
							<SelectItem key={opt.value} value={String(opt.value)}>
								{opt.label}
							</SelectItem>
						))}
					</SelectContent>
				</Select>
				<Button
					variant="outline"
					onClick={() => refetch()}
					disabled={isFetching}
				>
					{isFetching ? (
						<Loader2 className="size-4 animate-spin" />
					) : (
						<RefreshCw className="size-4" />
					)}
					{isFetched ? "Re-check" : "Check"}
				</Button>
				{health && !health.error && (
					<Button
						variant="ghost"
						size="icon"
						className="ml-auto text-v2-muted"
						aria-label="Download report"
						title="Download report"
						onClick={handleDownload}
					>
						<Download className="size-4" />
					</Button>
				)}
			</div>

			{isFetching && !health && (
				<div className="flex items-center justify-center gap-2 rounded-lg border border-v2-line-2 py-10 text-sm text-v2-muted">
					<Loader2 className="size-4 animate-spin" />
					Checking server
				</div>
			)}

			{health?.error && (
				<p className="rounded-md border border-red-500/25 bg-red-500/10 px-3 py-2 text-sm text-red-400">
					Couldn't read server health: {health.error}
				</p>
			)}

			{stats && !health?.error && (
				<div
					className={cn(
						"grid grid-cols-2 gap-x-6 gap-y-4 rounded-lg border border-v2-line-2 p-4 transition-opacity md:grid-cols-3 xl:grid-cols-6",
						isFetching && "opacity-50",
					)}
				>
					{stats.map((stat) => (
						<div key={stat.label} className="flex min-w-0 flex-col gap-1">
							<span className="text-xs text-v2-muted">{stat.label}</span>
							<span className="text-lg font-medium tabular-nums">
								{stat.value}
							</span>
							<span className="truncate text-xs text-v2-muted">
								{stat.note}
							</span>
						</div>
					))}
				</div>
			)}

			{nearPoolLimit && (
				<p className="rounded-md border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-xs text-v2-muted">
					<span className="font-medium text-amber-500">
						Close to the default address pool limit.
					</span>{" "}
					Set <code>default-address-pools</code> in /etc/docker/daemon.json to
					create more networks.
				</p>
			)}

			{health &&
				!health.error &&
				(health.dockerNetworks.usage.length > 0 ||
					health.dockerNetworks.usageError) && (
					<section className="flex flex-col gap-2">
						<h4 className="v2-label">Network IP usage</h4>
						{health.dockerNetworks.usageError ? (
							<p className="text-sm text-red-400">
								{health.dockerNetworks.usageError}
							</p>
						) : (
							<RowList>
								{health.dockerNetworks.usage.map((n) => (
									<Row
										key={n.name}
										title={<span className="truncate">{n.name}</span>}
										meta={[n.driver, n.subnet ?? "auto subnet"].join(" · ")}
										status={
											<span className="flex shrink-0 items-center gap-3">
												<span className="text-xs tabular-nums text-v2-muted">
													{n.capacity !== null
														? `${n.containersInUse} / ${n.capacity}`
														: n.containersInUse}
												</span>
												{n.percentUsed !== null && (
													<StatusPill
														tone={
															n.percentUsed >= 90
																? "error"
																: n.percentUsed >= 70
																	? "warning"
																	: "muted"
														}
													>
														{n.percentUsed}%
													</StatusPill>
												)}
											</span>
										}
									/>
								))}
							</RowList>
						)}
					</section>
				)}

			{health && !health.error && (
				<section className="flex flex-col gap-2">
					<h4 className="v2-label">Daemon errors</h4>
					<CodeEditor
						value={daemonErrorsText}
						language="shell"
						disabled
						lineWrapping
						wrapperClassName="h-48 rounded-lg border border-v2-line-2"
					/>
				</section>
			)}
		</div>
	);
};
