import { Link } from "@tanstack/react-router";
import { formatDistanceToNow } from "date-fns";
import { ProjectActions } from "./project-actions";
import type { ProjectRow } from "./project-services";

interface Props {
	rows: ProjectRow[];
}

const TH =
	"border-b border-border px-4 py-2.5 text-xs font-medium text-muted-foreground";
const TD = "border-b border-border px-4 py-3 group-last:border-b-0";

export const ProjectsTable = ({ rows }: Props) => (
	<div className="relative overflow-x-auto rounded-lg border border-border">
		<table className="w-full min-w-[760px] border-collapse text-sm">
			<thead>
				<tr className="text-left">
					<th className={TH}>Project</th>
					<th className={TH}>Services</th>
					<th className={TH}>Environments</th>
					<th className={`${TH} text-right`}>Last deploy</th>
					<th className={TH}>
						<span className="sr-only">Actions</span>
					</th>
				</tr>
			</thead>
			<tbody>
				{rows.map(({ project, services, lastDeployedAt }) => (
					<tr
						key={project.projectId}
						className="group relative transition-colors hover:bg-card"
					>
						<td className={TD}>
							<Link
								to="/project/$projectId"
								params={{ projectId: project.projectId }}
								className="font-medium after:absolute after:inset-0"
							>
								{project.name}
							</Link>
							{project.description && (
								<div className="mt-0.5 text-xs text-muted-foreground">
									{project.description}
								</div>
							)}
						</td>
						<td
							className={`${TD} text-[13px] text-muted-foreground tabular-nums`}
						>
							{services.length}
						</td>
						<td className={`${TD} text-[13px] text-muted-foreground`}>
							{project.environments.map((env) => env.name).join(", ")}
						</td>
						<td
							className={`${TD} text-right text-[13px] text-muted-foreground`}
						>
							{lastDeployedAt
								? formatDistanceToNow(new Date(lastDeployedAt), {
										addSuffix: true,
									})
								: "—"}
						</td>
						<td className={`${TD} w-12 text-right`}>
							<ProjectActions
								project={project}
								hasServices={services.length > 0}
							/>
						</td>
					</tr>
				))}
			</tbody>
		</table>
	</div>
);
