import { Link } from "@tanstack/react-router";
import { AlertTriangle, Loader2 } from "lucide-react";
import { cn } from "~/lib/utils";
import { api } from "~/utils/api";

interface Props {
	serverId?: string;
}

const gb = (bytes: number) => `${(bytes / 1024 ** 3).toFixed(1)} GB`;
const pct = (used: number, total: number) =>
	Math.min(100, Math.round((used / (total || 1)) * 100));

const STATE_DOT: Record<string, string> = {
	running: "bg-v2-ok",
	restarting: "bg-v2-warn",
	paused: "bg-v2-warn",
	created: "bg-v2-faint",
	exited: "bg-v2-err",
	dead: "bg-v2-err",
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

	const tiles = health && [
		{
			label: "Status",
			value: health.error ? "Unreachable" : "Online",
			note:
				health.error ??
				`Checked ${new Date(health.checkedAt).toLocaleTimeString()}`,
			dot: health.error ? "bg-v2-err" : "bg-v2-ok",
		},
		{
			label: "CPU",
			value: `${health.resources.cpuCount} vCPU`,
			note: health.reservation
				? `${(health.reservation.cpuReservedNanoCpus / 1e9).toFixed(2)} cores reserved`
				: "",
		},
		{
			label: "Memory",
			value: `${memPct}%`,
			note: `${gb(health.resources.memUsedBytes)} of ${gb(health.resources.memTotalBytes)}`,
		},
		{
			label: "Disk",
			value: `${diskPct}%`,
			note:
				diskPct >= 85
					? "High · clean up images"
					: `${gb(health.disk.usedBytes)} of ${gb(health.disk.totalBytes)}`,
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
				<div className="flex h-[98px] items-center justify-center gap-2 border border-v2-line-2 bg-v2-surface text-sm text-v2-muted rounded-lg">
					Checking server <Loader2 className="size-4 animate-spin" />
				</div>
			)}
			{tiles && (
				<div className="grid grid-cols-[repeat(auto-fit,minmax(160px,1fr))] border border-v2-line-2 bg-v2-surface overflow-hidden rounded-lg">
					{tiles.map((tile) => (
						<div
							key={tile.label}
							className="flex min-w-0 flex-col gap-2 border-r border-v2-line px-5 py-[18px]"
						>
							<span className="v2-label">{tile.label}</span>
							<span className="flex items-center gap-2 text-[22px] font-medium tracking-[-0.02em]">
								{tile.dot && (
									<span
										aria-hidden
										className={cn("size-2 flex-none rounded-full", tile.dot)}
									/>
								)}
								{tile.value}
							</span>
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
					className="flex flex-wrap items-center gap-x-[18px] gap-y-3 border border-v2-build/40 bg-v2-build/8 px-[18px] py-4 rounded-lg"
				>
					<AlertTriangle className="size-[18px] text-v2-build" />
					<div className="flex flex-[1_1_320px] flex-col gap-1">
						<span className="text-sm font-semibold">
							{network.name} is {network.percentUsed}% full
						</span>
						<span className="text-[13px] text-v2-text-2">
							{network.containersInUse} of {network.capacity} addresses
							{network.subnet ? ` in ${network.subnet}` : ""} are in use. New
							services may fail to start once it is full.
						</span>
					</div>
				</div>
			))}
			{canReadDocker && (
				<section className="flex flex-col gap-3">
					<div className="flex flex-wrap items-center gap-x-3.5 gap-y-2.5">
						<h2 className="text-base font-semibold">Containers</h2>
						<span className="text-[13px] text-v2-muted">
							{containers ? `${containers.length} on this server` : ""}
						</span>
						<span className="flex-1" />
						<Link
							to="/infrastructure/{-$serverId}"
							params={{ serverId }}
							search={{ section: "containers" }}
							className="v2-label transition-colors hover:text-v2-text"
						>
							View all →
						</Link>
					</div>
					<div className="overflow-x-auto border border-v2-line-2 bg-v2-surface rounded-lg">
						<table className="w-full min-w-[720px] border-collapse text-sm">
							<thead>
								<tr>
									{["Container", "State", "Status", "Ports"].map((col) => (
										<th
											key={col}
											className="v2-label border-b border-v2-line px-4 py-[11px] text-left font-normal whitespace-nowrap"
										>
											{col}
										</th>
									))}
								</tr>
							</thead>
							<tbody>
								{containersPending && (
									<tr>
										<td colSpan={4} className="px-4 py-6 text-v2-muted">
											<span className="flex items-center gap-2">
												Loading <Loader2 className="size-4 animate-spin" />
											</span>
										</td>
									</tr>
								)}
								{containers?.length === 0 && (
									<tr>
										<td colSpan={4} className="px-4 py-6 text-v2-muted">
											No containers on this server.
										</td>
									</tr>
								)}
								{containers?.slice(0, 8).map((container) => (
									<tr
										key={container.containerId}
										className="transition-colors hover:bg-v2-row"
									>
										<td className="border-b border-v2-hover px-4 py-3">
											<span className="font-semibold">{container.name}</span>
											<div className="mt-[3px] font-mono-v2 text-[11px] text-v2-muted">
												{container.image}
											</div>
										</td>
										<td className="border-b border-v2-hover px-4 py-3">
											<span className="inline-flex items-center gap-[7px] text-[13px] whitespace-nowrap capitalize">
												<span
													aria-hidden
													className={cn(
														"size-2 flex-none rounded-full",
														STATE_DOT[container.state] ?? "bg-v2-faint",
													)}
												/>
												{container.state}
											</span>
										</td>
										<td className="border-b border-v2-hover px-4 py-3 font-mono-v2 text-xs whitespace-nowrap text-v2-muted">
											{container.status}
										</td>
										<td className="border-b border-v2-hover px-4 py-3 font-mono-v2 text-xs text-v2-muted">
											{container.ports}
										</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
				</section>
			)}
		</>
	);
};
