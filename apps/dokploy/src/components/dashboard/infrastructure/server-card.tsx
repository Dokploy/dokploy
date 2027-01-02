import { Link } from "@tanstack/react-router";
import { ServerIcon } from "lucide-react";
import type { ReactNode } from "react";
import {
	formatBytes,
	formatPercent,
} from "~/components/dashboard/monitoring/server/metric-chart";
import { cn } from "~/lib/utils";
import { api } from "~/utils/api";
import { CONNECTION_CHECK } from "./connection-check";
import { type InfraServer, LOCAL_SERVER, visibleSections } from "./sections";

const STALE_METRICS_MS = 3 * 60 * 1000;

interface Props {
	/** Omitted for the server Dokploy itself runs on. */
	server?: InfraServer;
}

export const useServerSummary = (server?: InfraServer) => {
	const { data: isCloud } = api.settings.isCloud.useQuery();
	const { data: permissions } = api.user.getPermissions.useQuery();
	const { data: webServer } = api.settings.getWebServerSettings.useQuery(
		undefined,
		{ enabled: !server && isCloud === false },
	);
	return {
		name: server?.name ?? "Dokploy Server",
		ipAddress: server ? server.ipAddress : webServer?.serverIp,
		role: !server
			? "Local"
			: server.serverType === "build"
				? "Build"
				: "Remote",
		canSeeMetrics: visibleSections({
			permissions,
			isCloud,
			server,
		}).includes("monitoring"),
	};
};

export const ServerCard = ({ server }: Props) => {
	const serverId = server?.serverId;
	const { name, ipAddress, role, canSeeMetrics } = useServerSummary(server);

	return (
		<article className="app-stack app-stack-hover flex min-w-0 flex-col has-[a:focus-visible]:ring-2 has-[a:focus-visible]:ring-ring">
			<div className="flex h-9 flex-none items-center gap-2 px-4 text-xs tracking-wide text-muted-foreground">
				<ConnectionStatus serverId={serverId} />
				<span className="flex-1" />
				<span>{role}</span>
			</div>
			<div className="app-sheet flex flex-1 flex-col gap-5 p-4">
				<div className="flex items-center gap-3">
					<span className="flex size-10 flex-none items-center justify-center rounded-md bg-muted ring-1 ring-input ring-inset">
						<ServerIcon className="size-4 text-muted-foreground" aria-hidden />
					</span>
					<div className="flex min-w-0 flex-1 flex-col gap-0.5">
						<Link
							to="/infrastructure/$serverId"
							params={{ serverId: serverId ?? LOCAL_SERVER }}
							resetScroll={false}
							className="truncate text-base font-semibold tracking-[-0.01em] outline-none after:absolute after:inset-0"
						>
							{name}
						</Link>
						{ipAddress && (
							<span className="truncate text-xs text-muted-foreground">
								{ipAddress}
							</span>
						)}
					</div>
				</div>
				{/* As tall as the usage bars, so cards without them line up with the others. */}
				<div className="mt-auto flex min-h-[54px] flex-col justify-end">
					{canSeeMetrics ? (
						<ServerUsage serverId={serverId} />
					) : (
						server?.serverType === "build" && (
							<CardNote>Only runs builds</CardNote>
						)
					)}
				</div>
			</div>
		</article>
	);
};

const CardNote = ({ children }: { children: ReactNode }) => (
	<p className="text-xs text-muted-foreground/75">{children}</p>
);

export const UsageBar = ({ percent = 0 }: { percent?: number }) => (
	<div aria-hidden className="h-1.5 overflow-hidden rounded-full bg-border">
		<div
			className="h-full rounded-full bg-foreground"
			style={{ width: `${Math.min(percent, 100)}%` }}
		/>
	</div>
);

export const useServerUsage = (serverId?: string, enabled = true) => {
	// Same input as the Monitoring tab's default range, so opening the server reuses this response.
	const { data, isPending } = api.server.getAgentMetrics.useQuery(
		{ serverId, range: "1h" },
		{ enabled, refetchInterval: 60_000 },
	);
	const last = data?.points.at(-1);
	const fresh =
		last && Date.now() - last.timestamp < STALE_METRICS_MS ? last : undefined;
	const percent = (used: number, total: number) =>
		total ? (used / total) * 100 : 0;
	const usage = [
		{ label: "CPU", percent: fresh?.cpu },
		{
			label: "Memory",
			percent: fresh && percent(fresh.memUsed, fresh.memTotal),
			detail:
				fresh &&
				`${formatBytes(fresh.memUsed)} / ${formatBytes(fresh.memTotal)}`,
		},
		{
			label: "Disk",
			percent: fresh && percent(fresh.diskUsed, fresh.diskTotal),
			detail:
				fresh &&
				`${formatBytes(fresh.diskUsed)} / ${formatBytes(fresh.diskTotal)}`,
		},
	];

	const note =
		isPending || fresh
			? undefined
			: data && !data.enabled
				? "Monitoring is off"
				: "No recent metrics";
	return { usage, note };
};

const ServerUsage = ({ serverId }: { serverId?: string }) => {
	const { usage, note } = useServerUsage(serverId);
	if (note) return <CardNote>{note}</CardNote>;

	return (
		<div className="grid grid-cols-3 gap-4">
			{usage.map((item) => (
				<div
					key={item.label}
					title={item.detail}
					className="flex min-w-0 flex-col gap-1.5"
				>
					<span className="text-xs text-muted-foreground">{item.label}</span>
					<span className="text-sm font-semibold tabular-nums">
						{item.percent === undefined ? "–" : formatPercent(item.percent)}
					</span>
					<UsageBar percent={item.percent} />
				</div>
			))}
		</div>
	);
};

export const ConnectionStatus = ({ serverId }: { serverId?: string }) => {
	const { data: permissions } = api.user.getPermissions.useQuery();
	const canCheck = !!serverId && !!permissions?.server.read;
	const { isSuccess, isError } = api.server.checkConnection.useQuery(
		{ serverId: serverId ?? "" },
		{ ...CONNECTION_CHECK, enabled: canCheck },
	);
	const ok = !serverId || isSuccess;
	const label = ok
		? "Reachable"
		: isError
			? "Unreachable"
			: canCheck
				? "Checking"
				: "Status unavailable";
	return (
		<>
			<span
				aria-hidden
				className={cn(
					"size-2 flex-none rounded-full",
					ok
						? "bg-green-600 dark:bg-green-500"
						: isError
							? "bg-destructive"
							: "bg-muted-foreground/70",
				)}
			/>
			<span className="truncate">{label}</span>
		</>
	);
};
