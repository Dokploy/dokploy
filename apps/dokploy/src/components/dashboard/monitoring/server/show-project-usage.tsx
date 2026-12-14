import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "~/components/ui/card";
import {
	Table,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
	TableRow,
} from "~/components/ui/table";
import { api, type RouterOutputs } from "~/utils/api";
import { formatBytes, formatPercent } from "./metric-chart";
import { listServiceOwners, sumByProject } from "./project-usage";

interface Props {
	containers: RouterOutputs["server"]["getAgentLatestContainers"]["containers"];
}

export const ShowProjectUsage = ({ containers }: Props) => {
	const { data: projects } = api.project.all.useQuery();
	const rows = sumByProject(containers, listServiceOwners(projects ?? []));

	if (!rows.length) {
		return null;
	}

	return (
		<Card className="bg-transparent">
			<CardHeader>
				<CardTitle>Usage by Project</CardTitle>
				<CardDescription>
					CPU and memory of running containers on this server, summed per
					project.
				</CardDescription>
			</CardHeader>
			<CardContent>
				<div className="overflow-x-auto rounded-lg border">
					<Table>
						<TableHeader>
							<TableRow>
								<TableHead>Project</TableHead>
								<TableHead>Containers</TableHead>
								<TableHead>CPU</TableHead>
								<TableHead>Memory</TableHead>
							</TableRow>
						</TableHeader>
						<TableBody>
							{rows.map((row) => (
								<TableRow key={row.projectId}>
									<TableCell className="font-medium">
										{row.projectName}
									</TableCell>
									<TableCell>{row.containers}</TableCell>
									<TableCell>{formatPercent(row.cpu)}</TableCell>
									<TableCell>{formatBytes(row.memUsed)}</TableCell>
								</TableRow>
							))}
						</TableBody>
					</Table>
				</div>
			</CardContent>
		</Card>
	);
};
