import { ListLoader, RowList } from "~/components/shared/list-states";
import { api } from "~/utils/api";
import { NodeCard } from "./details/details-card";

interface Props {
	serverId?: string;
}

export default function SwarmMonitorCard({ serverId }: Props) {
	const { data: nodes, isPending } = api.swarm.getNodes.useQuery({
		serverId,
	});

	const totalNodes = nodes?.length ?? 0;
	const activeNodes = nodes?.filter((node) => node.Status === "Ready") ?? [];
	const managerNodes =
		nodes?.filter(
			(node) =>
				node.ManagerStatus === "Leader" || node.ManagerStatus === "Reachable",
		) ?? [];

	if (isPending) return <ListLoader rows={2} />;
	if (!nodes) {
		return (
			<p className="rounded-lg border border-v2-line-2 px-4 py-6 text-center text-sm text-v2-muted">
				Couldn't load the swarm nodes.
			</p>
		);
	}

	return (
		<div className="flex flex-col gap-3">
			<div className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-lg border border-v2-line-2 px-4 py-3">
				{[
					[totalNodes, totalNodes === 1 ? "node" : "nodes"],
					[`${activeNodes.length}/${totalNodes}`, "ready"],
					[`${managerNodes.length}/${totalNodes}`, "managers"],
				].map(([value, label]) => (
					<span key={label} className="flex items-baseline gap-1.5">
						<span className="text-lg font-medium tabular-nums">{value}</span>
						<span className="text-xs text-v2-muted">{label}</span>
					</span>
				))}
			</div>
			<RowList>
				{nodes.map((node) => (
					<NodeCard key={node.ID} node={node} serverId={serverId} />
				))}
			</RowList>
		</div>
	);
}
