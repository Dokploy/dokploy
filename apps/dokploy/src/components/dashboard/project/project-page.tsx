import { getRouteApi } from "@tanstack/react-router";
import { LayoutGrid, Workflow } from "lucide-react";
import { useState } from "react";
import { BreadcrumbSeparator } from "~/components/layouts/breadcrumbs";
import { HeaderSlot } from "~/components/layouts/header";
import { cn } from "~/lib/utils";
import { api } from "~/utils/api";
import { Canvas } from "./canvas";
import { EnvironmentSwitcher } from "./environment-switcher";
import { ProjectMenu } from "./project-menu";
import { ProjectSwitcher } from "./project-switcher";
import { ServiceDetails, ServicePage } from "./service-details";
import { ServicesGrid } from "./services-grid";
import { useLiveServices } from "./use-live-services";

const route = getRouteApi("/_app/project/$projectId");

const VIEWS = [
	{ id: "canvas", label: "Canvas", icon: Workflow },
	{ id: "grid", label: "Grid", icon: LayoutGrid },
] as const;

type View = (typeof VIEWS)[number]["id"];

const VIEW_KEY = "project-services-view";

export const ProjectPage = () => {
	const { projectId } = route.useParams();
	const search = route.useSearch();
	const navigate = route.useNavigate();
	const [view, setView] = useState<View>(() =>
		localStorage.getItem(VIEW_KEY) === "grid" ? "grid" : "canvas",
	);
	const { data: environments } = api.environment.byProjectId.useQuery({
		projectId,
	});
	// byProjectId only lists environments the user can access, so an unknown id falls back to the default.
	const requestedEnvironmentId =
		search.environmentId &&
		(!environments ||
			environments.some((e) => e.environmentId === search.environmentId))
			? search.environmentId
			: undefined;
	const environmentId =
		requestedEnvironmentId ??
		(environments?.find((e) => e.isDefault) ?? environments?.[0])
			?.environmentId ??
		"";
	const { environment, services } = useLiveServices(environmentId);
	const selected = services.find((s) => s.id === search.service);

	const openService = (service?: string, tab?: string) =>
		navigate({
			search: (prev) => ({
				...prev,
				service,
				tab,
				deployment: undefined,
				backup: undefined,
			}),
		});

	const menu = (
		<ProjectMenu projectId={projectId} environmentId={environmentId} />
	);

	return (
		<div className="flex min-h-0 flex-1 flex-col">
			<HeaderSlot>
				<BreadcrumbSeparator />
				<ProjectSwitcher
					projectId={projectId}
					projectName={environment?.project.name}
				/>
				<BreadcrumbSeparator />
				{environments && (
					<EnvironmentSwitcher
						projectId={projectId}
						environments={environments}
						currentId={environmentId}
						onSelect={(id) => navigate({ search: { environmentId: id } })}
					/>
				)}
				<fieldset
					aria-label="Services view"
					className="flex flex-none gap-0.5 rounded-lg border border-border p-0.5"
				>
					{VIEWS.map(({ id, label, icon: Icon }) => (
						<button
							key={id}
							type="button"
							aria-label={label}
							title={label}
							aria-pressed={id === view}
							onClick={() => {
								setView(id);
								// Grid shows a service as a full page, which would hide the grid just asked for.
								if (id === "grid" && selected) openService();
								localStorage.setItem(VIEW_KEY, id);
							}}
							className={cn(
								"flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:text-foreground",
								id === view && "bg-accent text-foreground",
							)}
						>
							<Icon className="size-4" />
						</button>
					))}
				</fieldset>
			</HeaderSlot>
			{environmentId && (
				<div className="relative flex min-h-0 flex-1 overflow-hidden">
					{view === "canvas" ? (
						<Canvas
							services={services}
							selectedId={selected?.id}
							environmentId={environmentId}
							environmentName={environment?.name}
							projectName={environment?.project.name}
							loading={!environment}
							menu={menu}
							onOpen={openService}
						/>
					) : (
						<>
							{/* Stays mounted behind an open service so going back keeps its filters. */}
							<div className={cn("flex min-w-0 flex-1", selected && "hidden")}>
								<ServicesGrid
									key={environmentId}
									services={services}
									environmentId={environmentId}
									projectName={environment?.project.name}
									loading={!environment}
									menu={menu}
									onOpen={openService}
								/>
							</div>
							{selected && <ServicePage service={selected} />}
						</>
					)}
					{view === "canvas" && <ServiceDetails service={selected} />}
				</div>
			)}
		</div>
	);
};
