import { Link } from "@tanstack/react-router";
import { formatDistanceToNow } from "date-fns";
import { ServiceTypeIcon } from "~/components/shared/service-type-icon";
import { TagBadge } from "~/components/shared/tag-badge";
import {
	Tooltip,
	TooltipContent,
	TooltipTrigger,
} from "~/components/ui/tooltip";
import { ProjectActions } from "./project-actions";
import type { ProjectRow, ProjectService } from "./project-services";
import { StatusDot } from "./status-dot";

const MAX_SERVICES = 7;
const ATTENTION_ORDER = ["error", "running"];
const ATTENTION_LABEL: Partial<Record<ProjectService["status"], string>> = {
	error: "Failed",
	running: "Deploying",
};

const attention = (service: ProjectService) => {
	const index = ATTENTION_ORDER.indexOf(service.status);
	return index === -1 ? ATTENTION_ORDER.length : index;
};

export const ProjectCard = ({
	project,
	services,
	lastDeployedAt,
}: ProjectRow) => {
	// Services that need attention go first so the +N overflow never hides them.
	const ordered = [...services].sort((a, b) => attention(a) - attention(b));
	const environments = project.environments.length;
	const summary = [
		services.length === 0
			? "No services"
			: `${services.length} ${services.length === 1 ? "service" : "services"}`,
		environments > 1 && `${environments} environments`,
	]
		.filter(Boolean)
		.join(" · ");

	return (
		<article className="relative flex min-h-[152px] flex-col rounded-lg border border-border bg-card p-4 transition-colors hover:border-muted-foreground/40">
			<div className="flex items-start gap-2">
				<div className="flex min-w-0 flex-1 flex-col gap-0.5">
					<Link
						to="/project/$projectId"
						params={{ projectId: project.projectId }}
						className="truncate text-[15px] font-semibold tracking-[-0.01em] after:absolute after:inset-0"
					>
						{project.name}
					</Link>
					{project.description && (
						<p className="truncate text-[13px] text-muted-foreground">
							{project.description}
						</p>
					)}
				</div>
				<ProjectActions project={project} hasServices={services.length > 0} />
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

			{services.length > 0 && (
				<div className="mt-4 flex flex-wrap items-center gap-1.5">
					{ordered.slice(0, MAX_SERVICES).map((service) => (
						<ServiceShortcut
							key={service.id}
							projectId={project.projectId}
							service={service}
						/>
					))}
					{services.length > MAX_SERVICES && (
						<span className="px-1 text-xs text-muted-foreground tabular-nums">
							+{services.length - MAX_SERVICES}
						</span>
					)}
				</div>
			)}

			<div className="mt-auto flex items-center justify-between gap-3 pt-4 text-[13px] text-muted-foreground">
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

const ServiceShortcut = ({
	projectId,
	service,
}: {
	projectId: string;
	service: ProjectService;
}) => {
	const attentionLabel = ATTENTION_LABEL[service.status];
	const label = attentionLabel
		? `${service.name} · ${attentionLabel}`
		: service.name;

	return (
		<Tooltip>
			<TooltipTrigger asChild>
				<Link
					to="/project/$projectId"
					params={{ projectId }}
					search={{ environmentId: service.environmentId, service: service.id }}
					aria-label={`Open ${label}`}
					className="relative z-10 flex size-8 items-center justify-center rounded-md border border-border bg-background text-muted-foreground transition-colors hover:border-muted-foreground/40 hover:text-foreground"
				>
					<ServiceTypeIcon type={service.type} className="size-4" />
					{attentionLabel && (
						<StatusDot
							status={service.status}
							className="absolute -top-1 -right-1 size-2.5 border-2 border-card"
						/>
					)}
				</Link>
			</TooltipTrigger>
			<TooltipContent sideOffset={4}>{label}</TooltipContent>
		</Tooltip>
	);
};
