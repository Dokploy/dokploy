import { ChevronDown, ChevronRight } from "lucide-react";
import { StatusPill } from "~/components/shared/list-states";
import {
	Collapsible,
	CollapsibleContent,
	CollapsibleTrigger,
} from "~/components/ui/collapsible";
import {
	Table,
	TableBody,
	TableHead,
	TableHeader,
	TableRow,
} from "~/components/ui/table";
import { ContainerRow } from "./container-row";
import type { ContainerStat, NodeGroup } from "./types";

interface NodeSectionProps {
	group: NodeGroup;
	isExpanded: boolean;
	onToggleNode: (nodeName: string) => void;
	findStatsForContainer: (taskName: string) => ContainerStat | undefined;
}

export const NodeSection = ({
	group,
	isExpanded,
	onToggleNode,
	findStatsForContainer,
}: NodeSectionProps) => {
	const runningCount = group.containers.filter((c) =>
		c.CurrentState.startsWith("Running"),
	).length;

	const nodeDown =
		group.nodeStatus &&
		(group.nodeStatus.Status !== "Ready" ||
			group.nodeStatus.Availability !== "Active");

	return (
		<Collapsible
			open={isExpanded}
			onOpenChange={() => onToggleNode(group.nodeName)}
		>
			<div className="overflow-hidden rounded-lg border border-v2-line-2">
				<CollapsibleTrigger asChild>
					<button
						type="button"
						className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-v2-row"
					>
						{isExpanded ? (
							<ChevronDown className="size-4 text-v2-muted" />
						) : (
							<ChevronRight className="size-4 text-v2-muted" />
						)}
						<span className="text-sm font-medium">{group.nodeName}</span>
						<span className="text-xs text-v2-muted">
							{group.nodeStatus?.ManagerStatus || "Worker"} ·{" "}
							{group.containers.length} container
							{group.containers.length !== 1 ? "s" : ""}
						</span>
						<span className="ml-auto">
							{nodeDown ? (
								<StatusPill tone="error">
									{group.nodeStatus?.Status} / {group.nodeStatus?.Availability}
								</StatusPill>
							) : (
								<StatusPill
									tone={
										runningCount === group.containers.length
											? "success"
											: "warning"
									}
								>
									{runningCount}/{group.containers.length} running
								</StatusPill>
							)}
						</span>
					</button>
				</CollapsibleTrigger>
				<CollapsibleContent>
					<div className="border-t border-v2-line">
						<Table>
							<TableHeader>
								<TableRow>
									<TableHead className="w-[250px]">Container</TableHead>
									<TableHead>State</TableHead>
									<TableHead className="text-right">CPU</TableHead>
									<TableHead className="text-right">Memory</TableHead>
									<TableHead className="text-right">Block I/O</TableHead>
									<TableHead className="text-right">Network I/O</TableHead>
								</TableRow>
							</TableHeader>
							<TableBody>
								{group.containers.map((container) => {
									const stat = findStatsForContainer(container.Name);
									return (
										<ContainerRow
											key={container.ID}
											container={container}
											stat={stat}
										/>
									);
								})}
							</TableBody>
						</Table>
					</div>
				</CollapsibleContent>
			</div>
		</Collapsible>
	);
};
