import { useMemo } from "react";
import { HandleProject } from "~/components/dashboard/projects/handle-project";
import { api } from "~/utils/api";
import { ServiceTypesCard } from "./overview-cards";
import { getHealth, getProjectServices } from "./project-services";
import { ProjectsStats } from "./projects-stats";
import { RecentDeployments } from "./recent-deployments";

export const DashboardHome = () => {
	const { data: projects } = api.project.all.useQuery(undefined, {
		refetchInterval: 10000,
	});
	const { data: auth } = api.user.get.useQuery();
	const { data: permissions } = api.user.getPermissions.useQuery();
	const firstName = auth?.user?.firstName?.trim();

	const rows = useMemo(
		() =>
			(projects ?? []).map((project) => {
				const services = getProjectServices(project);
				return { project, services, health: getHealth(services) };
			}),
		[projects],
	);

	return (
		<div className="mx-auto flex w-full max-w-[1600px] flex-col gap-5 px-4 pt-6 pb-10 sm:px-6">
			<div className="flex flex-wrap items-end gap-4">
				<div className="flex flex-[1_1_280px] flex-col gap-1">
					<h1 className="text-2xl font-semibold tracking-[-0.02em]">
						Hey there! <span aria-hidden>👋</span>
					</h1>
					<p className="text-lg text-muted-foreground">
						Welcome back{firstName ? `, ${firstName}` : ""}!
					</p>
				</div>
				{permissions?.project.create && <HandleProject />}
			</div>

			<ProjectsStats rows={rows} />

			<ServiceTypesCard projects={projects ?? []} />

			<RecentDeployments />
		</div>
	);
};
