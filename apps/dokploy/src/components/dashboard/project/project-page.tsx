import { getRouteApi } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { HeaderSlot } from "~/components/layouts/header";
import { cn } from "~/lib/utils";
import { api } from "~/utils/api";
import { Canvas } from "./canvas";
import { EnvironmentSwitcher } from "./environment-switcher";
import { ProjectSettings } from "./project-settings";
import { ProjectSwitcher } from "./project-switcher";
import { ServiceDetails } from "./service-details";
import { getEnvironmentServices } from "./services";
import { SharedVariables } from "./shared-variables";

const route = getRouteApi("/_app/project/$projectId");

const VIEWS = [
	{ id: "canvas", label: "Canvas" },
	{ id: "variables", label: "Variables" },
	{ id: "settings", label: "Settings" },
] as const;

export const ProjectPage = () => {
	const { projectId } = route.useParams();
	const search = route.useSearch();
	const navigate = route.useNavigate();
	const [view, setView] = useState<(typeof VIEWS)[number]["id"]>("canvas");
	const [hasUnsavedVariables, setHasUnsavedVariables] = useState(false);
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

	const tabs = (
		<div role="tablist" aria-label="Project views" className="flex">
			{views.map((v) => (
				<button
					key={v.id}
					type="button"
					role="tab"
					aria-selected={v.id === view}
					onClick={() => setView(v.id)}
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
	);

	return (
		<div className="flex h-[calc(100dvh-57px)] flex-col">
			<HeaderSlot>
				<span aria-hidden className="text-lg text-muted-foreground/30">
					/
				</span>
				<ProjectSwitcher
					projectId={projectId}
					projectName={environment?.project.name}
				/>
				<span
					aria-hidden
					className="text-lg text-muted-foreground/30 max-sm:hidden"
				>
					/
				</span>
				{environments && (
					<EnvironmentSwitcher
						projectId={projectId}
						environments={environments}
						currentId={environmentId}
						onSelect={(id) => navigate({ search: { environmentId: id } })}
					/>
				)}
				<div className="ml-4 flex self-stretch max-lg:hidden">{tabs}</div>
			</HeaderSlot>
			<div className="flex h-10 flex-none border-b border-border px-2 lg:hidden">
				{tabs}
			</div>
			{view === "canvas" && environmentId && (
				<div className="relative flex min-h-0 flex-1 overflow-hidden">
					<Canvas
						services={services}
						selectedId={selected?.id}
						environmentId={environmentId}
						environmentName={environment?.name}
						projectName={environment?.project.name}
						loading={!environment}
						onOpen={(service, tab) =>
							navigate({
								search: (prev) => ({
									...prev,
									service,
									tab,
									deployment: undefined,
									backup: undefined,
								}),
							})
						}
					/>
					{selected && <ServiceDetails service={selected} />}
				</div>
			)}
			{/* Stays mounted while it holds unsaved edits, so looking at the canvas doesn't lose them. */}
			{(view === "variables" || hasUnsavedVariables) && environmentId && (
				<div
					className={cn(
						"min-h-0 flex-1 overflow-auto",
						view !== "variables" && "hidden",
					)}
				>
					<SharedVariables
						key={environmentId}
						projectId={projectId}
						environmentId={environmentId}
						visible={view === "variables"}
						onUnsavedChange={setHasUnsavedVariables}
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
