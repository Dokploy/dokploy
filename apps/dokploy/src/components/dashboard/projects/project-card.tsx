import { Link } from "@tanstack/react-router";
import { formatDistanceToNow } from "date-fns";
import { ProjectAvatar } from "~/components/shared/project-avatar";
import { TagBadge } from "~/components/shared/tag-badge";
import { ProjectActions, useProjectContextMenu } from "./project-actions";
import type { ProjectRow } from "./project-services";

export const ProjectCard = ({ project, services }: ProjectRow) => {
	const envCount = project.environments.length;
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
					<ProjectAvatar name={project.name} icon={project.icon} />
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
				{project.projectTags.length > 0 && (
					<div className="flex flex-wrap gap-1.5">
						{project.projectTags.map(({ tag }) => (
							<TagBadge key={tag.tagId} name={tag.name} color={tag.color} />
						))}
					</div>
				)}
				<span className="mt-auto truncate pt-3 text-xs text-muted-foreground/75">
					Created{" "}
					{formatDistanceToNow(new Date(project.createdAt), {
						addSuffix: true,
					})}
				</span>
			</div>
		</article>
	);
};
