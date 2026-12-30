import { useNavigate, useSearch } from "@tanstack/react-router";
import { ChevronLeft, ChevronRight, FolderKanban } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ImportProject } from "~/components/dashboard/project/export-import/import-project";
import { HandleProject } from "~/components/dashboard/projects/handle-project";
import { HeaderTitle } from "~/components/layouts/header";
import { EmptyState } from "~/components/shared/list-states";
import { SectionCard } from "~/components/shared/section-card";
import { Button } from "~/components/ui/button";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "~/components/ui/select";
import { Skeleton } from "~/components/ui/skeleton";
import { cn } from "~/lib/utils";
import { api } from "~/utils/api";
import { ProjectCard } from "./project-card";
import {
	type EnrichedProjectRow,
	extractProjectServices,
	type Project,
	scoreProjectMatch,
	summarizeDeployments,
} from "./project-utils";
import { type ExpandableProjectRow, ProjectsTable } from "./projects-table";
import { ProjectsToolbar, type ProjectView } from "./projects-toolbar";

const GRID_PAGE_SIZE = 15;
const GRID =
	"grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4";
const VIEW_KEY = "projects-view";
const SORT_KEY = "projectsSort";
const LIST_PAGE_SIZE_KEY = "projects-list-page-size";

export interface ProjectRow {
	project: Project;
	serviceCount: number;
}

const readInitialView = (): ProjectView => {
	if (typeof window === "undefined") return "grid";
	return localStorage.getItem(VIEW_KEY) === "list" ? "list" : "grid";
};

const readInitialListPageSize = (): string => {
	if (typeof window === "undefined") return "25";
	const saved = localStorage.getItem(LIST_PAGE_SIZE_KEY);
	if (saved === "25" || saved === "50" || saved === "all") return saved;
	return "25";
};

const compareRows = (
	a: EnrichedProjectRow,
	b: EnrichedProjectRow,
	field?: string,
) => {
	if (field === "name") return a.project.name.localeCompare(b.project.name);
	if (field === "services") return a.serviceCount - b.serviceCount;
	if (field === "errors") {
		return (
			a.deployments.error - b.deployments.error ||
			a.deployments.running - b.deployments.running ||
			b.project.name.localeCompare(a.project.name)
		);
	}
	return (
		new Date(a.project.createdAt).getTime() -
		new Date(b.project.createdAt).getTime()
	);
};

