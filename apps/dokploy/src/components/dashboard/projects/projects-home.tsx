import { useNavigate, useSearch } from "@tanstack/react-router";
import { ChevronLeft, ChevronRight, FolderKanban } from "lucide-react";
import { useMemo, useState } from "react";
import { ImportProject } from "~/components/dashboard/project/export-import/import-project";
import { HandleProject } from "~/components/dashboard/projects/handle-project";
import { HeaderTitle } from "~/components/layouts/header";
import { EmptyState } from "~/components/shared/list-states";
import { SectionCard } from "~/components/shared/section-card";
import { Button } from "~/components/ui/button";
import { Skeleton } from "~/components/ui/skeleton";
import { api, type RouterOutputs } from "~/utils/api";
import { ProjectCard } from "./project-card";
import { ProjectsTable } from "./projects-table";
import { ProjectsToolbar } from "./projects-toolbar";

const PAGE_SIZE = 15;
const GRID = "grid gap-3 lg:grid-cols-2 xl:grid-cols-3";
const VIEW_KEY = "projects-view";
const SORT_KEY = "projectsSort";

type Project = RouterOutputs["project"]["all"][number];

export interface ProjectRow {
	project: Project;
	serviceCount: number;
	lastDeployedAt?: string;
}

const countServices = (project: Project) =>
	project.environments.reduce(
		(total, env) =>
			total +
			env.applications.length +
			env.compose.length +
			env.postgres.length +
			env.mysql.length +
			env.mariadb.length +
			env.mongo.length +
			env.redis.length +
			env.libsql.length,
		0,
	);

const compareRows = (a: ProjectRow, b: ProjectRow, field?: string) => {
	if (field === "name") return a.project.name.localeCompare(b.project.name);
	if (field === "services") return a.serviceCount - b.serviceCount;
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
	const { data: deployments } = api.deployment.allCentralized.useQuery(
		undefined,
		{ enabled: !!permissions?.deployment.read },
	);
	const [view, setView] = useState<"grid" | "list">(() =>
		typeof window !== "undefined" && localStorage.getItem(VIEW_KEY) === "list"
			? "list"
			: "grid",
	);
	const [sort, setSort] = useState(
		() =>
			(typeof window !== "undefined" && localStorage.getItem(SORT_KEY)) ||
			"createdAt-desc",
	);
	const [tagIds, setTagIds] = useState<string[]>([]);
	const [page, setPage] = useState(0);

	const rows = useMemo(() => {
		const lastDeployedAt = new Map<string, string>();
		for (const deployment of deployments ?? []) {
			const projectId = (deployment.application ?? deployment.compose)
				?.environment.project.projectId;
			// Deployments arrive newest first, so the first one seen is the latest.
			if (projectId && !lastDeployedAt.has(projectId)) {
				lastDeployedAt.set(projectId, deployment.createdAt);
			}
		}
		return (projects ?? []).map((project) => {
			return {
				project,
				serviceCount: countServices(project),
				lastDeployedAt: lastDeployedAt.get(project.projectId),
			};
		});
	}, [projects, deployments]);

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

	const pageCount = Math.max(1, Math.ceil(shown.length / PAGE_SIZE));
	const currentPage = Math.min(page, pageCount - 1);
	const pageStart = currentPage * PAGE_SIZE;
	const pageRows = shown.slice(pageStart, pageStart + PAGE_SIZE);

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
				<div className="flex flex-1 flex-col gap-5 p-4 sm:p-6">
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
						<div aria-busy="true" className={GRID}>
							{Array.from({ length: 3 }, (_, i) => (
								<div
									key={i}
									className="flex h-[150px] flex-col gap-2.5 rounded-lg border border-border p-5"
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
					) : shown.length === 0 ? (
						<p className="rounded-lg border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
							No projects match these filters.
						</p>
					) : (
						<div className="flex flex-col gap-5">
							{view === "grid" ? (
								<div className={GRID}>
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
										{pageStart + 1}–{pageStart + pageRows.length} of{" "}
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
				</div>
			</SectionCard>
		</div>
	);
};
