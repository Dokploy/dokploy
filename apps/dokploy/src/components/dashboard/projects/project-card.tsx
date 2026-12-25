import { Link } from "@tanstack/react-router";
import { formatDistanceToNow } from "date-fns";
import { TagBadge } from "~/components/shared/tag-badge";
import { ProjectActions } from "./project-actions";
import type { ProjectRow } from "./project-services";
import { STATUS_LABEL, StatusDot } from "./status-dot";

const MAX_CHIPS = 6;

export const ProjectCard = ({ project, services, health }: ProjectRow) => {
	const envCount = project.environments.length;

	return (
		<article className="relative flex flex-col gap-[18px] border border-border bg-card p-[22px] transition-[border-color,transform] duration-200 ease-[cubic-bezier(.22,1,.36,1)] hover:-translate-y-0.5 hover:border-muted-foreground/40 has-data-[state=open]:-translate-y-0.5 has-data-[state=open]:border-muted-foreground/40 rounded-lg">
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
				{health !== "done" && health !== "idle" && (
					<span className="flex flex-none items-center gap-1.5 text-xs text-foreground/85">
						<StatusDot status={health} className="size-2" />
						{STATUS_LABEL[health]}
					</span>
				)}
				<ProjectActions project={project} hasServices={services.length > 0} />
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
						className="inline-flex h-[26px] items-center gap-1.5 px-2 text-xs text-foreground/85 ring-1 ring-border ring-inset rounded-md"
					>
						<StatusDot status={service.status} />
						{service.name}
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

			<div className="app-label mt-auto flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-dashed border-border pt-3.5">
				<span>
					{services.length} {services.length === 1 ? "service" : "services"}
				</span>
				<span>
					{envCount} {envCount === 1 ? "env" : "envs"}
				</span>
				<span className="flex-1" />
				<span>
					{formatDistanceToNow(new Date(project.createdAt), {
						addSuffix: true,
					})}
				</span>
			</div>
		</article>
	);
};
