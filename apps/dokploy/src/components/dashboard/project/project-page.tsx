import { getRouteApi, Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { BreadcrumbSeparator } from "~/components/layouts/breadcrumbs";
import { HeaderSlot } from "~/components/layouts/header";
import { SectionFrame } from "~/components/shared/section-card";
import { cn } from "~/lib/utils";
import { api } from "~/utils/api";
import { Canvas } from "./canvas";
import { EnvironmentSwitcher } from "./environment-switcher";
import { ProjectSettings } from "./project-settings";
import { ProjectSwitcher } from "./project-switcher";
import { ServiceDetails } from "./service-details";
import { getEnvironmentServices } from "./services";
import { ServicesGrid } from "./services-grid";
import { SharedVariables } from "./shared-variables";

const route = getRouteApi("/_app/project/$projectId");

const VIEWS = [
	{ id: "canvas", label: "Canvas" },
	{ id: "grid", label: "Grid" },
	{ id: "variables", label: "Variables" },
	{ id: "settings", label: "Settings" },
] as const;

type View = (typeof VIEWS)[number]["id"];

const VIEW_KEY = "project-services-view";

export const ProjectPage = () => {
	const { projectId } = route.useParams();
	const search = route.useSearch();
	const navigate = route.useNavigate();
	const [view, setView] = useState<View>(() =>
		typeof window !== "undefined" && localStorage.getItem(VIEW_KEY) === "grid"
			? "grid"
			: "canvas",
	);
	const [hasUnsavedVariables, setHasUnsavedVariables] = useState(false);
	const selectView = (next: View) => {
		setView(next);
		if (next === "canvas" || next === "grid") {
			localStorage.setItem(VIEW_KEY, next);
		}
	};
	const { data: permissions } = api.user.getPermissions.useQuery();
	const views = VIEWS.filter(
		(v) =>
			v.id !== "variables" ||
			permissions?.projectEnvVars.read ||
			permissions?.environmentEnvVars.read,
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
	const { data: environment } = api.environment.one.useQuery(
		{ environmentId },
		{ enabled: !!environmentId, refetchInterval: 5000 },
	);
	const services = useMemo(
		() => getEnvironmentServices(environment),
		[environment],
	);
	const selected = services.find((s) => s.id === search.service);

	const showVariables = !selected && view === "variables";

	const openService = (service: string, tab?: string) =>
		navigate({
			search: (prev) => ({
				...prev,
				service,
				tab,
				deployment: undefined,
				backup: undefined,
			}),
		});

	return (
		<div className="absolute inset-0 flex flex-col">
			<HeaderSlot>
				<Link
					to="/projects"
					className="text-sm text-muted-foreground transition-colors hover:text-foreground max-sm:hidden"
				>
					Projects
				</Link>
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
				{selected && (
					<>
						<BreadcrumbSeparator />
						<span
							aria-current="page"
							className="truncate px-2 text-sm font-medium max-sm:hidden"
						>
							{selected.name}
						</span>
					</>
				)}
			</HeaderSlot>
			{selected && (
				<div className="flex min-h-0 flex-1 flex-col p-2 sm:p-4">
					<SectionFrame fill>
						<ServiceDetails service={selected} />
					</SectionFrame>
				</div>
			)}
			{!selected && (
				<div className="flex h-11 flex-none border-b border-border px-2">
					<div
						role="tablist"
						aria-label="Project views"
						className="flex overflow-x-auto"
					>
						{views.map((v) => (
							<button
								key={v.id}
								type="button"
								role="tab"
								aria-selected={v.id === view}
								onClick={() => selectView(v.id)}
								className={cn(
									"flex-none px-3 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground",
									"aria-selected:text-foreground aria-selected:shadow-[inset_0_-1px_0_var(--foreground)]",
								)}
							>
								{v.label}
								{v.id === "variables" && hasUnsavedVariables && (
									<>
										<span
											aria-hidden
											className="ml-1.5 inline-block size-1.5 rounded-full bg-yellow-600 align-middle dark:bg-yellow-500"
										/>
										<span className="sr-only">, unsaved changes</span>
									</>
								)}
							</button>
						))}
					</div>
				</div>
			)}
			{/* Stays mounted behind an open service so going back keeps its pan and zoom. */}
			{view === "canvas" && environmentId && (
				<div className={cn("flex min-h-0 flex-1", selected && "hidden")}>
					<Canvas
						services={services}
						environmentId={environmentId}
						environmentName={environment?.name}
						projectName={environment?.project.name}
						loading={!environment}
						onOpen={openService}
					/>
				</div>
			)}
			{!selected && view === "grid" && environmentId && (
				<ServicesGrid
					key={environmentId}
					services={services}
					environmentId={environmentId}
					projectName={environment?.project.name}
					loading={!environment}
					onOpen={openService}
				/>
			)}
			{/* Stays mounted while it holds unsaved edits, so looking at a service doesn't lose them. */}
			{(showVariables || hasUnsavedVariables) && environmentId && (
				<div
					className={cn(
						"min-h-0 flex-1 overflow-auto",
						!showVariables && "hidden",
					)}
				>
					<SharedVariables
						key={environmentId}
						projectId={projectId}
						environmentId={environmentId}
						visible={showVariables}
						onUnsavedChange={setHasUnsavedVariables}
					/>
				</div>
			)}
			{!selected && view === "settings" && (
				<div className="min-h-0 flex-1 overflow-auto">
					<ProjectSettings projectId={projectId} />
				</div>
			)}
		</div>
	);
};
