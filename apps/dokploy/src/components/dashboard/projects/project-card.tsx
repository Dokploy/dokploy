import { Link } from "@tanstack/react-router";
import { formatDistanceToNow } from "date-fns";
import { TagBadge } from "~/components/shared/tag-badge";
import { ProjectActions, useProjectContextMenu } from "./project-actions";
import type { ProjectRow } from "./project-services";
import { STATUS_LABEL, StatusDot } from "./status-dot";

const MAX_CHIPS = 6;

export const ProjectCard = ({ project, services, health }: ProjectRow) => {
	const envCount = project.environments.length;
	const { onContextMenu, contextMenu } = useProjectContextMenu();

	return (
		<article
			onContextMenu={onContextMenu}
			className="app-stack flex min-w-0 flex-col"
		>
			<div className="flex h-9 flex-none items-center gap-2 pr-1.5 pl-4 text-xs tracking-wide text-muted-foreground">
				<StatusDot status={health} />
				<span className="truncate">
					{health !== "done" &&
						health !== "idle" &&
						`${STATUS_LABEL[health]} · `}
					{services.length} {services.length === 1 ? "service" : "services"} ·{" "}
					{envCount} {envCount === 1 ? "environment" : "environments"}
				</span>
				<span className="flex-1" />
				<ProjectActions
					project={project}
					hasServices={services.length > 0}
					contextMenu={contextMenu}
				/>
			</div>
			<div className="app-sheet flex flex-1 flex-col gap-4 p-4 transition-colors hover:border-muted-foreground/40">
				<div className="flex items-start gap-3">
					<span className="flex size-10 flex-none items-center justify-center bg-muted text-[15px] font-medium uppercase ring-1 ring-input ring-inset rounded-md">
						{project.name.slice(0, 2)}
					</span>
					<div className="flex min-w-0 flex-1 flex-col gap-1">
						<Link
							to="/project/$projectId"
							params={{ projectId: project.projectId }}
							className="truncate text-base font-semibold tracking-[-0.01em] after:absolute after:inset-0"
						>
							{project.name}
						</Link>
						{project.description && (
							<p className="line-clamp-2 text-[13px] leading-[1.45] text-muted-foreground">
								{project.description}
							</p>
						)}
					</div>
				</div>

				<div className="flex flex-wrap gap-1.5">
					{services.length === 0 && (
						<span className="inline-flex h-[26px] items-center px-2 text-xs text-muted-foreground/70 ring-1 ring-border ring-inset rounded-md">
							No services yet
						</span>
					)}
					{services.slice(0, MAX_CHIPS).map((service) => (
						<span
							key={service.id}
							className="inline-flex h-[26px] max-w-full items-center gap-1.5 px-2 text-xs text-foreground/85 ring-1 ring-border ring-inset rounded-md"
						>
							<StatusDot status={service.status} />
							<span className="truncate">{service.name}</span>
						</span>
					))}
					{services.length > MAX_CHIPS && (
						<span className="inline-flex h-[26px] items-center px-2 text-xs text-muted-foreground ring-1 ring-border ring-inset rounded-md">
							+{services.length - MAX_CHIPS}
						</span>
					)}
				</div>

				{project.projectTags.length > 0 && (
					<div className="flex flex-wrap gap-1.5">
						{project.projectTags.map((pt) => (
							<TagBadge
								key={pt.tag.tagId}
								name={pt.tag.name}
								color={pt.tag.color}
							/>
						))}
					</div>
				)}

				<span className="mt-auto text-xs text-muted-foreground/75">
					Created{" "}
					{formatDistanceToNow(new Date(project.createdAt), {
						addSuffix: true,
					})}
				</span>
			</div>
		</article>
	);
};
