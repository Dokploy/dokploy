import { useNavigate, useSearch } from "@tanstack/react-router";
import { ChevronLeft, ChevronRight, FolderKanban } from "lucide-react";
import { useMemo, useState } from "react";
import { ImportProject } from "~/components/dashboard/project/export-import/import-project";
import { HandleProject } from "~/components/dashboard/projects/handle-project";
import { EmptyState } from "~/components/shared/list-states";
import { Button } from "~/components/ui/button";
import { Skeleton } from "~/components/ui/skeleton";
import { cn } from "~/lib/utils";
import { api } from "~/utils/api";
import { ProjectCard } from "./project-card";
import { getHealth, getProjectServices } from "./project-services";
import { ProjectsStats } from "./projects-stats";
import { ProjectsTable } from "./projects-table";
import { type Filter, ProjectsToolbar } from "./projects-toolbar";
import { RecentDeployments } from "./recent-deployments";

const PAGE_SIZE = 16;

export const ProjectsHome = () => {
	const { q = "" } = useSearch({ from: "/_app/projects" });
	const navigate = useNavigate({ from: "/projects" });
	const { data: projects, isPending } = api.project.all.useQuery();
	const { data: auth } = api.user.get.useQuery();
	const { data: permissions } = api.user.getPermissions.useQuery();
	const [filter, setFilter] = useState<Filter>("all");
	const [view, setView] = useState<"grid" | "list">("grid");
	const [tagIds, setTagIds] = useState<string[]>([]);
	const [page, setPage] = useState(0);

	const rows = useMemo(
		() =>
			(projects ?? []).map((project) => {
				const services = getProjectServices(project);
				return { project, services, health: getHealth(services) };
			}),
		[projects],
	);

	const term = q.trim().toLowerCase();
	// Search and tags first, so the counts on the status filter match what picking it will show.
	const matching = rows.filter(({ project }) => {
		if (
			term &&
			!`${project.name} ${project.description ?? ""}`
				.toLowerCase()
				.includes(term)
		) {
			return false;
		}
		return (
			tagIds.length === 0 ||
			project.projectTags.some((pt) => tagIds.includes(pt.tag.tagId))
		);
	});
	const deploying = matching.filter(({ services }) =>
		services.some((s) => s.status === "running"),
	);
	const failing = matching.filter(({ services }) =>
		services.some((s) => s.status === "error"),
	);
	const shown =
		filter === "deploying"
			? deploying
			: filter === "failing"
				? failing
				: matching;

	const pageCount = Math.max(1, Math.ceil(shown.length / PAGE_SIZE));
	const currentPage = Math.min(page, pageCount - 1);
	const pageStart = currentPage * PAGE_SIZE;
	const pageRows = shown.slice(pageStart, pageStart + PAGE_SIZE);
	const pad = (n: number) => String(n).padStart(2, "0");

	return (
		<div className="relative mx-auto flex w-full max-w-[1400px] flex-col px-4 pt-10 pb-20 sm:px-8">
			<div
				aria-hidden
				className="pointer-events-none absolute inset-y-0 right-4 left-4 border-x sm:right-8 sm:left-8 border-dashed border-border"
			/>
			<section className="relative isolate flex flex-col gap-8 px-3.5 pt-10">
				<SectionRule />

				<div className="flex flex-wrap items-end gap-5 sm:px-3.5">
					<div className="flex flex-[1_1_280px] flex-col gap-1.5">
						<span className="app-label">Workspace</span>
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
					onQueryChange={(value) => {
						setPage(0);
						navigate({ search: { q: value || undefined }, replace: true });
					}}
					filter={filter}
					counts={{
						all: matching.length,
						deploying: deploying.length,
						failing: failing.length,
					}}
					onFilterChange={(value) => {
						setPage(0);
						setFilter(value);
					}}
					tagIds={tagIds}
					onTagIdsChange={(value) => {
						setPage(0);
						setTagIds(value);
					}}
					view={view}
					onViewChange={setView}
				/>

				{isPending ? (
					<div
						aria-busy="true"
						className="grid grid-cols-[repeat(auto-fill,minmax(min(320px,100%),1fr))] gap-3.5"
					>
						{Array.from({ length: 3 }, (_, i) => (
							<div
								key={i}
								className="flex h-[180px] flex-col gap-4 rounded-lg border border-border p-5"
							>
								<div className="flex items-center gap-3">
									<Skeleton className="size-10" />
									<Skeleton className="h-4 w-32" />
								</div>
								<Skeleton className="h-6 w-24" />
								<Skeleton className="mt-auto h-3 w-full" />
							</div>
						))}
					</div>
				) : rows.length === 0 ? (
					<EmptyState
						icon={FolderKanban}
						title="No projects"
						description={
							permissions?.project.create
								? "Create a project to group your apps, databases and environments."
								: "Ask an admin to give you access to a project."
						}
					/>
				) : shown.length === 0 ? (
					<p className="rounded-lg border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
						No projects match this search.
					</p>
				) : (
					<div className="flex flex-col gap-5">
						{view === "grid" ? (
							<div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
								{pageRows.map((row) => (
									<ProjectCard key={row.project.projectId} {...row} />
								))}
							</div>
						) : (
							<ProjectsTable rows={pageRows} />
						)}
						{pageCount > 1 && (
							<div className="flex items-center gap-3">
								<span className="text-sm text-muted-foreground tabular-nums">
									{pad(pageStart + 1)} - {pad(pageStart + pageRows.length)} of{" "}
									{shown.length}
								</span>
								<span className="flex-1" />
								<Button
									variant="outline"
									size="sm"
									disabled={currentPage === 0}
									onClick={() => setPage(currentPage - 1)}
								>
									<ChevronLeft className="size-4" />
									Previous
								</Button>
								<Button
									variant="outline"
									size="sm"
									disabled={currentPage >= pageCount - 1}
									onClick={() => setPage(currentPage + 1)}
								>
									Next
									<ChevronRight className="size-4" />
								</Button>
							</div>
						)}
					</div>
				)}
			</section>

			{permissions?.deployment.read && (
				<section className="relative isolate mt-10 flex flex-col px-3.5 pt-10">
					<SectionRule />
					<RecentDeployments />
				</section>
			)}
		</div>
	);
};

const SectionRule = () => (
	<>
		<div
			aria-hidden
			className="pointer-events-none absolute top-0 -right-4 -left-4 border-t sm:-right-8 sm:-left-8 border-dashed border-input"
		/>
		<Crosshair className="-left-1.5" />
		<Crosshair className="-right-1.5" />
	</>
);

const Crosshair = ({ className }: { className: string }) => (
	<span
		aria-hidden
		className={cn(
			"pointer-events-none absolute -top-1.5 size-[11px] before:absolute before:inset-y-0 before:left-[5px] before:w-px before:bg-muted-foreground after:absolute after:inset-x-0 after:top-[5px] after:h-px after:bg-muted-foreground",
			className,
		)}
	/>
);
