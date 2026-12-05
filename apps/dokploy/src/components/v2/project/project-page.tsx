import {
	Link,
	useNavigate,
	useParams,
	useSearch,
} from "@tanstack/react-router";
import { useState } from "react";
import { api } from "~/utils/api";
import { ApplicationPanel } from "./application-panel";
import { Canvas } from "./canvas";
import { ComposePanel } from "./compose-panel";
import { DatabasePanel } from "./database-panel";
import { EnvironmentSwitcher } from "./environment-switcher";
import { ProjectSettings } from "./project-settings";
import { type CanvasService, getServices } from "./services";
import { SharedVariables } from "./shared-variables";

const VIEWS = [
	{ id: "canvas", label: "Canvas" },
	{ id: "variables", label: "Shared variables" },
	{ id: "settings", label: "Settings" },
] as const;

interface PanelProps {
	service: CanvasService;
	tab?: string;
	onTab: (tab: string) => void;
	onClose: () => void;
}

const SelectedPanel = ({ service, ...props }: PanelProps) => {
	switch (service.type) {
		case "application":
			return <ApplicationPanel service={service} {...props} />;
		case "compose":
			return <ComposePanel service={service} {...props} />;
		default:
			return (
				<DatabasePanel
					service={{ ...service, type: service.type }}
					{...props}
				/>
			);
	}
};

export const ProjectPage = () => {
	const { projectId } = useParams({ from: "/v2/project/$projectId" });
	const search = useSearch({ from: "/v2/project/$projectId" });
	const navigate = useNavigate({ from: "/v2/project/$projectId" });
	const [view, setView] = useState<(typeof VIEWS)[number]["id"]>("canvas");

	const { data: project } = api.project.one.useQuery({ projectId });
	const { data: environments } = api.environment.byProjectId.useQuery({
		projectId,
	});
	const environmentId =
		search.environmentId ??
		(environments?.find((e) => e.isDefault) ?? environments?.[0])
			?.environmentId;
	const { data: environment } = api.environment.one.useQuery(
		{ environmentId: environmentId ?? "" },
		{ enabled: !!environmentId, refetchInterval: 5000 },
	);

	const services = getServices(environment);
	const selected = services.find((s) => s.id === search.service);

	const open = (service?: string, tab?: string) =>
		navigate({ search: (prev) => ({ ...prev, service, tab }) });

	return (
		<div className="flex h-[calc(100dvh-57px)] min-w-0 flex-col">
			<div className="flex min-h-14 flex-wrap items-center gap-3 border-b border-v2-line px-6 py-2 max-md:px-4">
				<nav
					aria-label="Breadcrumb"
					className="v2-label flex items-center gap-2.5"
				>
					<Link to="/v2/projects" className="hover:text-v2-text">
						Projects
					</Link>
					<span className="text-v2-border-strong">/</span>
					<span className="max-w-[200px] truncate text-v2-text">
						{project?.name}
					</span>
					<span className="text-v2-border-strong">/</span>
				</nav>
				{environmentId && (
					<EnvironmentSwitcher
						projectId={projectId}
						environmentId={environmentId}
					/>
				)}
				<div
					role="tablist"
					aria-label="Project views"
					className="ml-3 flex gap-1 overflow-x-auto max-md:ml-0"
				>
					{VIEWS.map((item) => (
						<button
							key={item.id}
							type="button"
							role="tab"
							aria-selected={view === item.id}
							onClick={() => setView(item.id)}
							className="v2-label h-10 flex-none px-2.5 hover:text-v2-text aria-selected:text-v2-text aria-selected:shadow-[inset_0_-1px_0_var(--v2-text)]"
						>
							{item.label}
						</button>
					))}
				</div>
			</div>

			{environmentId && view === "canvas" && (
				<div className="relative flex min-h-0 flex-1">
					<Canvas
						services={services}
						selectedId={selected?.id}
						environmentId={environmentId}
						environmentName={environment?.name}
						projectName={project?.name}
						onOpen={open}
					/>
					{selected && (
						<SelectedPanel
							key={selected.id}
							service={selected}
							tab={search.tab}
							onTab={(tab) => open(selected.id, tab)}
							onClose={() => open()}
						/>
					)}
				</div>
			)}
			{environmentId && view === "variables" && (
				<div className="min-h-0 flex-1 overflow-y-auto">
					<SharedVariables
						projectId={projectId}
						environmentId={environmentId}
					/>
				</div>
			)}
			{view === "settings" && (
				<div className="min-h-0 flex-1 overflow-y-auto">
					<ProjectSettings projectId={projectId} />
				</div>
			)}
		</div>
	);
};
