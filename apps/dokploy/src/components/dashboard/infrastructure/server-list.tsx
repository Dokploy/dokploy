import { Link } from "@tanstack/react-router";
import { formatPercent } from "~/components/dashboard/monitoring/server/metric-chart";
import { type InfraServer, LOCAL_SERVER } from "./sections";
import {
	ConnectionStatus,
	UsageBar,
	useServerSummary,
	useServerUsage,
} from "./server-card";

const TH = "px-4 py-2.5 text-left font-normal";
const TD = "px-4 py-3";

interface Props {
	servers: InfraServer[];
	showLocal: boolean;
}

export const ServerList = ({ servers, showLocal }: Props) => (
	<div className="app-sheet overflow-hidden">
		<table className="w-full table-fixed text-sm">
			<thead>
				<tr className="app-label border-b border-border">
					<th className={TH}>Server</th>
					<th className={`${TH} w-36`}>Status</th>
					<th className={`${TH} w-24 max-lg:hidden`}>Type</th>
					<th className={`${TH} w-32 max-md:hidden`}>CPU</th>
					<th className={`${TH} w-32 max-md:hidden`}>Memory</th>
					<th className={`${TH} w-32 max-md:hidden`}>Disk</th>
				</tr>
			</thead>
			<tbody className="divide-y divide-border">
				{showLocal && <ServerRow />}
				{servers.map((server) => (
					<ServerRow key={server.serverId} server={server} />
				))}
			</tbody>
		</table>
	</div>
);

const ServerRow = ({ server }: { server?: InfraServer }) => {
	const serverId = server?.serverId;
	const { name, ipAddress, role, canSeeMetrics } = useServerSummary(server);
	const { usage, note } = useServerUsage(serverId, canSeeMetrics);
	const emptyNote = canSeeMetrics
		? note
		: server?.serverType === "build"
			? "Only runs builds"
			: "";

	return (
		<tr className="relative transition-colors hover:bg-muted has-[a:focus-visible]:bg-muted">
			<td className={TD}>
				<div className="flex min-w-0 flex-col gap-0.5">
					<Link
						to="/infrastructure/$serverId"
						params={{ serverId: serverId ?? LOCAL_SERVER }}
						resetScroll={false}
						className="truncate font-semibold outline-none after:absolute after:inset-0"
					>
						{name}
					</Link>
					{ipAddress && (
						<span className="truncate text-xs text-muted-foreground">
							{ipAddress}
						</span>
					)}
				</div>
			</td>
			<td className={TD}>
				<div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
					<ConnectionStatus serverId={serverId} />
				</div>
			</td>
			<td className={`${TD} text-xs text-muted-foreground max-lg:hidden`}>
				{role}
			</td>
			{emptyNote !== undefined ? (
				<td
					colSpan={3}
					className={`${TD} text-xs text-muted-foreground/75 max-md:hidden`}
				>
					{emptyNote}
				</td>
			) : (
				usage.map((item) => (
					<td
						key={item.label}
						title={item.detail}
						className={`${TD} max-md:hidden`}
					>
						<div className="flex flex-col gap-1.5">
							<span className="text-xs font-semibold tabular-nums">
								{item.percent === undefined ? "–" : formatPercent(item.percent)}
							</span>
							<UsageBar percent={item.percent} />
						</div>
					</td>
				))
			)}
		</tr>
	);
};
