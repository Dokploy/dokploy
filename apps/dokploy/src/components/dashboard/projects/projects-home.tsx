import { useNavigate, useSearch } from "@tanstack/react-router";
import { ChevronLeft, ChevronRight, FolderKanban } from "lucide-react";
import { useMemo, useState } from "react";
import { ImportProject } from "~/components/dashboard/project/export-import/import-project";
import { HandleProject } from "~/components/dashboard/projects/handle-project";
import { HeaderTitle } from "~/components/layouts/header";
import { EmptyState } from "~/components/shared/list-states";
import { Button } from "~/components/ui/button";
import { Skeleton } from "~/components/ui/skeleton";
import { api } from "~/utils/api";
import { ProjectCard } from "./project-card";
import {
	getHealth,
	getProjectServices,
	type ProjectRow,
} from "./project-services";
import { ProjectsTable } from "./projects-table";
import { type Filter, ProjectsToolbar } from "./projects-toolbar";

const PAGE_SIZE = 16;
const VIEW_KEY = "projects-view";
const SORT_KEY = "projectsSort";

const compareRows = (a: ProjectRow, b: ProjectRow, field?: string) => {
	if (field === "name") return a.project.name.localeCompare(b.project.name);
	if (field === "services") return a.services.length - b.services.length;
	return (
		new Date(a.project.createdAt).getTime() -
		new Date(b.project.createdAt).getTime()
	);
};

export const ProjectsHome = () => {
	const { q = "" } = useSearch({ from: "/_app/projects" });
	const navigate = useNavigate({ from: "/projects" });
	const { data: projects, isPending } = api.project.all.useQuery();
	const { data: auth } = api.user.get.useQuery();
	const { data: permissions } = api.user.getPermissions.useQuery();
	const [filter, setFilter] = useState<Filter>("all");
	const [view, setView] = useState<"grid" | "list">(() =>
		localStorage.getItem(VIEW_KEY) === "list" ? "list" : "grid",
	);
	const [sort, setSort] = useState(
		() => localStorage.getItem(SORT_KEY) || "createdAt-desc",
	);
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

	const [sortField, sortDirection] = sort.split("-");
	shown.sort((a, b) =>
		sortDirection === "asc"
			? compareRows(a, b, sortField)
			: compareRows(b, a, sortField),
	);

	const pageCount = Math.max(1, Math.ceil(shown.length / PAGE_SIZE));
	const currentPage = Math.min(page, pageCount - 1);
	const pageStart = currentPage * PAGE_SIZE;
	const pageRows = shown.slice(pageStart, pageStart + PAGE_SIZE);
	const pad = (n: number) => String(n).padStart(2, "0");

	return (
		<div className="mx-auto flex w-full max-w-[1600px] flex-col gap-3.5 px-4 pt-6 pb-10 sm:px-6">
			<HeaderTitle>Projects</HeaderTitle>
			<div className="flex flex-wrap items-center gap-4 pb-1">
				<h1 className="flex-[1_1_280px] text-xl font-semibold tracking-[-0.01em]">
					Projects
				</h1>
				{permissions?.project.create && (
					<div className="flex flex-wrap gap-2">
						{(auth?.role === "owner" || auth?.role === "admin") && (
							<ImportProject />
						)}
						<HandleProject />
					</div>
				)}
			</div>

			<section aria-label="Projects" className="flex flex-col gap-5">
				<ProjectsToolbar
					query={q}
					onQueryChange={(value) => {
						setPage(0);
						navigate({ search: { q: value || undefined }, replace: true });
					}}
					filter={filter}
					onFilterChange={(value) => {
						setPage(0);
						setFilter(value);
					}}
					tagIds={tagIds}
					onTagIdsChange={(value) => {
						setPage(0);
						setTagIds(value);
					}}
					sort={sort}
					onSortChange={(next) => {
						setPage(0);
						setSort(next);
						localStorage.setItem(SORT_KEY, next);
					}}
					view={view}
					onViewChange={(next) => {
						setView(next);
						localStorage.setItem(VIEW_KEY, next);
					}}
				/>

				{isPending ? (
					<div
						aria-busy="true"
						className="grid grid-cols-[repeat(auto-fill,minmax(min(320px,100%),1fr))] gap-3.5"
					>
						{Array.from({ length: 3 }, (_, i) => (
							<div
								key={i}
								className="flex h-[180px] flex-col app-sheet gap-4 p-5"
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
							<div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3 min-[1700px]:grid-cols-4">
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
		</div>
	);
};
