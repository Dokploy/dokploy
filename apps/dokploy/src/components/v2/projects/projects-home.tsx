import { useNavigate, useSearch } from "@tanstack/react-router";
import { Loader2 } from "lucide-react";
import { useMemo, useState } from "react";
import { ImportProject } from "~/components/dashboard/project/export-import/import-project";
import { HandleProject } from "~/components/dashboard/projects/handle-project";
import { cn } from "~/lib/utils";
import { api } from "~/utils/api";
import { ProjectCard } from "./project-card";
import { getHealth, getProjectServices } from "./project-services";
import { ProjectsStats } from "./projects-stats";
import { ProjectsTable } from "./projects-table";
import { type Filter, ProjectsToolbar } from "./projects-toolbar";
import { RecentDeployments } from "./recent-deployments";

export const ProjectsHome = () => {
	const { q = "" } = useSearch({ from: "/_v2/projects" });
	const navigate = useNavigate({ from: "/projects" });
	const { data: projects, isPending } = api.project.all.useQuery();
	const { data: auth } = api.user.get.useQuery();
	const { data: permissions } = api.user.getPermissions.useQuery();
	const [filter, setFilter] = useState<Filter>("all");
	const [view, setView] = useState<"grid" | "list">("grid");
	const [tagIds, setTagIds] = useState<string[]>([]);

	const rows = useMemo(
		() =>
			(projects ?? []).map((project) => {
				const services = getProjectServices(project);
				return { project, services, health: getHealth(services) };
			}),
		[projects],
	);

	const term = q.trim().toLowerCase();
	const shown = rows.filter(({ project, services }) => {
		if (
			term &&
			!`${project.name} ${project.description ?? ""}`
				.toLowerCase()
				.includes(term)
		) {
			return false;
		}
		if (
			filter === "deploying" &&
			!services.some((s) => s.status === "running")
		) {
			return false;
		}
		if (filter === "failing" && !services.some((s) => s.status === "error")) {
			return false;
		}
		return (
			tagIds.length === 0 ||
			project.projectTags.some((pt) => tagIds.includes(pt.tag.tagId))
		);
	});

	return (
		<div className="relative mx-auto flex w-full max-w-[1400px] flex-col px-4 pt-10 pb-20 sm:px-8">
			<div
				aria-hidden
				className="pointer-events-none absolute inset-y-0 right-4 left-4 border-x sm:right-8 sm:left-8 border-dashed border-v2-line-2"
			/>
			<section className="relative isolate flex flex-col gap-8 pt-10">
				<div
					aria-hidden
					className="pointer-events-none absolute top-0 -right-4 -left-4 border-t sm:-right-8 sm:-left-8 border-dashed border-v2-border"
				/>
				<Crosshair className="-left-1.5" />
				<Crosshair className="-right-1.5" />

				<div className="flex flex-wrap items-end gap-5 px-3 sm:px-7">
					<div className="flex flex-[1_1_280px] flex-col gap-1.5">
						<span className="v2-label">Workspace</span>
						<h1 className="text-[28px] leading-[1.05] font-medium tracking-[-0.03em]">
							Your projects
						</h1>
					</div>
					{permissions?.project.create && (
						<div className="flex flex-wrap gap-2">
							{(auth?.role === "owner" || auth?.role === "admin") && (
								<ImportProject />
							)}
							<HandleProject />
						</div>
					)}
				</div>

				<ProjectsStats rows={rows} />

				<ProjectsToolbar
					query={q}
					onQueryChange={(value) =>
						navigate({ search: { q: value || undefined }, replace: true })
					}
					filter={filter}
					onFilterChange={setFilter}
					tagIds={tagIds}
					onTagIdsChange={setTagIds}
					view={view}
					onViewChange={setView}
				/>

				{isPending ? (
					<div className="flex min-h-[240px] items-center justify-center gap-2 text-sm text-v2-muted">
						Loading projects
						<Loader2 className="size-4 animate-spin" />
					</div>
				) : shown.length === 0 ? (
					<div className="border border-dashed border-v2-border p-12 text-center text-sm text-v2-muted rounded-lg">
						{rows.length === 0
							? permissions?.project.create
								? "No projects yet. Create one to get started."
								: "No projects shared with you yet. Ask an admin for access."
							: "No projects match this search."}
					</div>
				) : view === "grid" ? (
					<div className="grid grid-cols-[repeat(auto-fill,minmax(min(320px,100%),1fr))] gap-3.5">
						{shown.map((row) => (
							<ProjectCard key={row.project.projectId} {...row} />
						))}
					</div>
				) : (
					<ProjectsTable rows={shown} />
				)}

				<RecentDeployments />
			</section>
		</div>
	);
};

const Crosshair = ({ className }: { className: string }) => (
	<span
		aria-hidden
		className={cn(
			"pointer-events-none absolute -top-1.5 size-[11px] before:absolute before:inset-y-0 before:left-[5px] before:w-px before:bg-v2-muted after:absolute after:inset-x-0 after:top-[5px] after:h-px after:bg-v2-muted",
			className,
		)}
	/>
);
