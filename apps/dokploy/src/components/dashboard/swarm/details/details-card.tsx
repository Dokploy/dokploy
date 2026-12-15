import { Row, StatusPill } from "~/components/shared/list-states";
import { api } from "~/utils/api";
import { ShowNodeApplications } from "../applications/show-applications";
import { ShowNodeConfig } from "./show-node-config";

export interface SwarmList {
	ID: string;
	Hostname: string;
	Availability: string;
	EngineVersion: string;
	Status: string;
	ManagerStatus: string;
	TLSStatus: string;
}

interface Props {
	node: SwarmList;
	serverId?: string;
}

export function NodeCard({ node, serverId }: Props) {
	const { data } = api.swarm.getNodeInfo.useQuery({
		nodeId: node.ID,
		serverId,
	});
	const cpus = data?.Description?.Resources?.NanoCPUs;
	const memory = data?.Description?.Resources?.MemoryBytes;

	return (
		<Row
			title={
				<>
					<span className="truncate">{node.Hostname}</span>
					<span className="shrink-0 text-xs font-normal text-v2-muted">
						{node.ManagerStatus || "Worker"}
					</span>
				</>
			}
			meta={[
				`Engine ${node.EngineVersion}`,
				cpus ? `${cpus / 1e9} CPU` : null,
				memory ? `${(memory / 1024 ** 3).toFixed(1)} GB` : null,
				data?.Status?.Addr,
				node.Availability !== "active" ? node.Availability : null,
			]
				.filter(Boolean)
				.join(" · ")}
			status={
				<StatusPill tone={node.Status === "Ready" ? "success" : "error"}>
					{node.Status === "Ready" ? "Ready" : node.Status}
				</StatusPill>
			}
			actions={
				<div className="flex items-center gap-1.5 pl-1">
					<ShowNodeConfig nodeId={node.ID} serverId={serverId} />
					<ShowNodeApplications serverId={serverId} />
				</div>
			}
		/>
	);
}
