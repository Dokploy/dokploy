import { useNavigate, useSearch } from "@tanstack/react-router";
import { Loader2 } from "lucide-react";
import { useMemo, useState } from "react";
import { ImportProject } from "~/components/dashboard/project/export-import/import-project";
import { HandleProject } from "~/components/dashboard/projects/handle-project";
import { api } from "~/utils/api";
import { ProjectCard } from "./project-card";
import { getHealth, getProjectServices } from "./project-services";
import { ProjectsStats } from "./projects-stats";
import { ProjectsTable } from "./projects-table";
import { ProjectsToolbar } from "./projects-toolbar";
import { RecentDeployments } from "./recent-deployments";

const CORNER =
	"pointer-events-none absolute -top-1.5 size-[11px] before:absolute before:inset-y-0 before:left-[5px] before:w-px before:bg-v2-muted after:absolute after:inset-x-0 after:top-[5px] after:h-px after:bg-v2-muted";

export const ProjectsHome = () => {
	const search = useSearch({ from: "/v2/projects" });
	const navigate = useNavigate({ from: "/v2/projects" });
	const [tagIds, setTagIds] = useState<string[]>([]);

	const { data: projects, isPending } = api.project.all.useQuery();
	const { data: auth } = api.user.get.useQuery();
	const { data: permissions } = api.user.getPermissions.useQuery();
	const { data: deployments } = api.deployment.allCentralized.useQuery(
		undefined,
		{ enabled: !!permissions?.deployment.read, refetchInterval: 10000 },
	);
	const canTransfer = auth?.role === "owner" || auth?.role === "admin";

	const query = search.q ?? "";
	const filter = search.filter ?? "all";
	const view = search.view ?? "grid";

	const lastDeploys = useMemo(() => {
		const map = new Map<string, string>();
		for (const deployment of deployments ?? []) {
			const projectId =
				deployment.application?.environment?.project?.projectId ??
				deployment.compose?.environment?.project?.projectId;
			if (projectId && !map.has(projectId)) {
				map.set(projectId, deployment.createdAt);
			}
		}
		return map;
	}, [deployments]);

	const shown = useMemo(() => {
		const needle = query.trim().toLowerCase();
		return (projects ?? []).filter((project) => {
			const text = `${project.name} ${project.description ?? ""}`.toLowerCase();
			if (needle && !text.includes(needle)) return false;
			if (
				tagIds.length > 0 &&
				!project.projectTags.some(({ tag }) => tagIds.includes(tag.tagId))
			) {
				return false;
			}
			if (filter === "all") return true;
			const services = getProjectServices(project);
			return filter === "failing"
				? services.some((service) => service.status === "error")
				: getHealth(services) === "running";
		});
	}, [projects, query, filter, tagIds]);

	const setSearch = (next: Partial<typeof search>) =>
		navigate({ search: (prev) => ({ ...prev, ...next }), replace: true });

	return (
		<div className="relative mx-auto flex w-full max-w-[1400px] flex-col px-8 pt-10 pb-20">
			<div
				aria-hidden
				className="pointer-events-none absolute inset-y-0 right-8 left-8 border-x border-dashed border-v2-line-2"
			/>
			<div className="v2-fade-up relative isolate flex flex-col gap-8 pt-10">
				<div
					aria-hidden
					className="pointer-events-none absolute -inset-x-8 top-0 border-t border-dashed border-v2-border"
				/>
				<span aria-hidden className={`${CORNER} -left-1.5`} />
				<span aria-hidden className={`${CORNER} -right-1.5`} />

				<div className="flex flex-wrap items-end gap-5 px-7">
					<div className="flex flex-[1_1_360px] flex-col gap-1.5">
						<span className="v2-label">Workspace</span>
						<h1 className="text-[28px] leading-[1.05] font-medium tracking-[-0.03em]">
							Your projects
						</h1>
					</div>
					{permissions?.project.create && (
						<div className="flex flex-wrap gap-2">
							{canTransfer && <ImportProject />}
							<HandleProject />
						</div>
					)}
				</div>

				{isPending ? (
					<div className="flex min-h-[40vh] items-center justify-center gap-2 text-sm text-v2-muted">
						Loading...
						<Loader2 className="size-4 animate-spin" />
					</div>
				) : (
					<>
						<ProjectsStats
							projects={projects ?? []}
							deployments={deployments}
						/>
						<ProjectsToolbar
							query={query}
							onQueryChange={(q) => setSearch({ q: q || undefined })}
							filter={filter}
							onFilterChange={(next) =>
								setSearch({ filter: next === "all" ? undefined : next })
							}
							view={view}
							onViewChange={(next) =>
								setSearch({ view: next === "grid" ? undefined : next })
							}
							tagIds={tagIds}
							onTagIdsChange={setTagIds}
						/>
						{shown.length === 0 ? (
							<div className="border border-dashed border-v2-border p-12 text-center text-sm text-v2-muted">
								{projects?.length
									? "No projects match this search."
									: "No projects yet. Create one to get started."}
							</div>
						) : view === "grid" ? (
							<div className="grid grid-cols-[repeat(auto-fill,minmax(320px,1fr))] gap-3.5">
								{shown.map((project) => (
									<ProjectCard
										key={project.projectId}
										project={project}
										lastDeploy={lastDeploys.get(project.projectId)}
									/>
								))}
							</div>
						) : (
							<ProjectsTable projects={shown} lastDeploys={lastDeploys} />
						)}
						{deployments && (
							<RecentDeployments deployments={deployments.slice(0, 5)} />
						)}
					</>
				)}
			</div>
		</div>
	);
};
