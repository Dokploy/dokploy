import { Link } from "@tanstack/react-router";
import { formatDistanceToNow } from "date-fns";
import { TagBadge } from "~/components/shared/tag-badge";
import { ProjectActions } from "./project-actions";
import type { ProjectRow } from "./projects-home";

export const ProjectCard = ({
	project,
	serviceCount,
	lastDeployedAt,
}: ProjectRow) => {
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
		<article className="relative flex min-h-[150px] flex-col rounded-lg border border-border p-5 transition-colors hover:bg-border">
			<div className="flex items-start gap-2">
				<div className="flex min-w-0 flex-1 flex-col gap-0.5">
					<Link
						to="/project/$projectId"
						params={{ projectId: project.projectId }}
						className="truncate text-[16px] font-semibold tracking-[-0.01em] after:absolute after:inset-0"
					>
						{project.name}
					</Link>
					{project.description && (
						<p className="truncate text-[14px] text-muted-foreground">
							{project.description}
						</p>
					)}
				</div>
				<ProjectActions project={project} hasServices={serviceCount > 0} />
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

			<div className="mt-auto flex items-center justify-between gap-3 pt-4 text-[14px] text-muted-foreground">
				<span className="flex-none">{summary}</span>
				{lastDeployedAt && (
					<span className="truncate">
						Deployed{" "}
						{formatDistanceToNow(new Date(lastDeployedAt), {
							addSuffix: true,
						})}
					</span>
				)}
			</div>
		</article>
	);
};