export const ProjectsHome = () => {
	const { q = "" } = useSearch({ from: "/_app/projects" });
	const navigate = useNavigate({ from: "/projects" });
	const [activeActionsProjectId, setActiveActionsProjectId] = useState<
		string | null
	>(null);
	const { data: projects, isPending } = api.project.all.useQuery(undefined, {
		// Pause background refreshes while an actions menu or nested edit dialog is open.
		refetchInterval: activeActionsProjectId ? false : 10_000,
		refetchOnWindowFocus: !activeActionsProjectId,
	});
	const { data: auth } = api.user.get.useQuery();
	const { data: permissions } = api.user.getPermissions.useQuery();
	const [view, setView] = useState<ProjectView>(readInitialView);
	const [sort, setSort] = useState(
		() =>
			(typeof window !== "undefined" && localStorage.getItem(SORT_KEY)) ||
			"createdAt-desc",
	);
	const [listPageSize, setListPageSize] = useState<string>(
		readInitialListPageSize,
	);
	const [tagIds, setTagIds] = useState<string[]>([]);
	const [segment, setSegment] = useState<"all" | "failed">("all");
	const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
	const [page, setPage] = useState(0);

	useEffect(() => {
		if (
			activeActionsProjectId &&
			projects &&
			!projects.some((p) => p.projectId === activeActionsProjectId)
		) {
			setActiveActionsProjectId(null);
		}
	}, [activeActionsProjectId, projects]);

	const handleActionsOpenChange = useCallback(
		(projectId: string, open: boolean) => {
			setActiveActionsProjectId((prev) =>
				open ? projectId : prev === projectId ? null : prev,
			);
		},
		[],
	);

	const rows = useMemo<EnrichedProjectRow[]>(
		() =>
			(projects ?? []).map((project) => {
				const services = extractProjectServices(project);
				return {
					project,
					services,
					serviceCount: services.length,
					deployments: summarizeDeployments(services),
				};
			}),
		[projects],
	);

	const term = q.trim().toLowerCase();

	const baseFiltered = useMemo(() => {
		const matched: (ExpandableProjectRow & { score: number })[] = [];

		for (const row of rows) {
			if (
				tagIds.length > 0 &&
				!row.project.projectTags.some((pt) => tagIds.includes(pt.tag.tagId))
			) {
				continue;
			}
			const { score, matchedServices } = scoreProjectMatch(row, term);
			if (term && score === 0) continue;

			matched.push({ ...row, matchedServices, score });
		}

		return matched;
	}, [rows, tagIds, term]);

	const shown = useMemo(() => {
		const [sortField, sortDirection] = sort.split("-");
		const filtered = baseFiltered.filter((row) => {
			if (segment === "failed") return row.deployments.error > 0;
			return true;
		});

		filtered.sort((a, b) => {
			if (term && a.score !== b.score) return b.score - a.score;
			return sortDirection === "asc"
				? compareRows(a, b, sortField)
				: compareRows(b, a, sortField);
		});

		return filtered;
	}, [baseFiltered, segment, sort, term]);

	const failedCount = useMemo(
		() => baseFiltered.filter((r) => r.deployments.error > 0).length,
		[baseFiltered],
	);

	const effectivePageSize =
		view === "grid"
			? GRID_PAGE_SIZE
			: listPageSize === "all"
				? Math.max(1, shown.length)
				: Number(listPageSize);

	const pageCount = Math.max(1, Math.ceil(shown.length / effectivePageSize));
	const currentPage = Math.min(page, pageCount - 1);
	const pageStart = currentPage * effectivePageSize;
	const rawPageRows = shown.slice(pageStart, pageStart + effectivePageSize);
	const pageRows = useMemo(() => {
		if (
			!activeActionsProjectId ||
			rawPageRows.some((r) => r.project.projectId === activeActionsProjectId)
		) {
			return rawPageRows;
		}
		const held = rows.find(
			(r) => r.project.projectId === activeActionsProjectId,
		);
		if (!held) return rawPageRows;
		return [...rawPageRows, { ...held, matchedServices: [] }];
	}, [activeActionsProjectId, rawPageRows, rows]);

	const expandableOnPage = pageRows;
	const allExpandedOnPage =
		expandableOnPage.length > 0 &&
		expandableOnPage.every((r) => expandedIds.has(r.project.projectId));

	const toggleExpand = useCallback((projectId: string) => {
		setExpandedIds((prev) => {
			const next = new Set(prev);
			if (next.has(projectId)) next.delete(projectId);
			else next.add(projectId);
			return next;
		});
	}, []);

	const toggleExpandAllOnPage = useCallback(() => {
		setExpandedIds((prev) => {
			const next = new Set(prev);
			if (allExpandedOnPage) {
				for (const row of expandableOnPage) {
					next.delete(row.project.projectId);
				}
			} else {
				for (const row of expandableOnPage) {
					next.add(row.project.projectId);
				}
			}
			return next;
		});
	}, [allExpandedOnPage, expandableOnPage]);

	const handleResetFilters = useCallback(() => {
		setPage(0);
		setTagIds([]);
		setSegment("all");
		navigate({ search: { q: undefined }, replace: true });
	}, [navigate]);

	return (
		<div className="flex w-full flex-1 flex-col p-4">
			<HeaderTitle>Projects</HeaderTitle>
			<SectionCard
				icon={FolderKanban}
				title="Projects"
				description="Create and manage your projects"
				actions={
					permissions?.project.create && (
						<div className="flex flex-wrap gap-2">
							{(auth?.role === "owner" || auth?.role === "admin") && (
								<ImportProject />
							)}
							<HandleProject />
						</div>
					)
				}
			>
				<div className="flex flex-1 flex-col gap-4 p-4 sm:p-6">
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
							setPage(0);
							setView(next);
							localStorage.setItem(VIEW_KEY, next);
						}}
					/>

					{!isPending && rows.length > 0 && (
						<div className="flex flex-wrap items-center justify-between gap-2">
							<fieldset
								aria-label="Filter projects by state"
								className="m-0 flex items-center gap-1 border-0 p-0"
							>
								{(
									[
										{ id: "all", label: "All", count: baseFiltered.length },
										{ id: "failed", label: "Failed", count: failedCount },
									] as const
								).map((item) => (
									<button
										key={item.id}
										type="button"
										aria-pressed={segment === item.id}
										onClick={() => {
											setPage(0);
											setSegment(item.id);
										}}
										className={cn(
											"inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors",
											segment === item.id
												? "bg-accent text-foreground"
												: "text-muted-foreground hover:text-foreground",
										)}
									>
										<span>{item.label}</span>
										<span className="font-normal text-muted-foreground tabular-nums">
											{item.count}
										</span>
									</button>
								))}
							</fieldset>

							{view === "list" && expandableOnPage.length > 0 && (
								<button
									type="button"
									onClick={toggleExpandAllOnPage}
									className="h-7 rounded-md px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground tabular-nums"
								>
									{allExpandedOnPage
										? `Collapse all (${expandableOnPage.length})`
										: `Expand all (${expandableOnPage.length})`}
								</button>
							)}
						</div>
					)}

					{isPending ? (
						<div aria-busy="true" className={GRID}>
							{Array.from({ length: 3 }, (_, i) => (
								<div
									key={i}
									className="flex h-[136px] flex-col gap-2.5 rounded-lg border border-border p-6"
								>
									<Skeleton className="h-4 w-32" />
									<Skeleton className="h-3 w-44" />
									<Skeleton className="mt-auto h-3 w-20" />
								</div>
							))}
						</div>
					) : rows.length === 0 ? (
						<EmptyState
							icon={FolderKanban}
							className="flex-1 justify-center"
							title="No projects"
							description={
								permissions?.project.create
									? "Create a project to group your apps, databases and environments."
									: "Ask an admin to give you access to a project."
							}
						/>
					) : pageRows.length === 0 ? (
						<div className="flex flex-col items-center gap-3 rounded-lg border border-dashed border-border px-4 py-10 text-center">
							<p className="text-sm text-muted-foreground">
								No projects match these filters.
							</p>
							<Button variant="outline" size="sm" onClick={handleResetFilters}>
								Reset filters
							</Button>
						</div>
					) : (
						<div className="flex flex-col gap-4">
							{view === "grid" ? (
								<div className={GRID}>
									{pageRows.map((row) => (
										<ProjectCard
											key={row.project.projectId}
											{...row}
											onActionsOpenChange={(open) =>
												handleActionsOpenChange(row.project.projectId, open)
											}
										/>
									))}
								</div>
							) : (
								<ProjectsTable
									rows={pageRows}
									query={q}
									selectedTagIds={tagIds}
									expandedIds={expandedIds}
									onToggleExpand={toggleExpand}
									onActionsOpenChange={handleActionsOpenChange}
								/>
							)}

							{(pageCount > 1 || view === "list") && (
								<div className="flex flex-wrap items-center gap-3">
									<span className="text-xs text-muted-foreground tabular-nums">
										{pageStart + 1}–{pageStart + pageRows.length} of{" "}
										{Math.max(shown.length, pageStart + pageRows.length)}
									</span>
									{view === "list" && (
										<Select
											value={listPageSize}
											onValueChange={(next) => {
												setPage(0);
												setListPageSize(next);
												localStorage.setItem(LIST_PAGE_SIZE_KEY, next);
											}}
										>
											<SelectTrigger
												size="sm"
												aria-label="Rows per page"
												className="h-8 w-auto min-w-28 text-xs"
											>
												<SelectValue />
											</SelectTrigger>
											<SelectContent>
												<SelectItem value="25">25 / page</SelectItem>
												<SelectItem value="50">50 / page</SelectItem>
												<SelectItem value="all">All</SelectItem>
											</SelectContent>
										</Select>
									)}
									<span className="flex-1" />
									{pageCount > 1 && (
										<>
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
										</>
									)}
								</div>
							)}
						</div>
					)}
				</div>
			</SectionCard>
		</div>
	);
};
