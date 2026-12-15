import { Link } from "@tanstack/react-router";
import { AlertTriangle, Loader2 } from "lucide-react";
import {
	ListLoader,
	Row,
	RowList,
	StatusPill,
} from "~/components/shared/list-states";
import { cn } from "~/lib/utils";
import { api } from "~/utils/api";

interface Props {
	serverId?: string;
}

const gb = (bytes: number) => `${(bytes / 1024 ** 3).toFixed(1)} GB`;
const pct = (used: number, total: number) =>
	Math.min(100, Math.round((used / (total || 1)) * 100));

const STATE_TONE: Record<string, "success" | "warning" | "error" | "muted"> = {
	running: "success",
	restarting: "warning",
	paused: "warning",
	created: "muted",
	exited: "error",
	dead: "error",
};

export const Overview = ({ serverId }: Props) => {
	const { data: permissions } = api.user.getPermissions.useQuery();
	const canReadDocker = !!permissions?.docker.read;
	const { data: health, isPending: healthPending } =
		api.docker.getServerHealth.useQuery(
			{ serverId, sinceHours: 1 },
			{
				enabled: canReadDocker && !!permissions?.server.read,
				refetchOnWindowFocus: false,
			},
		);
	const { data: containers, isPending: containersPending } =
		api.docker.getContainers.useQuery(
			{ serverId },
			{ enabled: canReadDocker, refetchOnWindowFocus: false },
		);

	const memPct = health
		? pct(health.resources.memUsedBytes, health.resources.memTotalBytes)
		: 0;
	const diskPct = health
		? pct(health.disk.usedBytes, health.disk.totalBytes)
		: 0;
	const fullNetworks =
		health?.dockerNetworks.usage.filter((n) => (n.percentUsed ?? 0) >= 85) ??
		[];

	const hasMem = !!health?.resources.memTotalBytes;
	const hasDisk = !!health?.disk.totalBytes;
	const tiles = health && [
		{
			label: "Status",
			value: health.error ? "Unreachable" : "Online",
			note:
				health.error ??
				`Checked ${new Date(health.checkedAt).toLocaleTimeString()}`,
			tone: health.error ? "bg-v2-err" : "bg-v2-ok",
		},
		{
			label: "CPU",
			value: health.resources.cpuCount
				? `${health.resources.cpuCount} vCPU`
				: "—",
			note: health.reservation?.cpuReservedNanoCpus
				? `${(health.reservation.cpuReservedNanoCpus / 1e9).toFixed(2)} cores reserved`
				: "No reservations",
		},
		{
			label: "Memory",
			value: hasMem ? `${memPct}%` : "—",
			note: hasMem
				? `${gb(health.resources.memUsedBytes)} of ${gb(health.resources.memTotalBytes)}`
				: "Not reported",
			percent: hasMem ? memPct : undefined,
		},
		{
			label: "Disk",
			value: hasDisk ? `${diskPct}%` : "—",
			note: !hasDisk
				? "Not reported"
				: diskPct >= 85
					? "High · clean up images"
					: `${gb(health.disk.usedBytes)} of ${gb(health.disk.totalBytes)}`,
			percent: hasDisk ? diskPct : undefined,
		},
		{
			label: "Containers",
			value: String(health.containers.containerCount),
			note: `${health.containers.serviceCount} swarm services`,
		},
	];

	return (
		<>
			{healthPending && permissions?.server.read && canReadDocker && (
				<div className="flex h-[92px] items-center justify-center gap-2 rounded-lg border border-v2-line-2 text-sm text-v2-muted">
					<Loader2 className="size-4 animate-spin" />
					Checking server
				</div>
			)}
			{tiles && (
				<div className="grid grid-cols-2 gap-x-6 gap-y-4 rounded-lg border border-v2-line-2 p-4 md:grid-cols-3 xl:grid-cols-5">
					{tiles.map((tile) => (
						<div key={tile.label} className="flex min-w-0 flex-col gap-1">
							<span className="text-xs text-v2-muted">{tile.label}</span>
							<span className="flex items-center gap-2 text-lg font-medium tabular-nums">
								{tile.tone && (
									<span
										aria-hidden
										className={cn("size-2 flex-none rounded-full", tile.tone)}
									/>
								)}
								{tile.value}
							</span>
							{tile.percent !== undefined ? (
								<span className="mt-1 h-1 overflow-hidden rounded-full bg-foreground/10">
									<span
										className={cn(
											"block h-full rounded-full",
											tile.percent >= 85 ? "bg-v2-err" : "bg-foreground/60",
										)}
										style={{ width: `${tile.percent}%` }}
									/>
								</span>
							) : null}
							<span className="truncate text-xs text-v2-muted">
								{tile.note}
							</span>
						</div>
					))}
				</div>
			)}
			{fullNetworks.map((network) => (
				<div
					key={network.name}
					role="status"
					className="flex items-start gap-3 rounded-lg border border-amber-500/30 bg-amber-500/5 px-4 py-3"
				>
					<AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-500" />
					<div className="flex flex-col gap-0.5">
						<span className="text-sm font-medium">
							{network.name} is {network.percentUsed}% full
						</span>
						<span className="text-xs text-v2-muted">
							{network.containersInUse} of {network.capacity} addresses
							{network.subnet ? ` in ${network.subnet}` : ""} in use. New
							services may fail to start once it is full.
						</span>
					</div>
				</div>
			))}
			{canReadDocker && (
				<section className="flex flex-col gap-3">
					<div className="flex items-center justify-between gap-3">
						<h3 className="v2-label">
							Containers{containers ? ` · ${containers.length}` : ""}
						</h3>
						<Link
							to="/infrastructure/{-$serverId}"
							params={{ serverId }}
							search={{ section: "containers" }}
							className="text-xs text-v2-muted transition-colors hover:text-v2-text"
						>
							View all →
						</Link>
					</div>
					{containersPending ? (
						<ListLoader rows={4} />
					) : !containers?.length ? (
						<p className="rounded-lg border border-v2-line-2 px-4 py-6 text-center text-sm text-v2-muted">
							No containers on this server.
						</p>
					) : (
						<RowList>
							{containers.slice(0, 8).map((container) => (
								<Row
									key={container.containerId}
									title={
										<span className="truncate font-mono">{container.name}</span>
									}
									meta={
										<span className="font-mono">
											{[container.image, container.status, container.ports]
												.filter(Boolean)
												.join(" · ")}
										</span>
									}
									status={
										<StatusPill tone={STATE_TONE[container.state] ?? "muted"}>
											{container.state}
										</StatusPill>
									}
								/>
							))}
						</RowList>
					)}
				</section>
			)}
		</>
	);
};
