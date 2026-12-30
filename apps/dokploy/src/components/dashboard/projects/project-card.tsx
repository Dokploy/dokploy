import { Link } from "@tanstack/react-router";
import { formatDistanceToNow } from "date-fns";
import { ProjectAvatar } from "~/components/shared/project-avatar";
import { ProjectActions, useProjectContextMenu } from "./project-actions";
import type { ProjectRow } from "./project-services";

export const ProjectCard = ({ project, services }: ProjectRow) => {
	const envCount = project.environments.length;
	const tagCount = project.projectTags.length;
	const { onContextMenu, contextMenu } = useProjectContextMenu();

	return (
		<article
			onContextMenu={onContextMenu}
			className="app-stack app-stack-hover flex min-w-0 flex-col"
		>
			<div className="flex h-9 flex-none items-center gap-2 pr-1.5 pl-4 text-xs tracking-wide text-muted-foreground">
				<span className="truncate">
					{services.length} {services.length === 1 ? "service" : "services"} ·{" "}
					{envCount} {envCount === 1 ? "env" : "envs"}
				</span>
				<span className="flex-1" />
				<ProjectActions
					project={project}
					hasServices={services.length > 0}
					contextMenu={contextMenu}
				/>
			</div>
			<div className="app-sheet flex flex-1 flex-col gap-3 p-4">
				<div className="flex items-center gap-3">
					<ProjectAvatar
						name={project.name}
						icon={project.icon}
						className="size-10 rounded-md border border-input bg-muted text-[15px] font-medium"
					/>
					<Link
						to="/project/$projectId"
						params={{ projectId: project.projectId }}
						title={project.name}
						className="min-w-0 truncate text-base font-semibold tracking-[-0.01em] after:absolute after:inset-0"
					>
						{project.name}
					</Link>
				</div>
				{project.description && (
					<p className="line-clamp-2 text-[13px] leading-[1.45] wrap-anywhere text-muted-foreground">
						{project.description}
					</p>
				)}
				<div className="mt-auto flex items-center justify-between gap-3 pt-3 text-xs text-muted-foreground/75">
					<span className="truncate">
						Created{" "}
						{formatDistanceToNow(new Date(project.createdAt), {
							addSuffix: true,
						})}
					</span>
					{tagCount > 0 && (
						<span className="flex-none">
							{tagCount} {tagCount === 1 ? "tag" : "tags"}
						</span>
					)}
				</div>
			</div>
		</article>
	);
};
