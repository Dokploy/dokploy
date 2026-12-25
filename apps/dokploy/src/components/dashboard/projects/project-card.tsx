import { Link } from "@tanstack/react-router";
import { formatDistanceToNow } from "date-fns";
import { TagBadge } from "~/components/shared/tag-badge";
import { ProjectActions } from "./project-actions";
import type { ProjectRow } from "./project-services";

export const ProjectCard = ({ project, serviceCount }: ProjectRow) => {
	const envCount = project.environments.length;

	return (
		<article className="relative flex min-h-[124px] flex-col gap-3 rounded-lg border border-border p-5 transition-colors hover:bg-muted">
			<div className="flex items-start gap-3">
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
				<ProjectActions project={project} />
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

			<div className="mt-auto flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[13px] text-muted-foreground">
				<span>
					{serviceCount} {serviceCount === 1 ? "service" : "services"}
					{envCount > 1 && ` · ${envCount} environments`}
				</span>
				<span>
					Created{" "}
					{formatDistanceToNow(new Date(project.createdAt), {
						addSuffix: true,
					})}
				</span>
			</div>
		</article>
	);
};
