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

	const fullNetworks =
		health?.dockerNetworks.usage.filter((n) => (n.percentUsed ?? 0) >= 85) ??
		[];

	return (
		<>
			{healthPending && permissions?.server.read && canReadDocker && (
				<div className="flex h-[92px] items-center justify-center gap-2 rounded-lg border border-v2-line-2 text-sm text-v2-muted">
					<Loader2 className="size-4 animate-spin" />
					Checking server
				</div>
			)}
			{health && (
				<div className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-lg border border-v2-line-2 px-4 py-3">
					<span className="flex items-baseline gap-2">
						<span className="text-lg font-medium tabular-nums">
							{health.containers.containerCount}
						</span>
						<span className="text-xs text-v2-muted">
							containers · {health.containers.serviceCount} swarm services
						</span>
					</span>
					<span className="ml-auto flex items-center gap-2 text-xs text-v2-muted">
						<span
							aria-hidden
							className={cn(
								"size-2 rounded-full",
								health.error ? "bg-v2-err" : "bg-v2-ok",
							)}
						/>
						{health.error ??
							`Online · checked ${new Date(health.checkedAt).toLocaleTimeString()}`}
					</span>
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
									title={<span className="truncate">{container.name}</span>}
									meta={[container.image, container.status, container.ports]
										.filter(Boolean)
										.join(" · ")}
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
