import { useNavigate, useSearch } from "@tanstack/react-router";
import { ChevronLeft, ChevronRight, FolderKanban } from "lucide-react";
import { useMemo, useState } from "react";
import { ImportProject } from "~/components/dashboard/project/export-import/import-project";
import { HandleProject } from "~/components/dashboard/projects/handle-project";
import { EmptyState } from "~/components/shared/list-states";
import { Button } from "~/components/ui/button";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "~/components/ui/select";
import { Skeleton } from "~/components/ui/skeleton";
import { api } from "~/utils/api";
import { ProjectCard } from "./project-card";
import {
	getHealth,
	getProjectServices,
	type ProjectRow,
} from "./project-services";
import { ProjectsTable } from "./projects-table";
import { ProjectsToolbar } from "./projects-toolbar";

// All divisible by 2, 3 and 4, the columns of the grid, so a full page never leaves gaps.
const PAGE_SIZES = [12, 24, 48, 96];
const DEFAULT_PAGE_SIZE = 24;
const PAGE_SIZE_KEY = "projects-page-size";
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
	const [view, setView] = useState<"grid" | "list">(() =>
		localStorage.getItem(VIEW_KEY) === "list" ? "list" : "grid",
	);
	const [sort, setSort] = useState(
		() => localStorage.getItem(SORT_KEY) || "createdAt-desc",
	);
	const [tagIds, setTagIds] = useState<string[]>([]);
	const [page, setPage] = useState(0);
	const [pageSize, setPageSize] = useState(() => {
		const saved = Number(localStorage.getItem(PAGE_SIZE_KEY));
		return PAGE_SIZES.includes(saved) ? saved : DEFAULT_PAGE_SIZE;
	});

	const rows = useMemo(
		() =>
			(projects ?? []).map((project) => {
				const services = getProjectServices(project);
				return { project, services, health: getHealth(services) };
			}),
		[projects],
	);

	const term = q.trim().toLowerCase();
	const shown = rows.filter(({ project }) => {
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

	const [sortField, sortDirection] = sort.split("-");
	shown.sort((a, b) =>
		sortDirection === "asc"
			? compareRows(a, b, sortField)
			: compareRows(b, a, sortField),
	);

	const pageCount = Math.max(1, Math.ceil(shown.length / pageSize));
	const currentPage = Math.min(page, pageCount - 1);
	const pageStart = currentPage * pageSize;
	const pageRows = shown.slice(pageStart, pageStart + pageSize);
	const pad = (n: number) => String(n).padStart(2, "0");

	return (
		<div className="mx-auto flex w-full max-w-[1200px] flex-col gap-3.5 px-4 pt-6 pb-10 sm:px-6">
			<div className="flex flex-wrap items-center gap-4 pb-1">
				<h1 className="flex-[1_1_280px] text-xl font-semibold tracking-[-0.01em]">
					Projects
				</h1>
				{permissions?.project.create && (
					<div className="flex flex-wrap gap-2 max-sm:w-full max-sm:*:flex-1">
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
								className="flex h-[150px] flex-col app-sheet gap-4 p-5"
							>
								<div className="flex items-center gap-3">
									<Skeleton className="size-10" />
									<Skeleton className="h-4 w-32" />
								</div>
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
						{shown.length > Math.min(...PAGE_SIZES) && (
							<div className="flex flex-wrap items-center gap-3">
								<span className="text-sm text-muted-foreground tabular-nums max-sm:w-full">
									{pad(pageStart + 1)} - {pad(pageStart + pageRows.length)} of{" "}
									{shown.length}
								</span>
								<span className="flex-1" />
								<Select
									value={String(pageSize)}
									onValueChange={(value) => {
										const next = Number(value);
										// Stay on the page that has the first project in view.
										setPage(Math.floor(pageStart / next));
										setPageSize(next);
										localStorage.setItem(PAGE_SIZE_KEY, value);
									}}
								>
									<SelectTrigger
										size="sm"
										aria-label="Projects per page"
										className="w-[110px] data-[size=sm]:h-8"
									>
										<SelectValue />
									</SelectTrigger>
									<SelectContent>
										{PAGE_SIZES.map((size) => (
											<SelectItem key={size} value={String(size)}>
												{size} / page
											</SelectItem>
										))}
									</SelectContent>
								</Select>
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
