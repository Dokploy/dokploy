import { Link } from "@tanstack/react-router";
import { BookIcon } from "lucide-react";
import { DateTooltip } from "~/components/shared/date-tooltip";
import { TagBadge } from "~/components/shared/tag-badge";
import { ProjectActions } from "./project-actions";
import type { ProjectRow } from "./projects-home";

interface ProjectCardProps extends ProjectRow {
	onActionsOpenChange?: (open: boolean) => void;
}

export const ProjectCard = ({
	project,
	serviceCount,
	onActionsOpenChange,
}: ProjectCardProps) => {
	const environments = project.environments.length;
	const summary = [
		serviceCount === 0
			? "No services"
			: `${serviceCount} ${serviceCount === 1 ? "service" : "services"}`,
		environments > 1 && `${environments} environments`,
	]
		.filter(Boolean)
		.join(" · ");

	return (
		<article className="relative flex min-h-[136px] flex-col rounded-lg border border-border p-6 transition-colors hover:bg-border">
			<div className="flex items-start gap-2">
				<div className="flex min-w-0 flex-1 flex-col gap-0.5">
					<Link
						to="/project/$projectId"
						params={{ projectId: project.projectId }}
						className="flex items-center gap-2 text-[15px] font-semibold tracking-[-0.01em] after:absolute after:inset-0"
					>
						<BookIcon
							className="size-4 flex-none text-muted-foreground"
							aria-hidden
						/>
						<span className="truncate">{project.name}</span>
					</Link>
					{project.description && (
						<p className="truncate text-[13px] text-muted-foreground">
							{project.description}
						</p>
					)}
				</div>
				<ProjectActions
					project={project}
					hasServices={serviceCount > 0}
					onOpenChange={onActionsOpenChange}
				/>
			</div>

			{project.projectTags.length > 0 && (
				<div className="mt-2.5 flex flex-wrap gap-1.5">
					{project.projectTags.map((pt) => (
						<TagBadge
							key={pt.tag.tagId}
							name={pt.tag.name}
							color={pt.tag.color}
						/>
					))}
				</div>
			)}

			<div className="mt-auto flex flex-wrap items-center justify-between gap-x-3 gap-y-1 pt-3 text-[13px] text-muted-foreground">
				<DateTooltip
					date={project.createdAt}
					className="relative z-10 truncate text-[13px]"
				>
					Created
				</DateTooltip>
				<span>{summary}</span>
			</div>
		</article>
	);
};
