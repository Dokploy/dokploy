import { Link } from "@tanstack/react-router";
import { formatDistanceToNow } from "date-fns";
import { TagBadge } from "~/components/shared/tag-badge";
import { ProjectActions } from "./project-actions";
import {
	getHealth,
	getProjectServices,
	HEALTH_LABEL,
	type Project,
} from "./project-services";
import { StatusDot } from "./status-dot";

const MAX_CHIPS = 6;

const initials = (name: string) =>
	name
		.split(/[\s_.-]+/)
		.filter(Boolean)
		.slice(0, 2)
		.map((word) => word[0])
		.join("")
		.toUpperCase();

interface Props {
	project: Project;
	lastDeploy?: string;
}

export const ProjectCard = ({ project, lastDeploy }: Props) => {
	const services = getProjectServices(project);
	const health = getHealth(services);
	const envCount = project.environments.length;

	return (
		<div className="relative flex flex-col gap-[18px] border border-v2-line-2 bg-v2-surface p-[22px] transition-[border-color,translate] duration-200 ease-[cubic-bezier(.22,1,.36,1)] hover:-translate-y-0.5 hover:border-white/30">
			<div className="flex items-start gap-3">
				<span className="flex size-10 flex-none items-center justify-center bg-muted text-[15px] font-medium inset-ring inset-ring-v2-border">
					{initials(project.name)}
				</span>
				<div className="flex min-w-0 flex-1 flex-col gap-1">
					<Link
						to="/v2/project/$projectId"
						params={{ projectId: project.projectId }}
						className="truncate text-base font-semibold tracking-[-0.01em] after:absolute after:inset-0"
					>
						{project.name}
					</Link>
					{project.description && (
						<span className="line-clamp-2 text-[13px] leading-[1.45] text-v2-muted">
							{project.description}
						</span>
					)}
				</div>
				<span className="inline-flex flex-none items-center gap-1.5 text-xs text-v2-text-2">
					<StatusDot status={health} className="size-2" />
					{HEALTH_LABEL[health]}
				</span>
				<ProjectActions project={project} hasServices={services.length > 0} />
			</div>

			{services.length > 0 && (
				<div className="flex flex-wrap gap-1.5">
					{services.slice(0, MAX_CHIPS).map((service, index) => (
						<span
							key={`${service.name}-${index}`}
							className="inline-flex h-[26px] items-center gap-1.5 bg-muted px-2 text-xs text-v2-text-2 inset-ring inset-ring-v2-line-2"
						>
							<StatusDot status={service.status} />
							{service.name}
						</span>
					))}
					{services.length > MAX_CHIPS && (
						<span className="inline-flex h-[26px] items-center px-2 text-xs text-v2-muted inset-ring inset-ring-v2-line-2">
							+{services.length - MAX_CHIPS}
						</span>
					)}
				</div>
			)}

			{project.projectTags.length > 0 && (
				<div className="flex flex-wrap gap-1.5">
					{project.projectTags.map(({ tag }) => (
						<TagBadge key={tag.tagId} name={tag.name} color={tag.color} />
					))}
				</div>
			)}

			<div className="v2-label mt-auto flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-dashed border-v2-line-2 pt-3.5">
				<span>
					{services.length} {services.length === 1 ? "service" : "services"}
				</span>
				<span>
					{envCount} {envCount === 1 ? "env" : "envs"}
				</span>
				<span className="flex-1" />
				<span>
					{lastDeploy
						? `Deployed ${formatDistanceToNow(new Date(lastDeploy), { addSuffix: true })}`
						: `Created ${formatDistanceToNow(new Date(project.createdAt), { addSuffix: true })}`}
				</span>
			</div>
		</div>
	);
};
