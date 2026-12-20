import { Link } from "@tanstack/react-router";
import { formatDistanceToNow } from "date-fns";
import { ProjectActions } from "./project-actions";
import type { ProjectRow } from "./project-services";
import { STATUS_LABEL, StatusDot } from "./status-dot";

interface Props {
	rows: ProjectRow[];
}

const TH = "app-label border-b border-border px-[18px] py-3 font-normal";
const TD = "border-b border-accent px-[18px] py-3.5";

export const ProjectsTable = ({ rows }: Props) => (
	<div className="relative overflow-x-auto border border-border bg-card rounded-lg">
		<table className="w-full min-w-[760px] border-collapse text-sm">
			<thead>
				<tr className="text-left">
					<th className={TH}>Project</th>
					<th className={TH}>Services</th>
					<th className={TH}>Environments</th>
					<th className={TH}>Status</th>
					<th className={`${TH} text-right`}>Created</th>
					<th className={TH}>
						<span className="sr-only">Actions</span>
					</th>
				</tr>
			</thead>
			<tbody>
				{rows.map(({ project, services, health }) => (
					<tr
						key={project.projectId}
						className="relative transition-colors hover:bg-muted"
					>
						<td className={TD}>
							<Link
								to="/project/$projectId"
								params={{ projectId: project.projectId }}
								className="font-semibold after:absolute after:inset-0"
							>
								{project.name}
							</Link>
							{project.description && (
								<div className="mt-0.5 text-xs text-muted-foreground">
									{project.description}
								</div>
							)}
						</td>
						<td className={`${TD} text-foreground/85`}>{services.length}</td>
						<td className={`${TD} font-sans text-xs text-muted-foreground`}>
							{project.environments.map((env) => env.name).join(", ")}
						</td>
						<td className={TD}>
							<span className="inline-flex items-center gap-1.5 text-[13px]">
								<StatusDot status={health} className="size-2" />
								{STATUS_LABEL[health]}
							</span>
						</td>
						<td
							className={`${TD} text-right font-sans text-xs text-muted-foreground`}
						>
							{formatDistanceToNow(new Date(project.createdAt), {
								addSuffix: true,
							})}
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
