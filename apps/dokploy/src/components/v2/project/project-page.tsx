import { getRouteApi, Link } from "@tanstack/react-router";
import { useState } from "react";
import { cn } from "~/lib/utils";
import { api } from "~/utils/api";
import { Canvas } from "./canvas";
import { EnvironmentSwitcher } from "./environment-switcher";
import { ProjectSettings } from "./project-settings";
import { ServiceDetails } from "./service-details";
import { getEnvironmentServices } from "./services";
import { SharedVariables } from "./shared-variables";

const route = getRouteApi("/v2/project/$projectId");

const VIEWS = [
	{ id: "canvas", label: "Canvas" },
	{ id: "variables", label: "Shared variables" },
	{ id: "settings", label: "Settings" },
] as const;

export const ProjectPage = () => {
	const { projectId } = route.useParams();
	const search = route.useSearch();
	const navigate = route.useNavigate();
	const [view, setView] = useState<(typeof VIEWS)[number]["id"]>("canvas");
	const { data: project } = api.project.one.useQuery({ projectId });
	const { data: environments } = api.environment.byProjectId.useQuery({
		projectId,
	});
	const environmentId =
		search.environmentId ??
		(environments?.find((e) => e.isDefault) ?? environments?.[0])
			?.environmentId ??
		"";
	const { data: environment } = api.environment.one.useQuery(
		{ environmentId },
		{ enabled: !!environmentId, refetchInterval: 5000 },
	);
	const services = getEnvironmentServices(environment);
	const selected = services.find((s) => s.id === search.service);

	return (
		<div className="flex h-[calc(100dvh-57px)] flex-col">
			<div className="flex min-h-14 flex-wrap items-center gap-3 border-b border-v2-line px-4 py-2 sm:px-6">
				<nav
					aria-label="Breadcrumb"
					className="v2-label flex items-center gap-2.5"
				>
					<Link to="/v2/projects" className="text-v2-muted hover:text-v2-text">
						Projects
					</Link>
					<span className="text-[#404040]">/</span>
					<span className="text-v2-text">{project?.name}</span>
					<span className="text-[#404040]">/</span>
				</nav>
				{environments && (
					<EnvironmentSwitcher
						environments={environments}
						currentId={environmentId}
						onSelect={(id) => navigate({ search: { environmentId: id } })}
					/>
				)}
				<div
					role="tablist"
					aria-label="Project views"
					className="flex gap-1 overflow-x-auto sm:ml-3"
				>
					{VIEWS.map((v) => (
						<button
							key={v.id}
							type="button"
							role="tab"
							aria-selected={v.id === view}
							onClick={() => setView(v.id)}
							className={cn(
								"v2-label h-10 flex-none px-2.5 transition-colors hover:text-v2-text",
								"aria-selected:text-v2-text aria-selected:shadow-[inset_0_-1px_0_var(--v2-text)]",
							)}
						>
							{v.label}
						</button>
					))}
				</div>
			</div>
			{view === "canvas" && environmentId && (
				<div className="relative flex min-h-0 flex-1">
					<Canvas
						services={services}
						selectedId={selected?.id}
						environmentId={environmentId}
						environmentName={environment?.name}
						projectName={project?.name}
						onOpen={(service, tab) =>
							navigate({ search: (prev) => ({ ...prev, service, tab }) })
						}
					/>
					{selected && <ServiceDetails service={selected} />}
				</div>
			)}
			{view === "variables" && environmentId && (
				<div className="min-h-0 flex-1 overflow-auto">
					<SharedVariables
						projectId={projectId}
						environmentId={environmentId}
					/>
				</div>
			)}
			{view === "settings" && (
				<div className="min-h-0 flex-1 overflow-auto">
					<ProjectSettings projectId={projectId} />
				</div>
			)}
		</div>
	);
};
