import { getRouteApi } from "@tanstack/react-router";
import { HeaderSlot } from "~/components/layouts/header";
import { api } from "~/utils/api";
import { Canvas } from "./canvas";
import { EnvironmentSwitcher } from "./environment-switcher";
import { ProjectMenu } from "./project-menu";
import { ProjectSwitcher } from "./project-switcher";
import { ServiceDetails } from "./service-details";
import { useLiveServices } from "./use-live-services";

const route = getRouteApi("/_app/project/$projectId");

export const ProjectPage = () => {
	const { projectId } = route.useParams();
	const search = route.useSearch();
	const navigate = route.useNavigate();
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

	return (
		<div className="flex min-h-0 flex-1 flex-col">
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
			</HeaderSlot>
			{environmentId && (
				<div className="relative flex min-h-0 flex-1 overflow-hidden">
					<Canvas
						services={services}
						selectedId={selected?.id}
						environmentId={environmentId}
						environmentName={environment?.name}
						projectName={environment?.project.name}
						loading={!environment}
						menu={
							<ProjectMenu
								projectId={projectId}
								environmentId={environmentId}
							/>
						}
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
					<ServiceDetails service={selected} />
				</div>
			)}
		</div>
	);
};
