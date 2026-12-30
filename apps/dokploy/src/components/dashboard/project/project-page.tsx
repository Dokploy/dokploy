import type { ServiceType } from "@dokploy/server/db/schema";
import { getRouteApi } from "@tanstack/react-router";
import { LayoutGrid, Workflow } from "lucide-react";
import { useEffect, useState } from "react";
import { BreadcrumbSeparator } from "~/components/layouts/breadcrumbs";
import { HeaderSlot } from "~/components/layouts/header";
import { markProjectView, PROJECT_VIEW_KEY } from "~/lib/project-view";
import { cn } from "~/lib/utils";
import { api } from "~/utils/api";
import { Canvas } from "./canvas";
import { EnvironmentSwitcher } from "./environment-switcher";
import { ProjectMenu } from "./project-menu";
import { ProjectSwitcher } from "./project-switcher";
import {
	preloadServicePanel,
	ServiceDetails,
	ServicePage,
} from "./service-details";
import { ServicesGrid } from "./services-grid";
import { useLiveServices } from "./use-live-services";

const route = getRouteApi("/_app/project/$projectId");

const VIEWS = [
	{ id: "canvas", label: "Canvas", icon: Workflow },
	{ id: "grid", label: "Grid", icon: LayoutGrid },
] as const;

type View = (typeof VIEWS)[number]["id"];

export const ProjectPage = () => {
	const { projectId } = route.useParams();
	const search = route.useSearch();
	const navigate = route.useNavigate();
	const [view, setView] = useState<View>(() =>
		localStorage.getItem(PROJECT_VIEW_KEY) === "grid" ? "grid" : "canvas",
	);
	const [phoneBar, setPhoneBar] = useState<HTMLElement | null>(null);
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

	const types = [...new Set(services.map((s) => s.type))].sort().join();
	useEffect(() => {
		if (!types) return;
		// Hover alone is too late for a quick click, and never happens on touch screens.
		const timer = setTimeout(() => {
			for (const type of types.split(",") as ServiceType[]) {
				preloadServicePanel({ type });
			}
		}, 500);
		return () => clearTimeout(timer);
	}, [types]);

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

	const controls = (
		<>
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
							localStorage.setItem(PROJECT_VIEW_KEY, id);
							markProjectView(id);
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
			{environmentId && (
				<ProjectMenu projectId={projectId} environmentId={environmentId} />
			)}
		</>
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
				<div className="flex flex-none items-center gap-2 max-sm:hidden">
					{controls}
				</div>
			</HeaderSlot>
			{/* On a phone they would push the project and environment names out of the header. */}
			<div
				ref={setPhoneBar}
				className="flex flex-none items-center gap-2 border-b border-border px-4 py-2 sm:hidden"
			>
				{controls}
			</div>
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
									phoneBar={selected ? null : phoneBar}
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
