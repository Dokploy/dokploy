import { Link } from "@tanstack/react-router";
import { formatDistanceToNow } from "date-fns";
import { ProjectActions, useProjectContextMenu } from "./project-actions";
import type { ProjectRow } from "./project-services";
import { STATUS_LABEL, StatusDot } from "./status-dot";

interface Props {
	rows: ProjectRow[];
}

const TH = "app-label border-b border-border px-[18px] py-3 font-normal";
const TD = "border-b border-accent px-[18px] py-3.5";

export const ProjectsTable = ({ rows }: Props) => (
	<div className="app-sheet overflow-x-auto">
		<table className="w-full lg:min-w-[760px] border-collapse text-sm">
			<thead>
				<tr className="text-left">
					<th className={TH}>Project</th>
					<th className={`${TH} max-md:hidden`}>Services</th>
					<th className={`${TH} max-lg:hidden`}>Environments</th>
					<th className={TH}>Status</th>
					<th className={`${TH} text-right max-lg:hidden`}>Created</th>
					<th className={TH}>
						<span className="sr-only">Actions</span>
					</th>
				</tr>
			</thead>
			<tbody>
				{rows.map((row) => (
					<ProjectTableRow key={row.project.projectId} {...row} />
				))}
			</tbody>
		</table>
	</div>
);

const ProjectTableRow = ({ project, services, health }: ProjectRow) => {
	const { onContextMenu, contextMenu } = useProjectContextMenu();

	return (
		<tr
			onContextMenu={onContextMenu}
			className="relative transition-colors hover:bg-muted [&:last-child>td]:border-b-0"
		>
			<td className={TD}>
				<Link
					to="/project/$projectId"
					params={{ projectId: project.projectId }}
					className="font-semibold [overflow-wrap:anywhere] after:absolute after:inset-0"
				>
					{project.name}
				</Link>
				{project.description && (
					<div className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">
						{project.description}
					</div>
				)}
			</td>
			<td className={`${TD} text-foreground/85 max-md:hidden`}>
				{services.length}
			</td>
			<td
				className={`${TD} font-sans text-xs text-muted-foreground max-lg:hidden`}
			>
				{project.environments.map((env) => env.name).join(", ")}
			</td>
			<td className={TD}>
				<span className="inline-flex items-center gap-1.5 text-[13px]">
					<StatusDot status={health} className="size-2" />
					{STATUS_LABEL[health]}
				</span>
			</td>
			<td
				className={`${TD} text-right font-sans text-xs text-muted-foreground max-lg:hidden`}
			>
				{formatDistanceToNow(new Date(project.createdAt), {
					addSuffix: true,
				})}
			</td>
			<td className={`${TD} w-12 text-right`}>
				<ProjectActions
					project={project}
					hasServices={services.length > 0}
					contextMenu={contextMenu}
					className="size-9"
				/>
			</td>
		</tr>
	);
};
