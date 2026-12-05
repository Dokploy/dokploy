import type { ReactNode } from "react";
import { api } from "~/utils/api";
import {
	type Deployment,
	getDeploymentService,
	getProjectServices,
	type Project,
} from "./project-services";
import { StatusDot } from "./status-dot";

const DAY_MS = 24 * 60 * 60 * 1000;

interface Props {
	projects: Project[];
	deployments?: Deployment[];
}

export const ProjectsStats = ({ projects, deployments }: Props) => {
	const { data: permissions } = api.user.getPermissions.useQuery();
	const { data: servers } = api.server.all.useQuery(undefined, {
		enabled: !!permissions?.server.read,
	});

	const services = projects.flatMap(getProjectServices);
	const deploying = services.filter((service) => service.status === "running");
	const since = Date.now() - DAY_MS;
	const failed = (deployments ?? []).filter(
		(d) => d.status === "error" && new Date(d.createdAt).getTime() >= since,
	);
	const failedNames = [
		...new Set(failed.map((d) => getDeploymentService(d)?.name)),
	].filter(Boolean);
	const activeServers =
		servers?.filter((server) => server.serverStatus === "active").length ?? 0;

	return (
		<div className="v2-fade-up grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] border border-v2-line-2 bg-v2-surface">
			<Stat
				label="Services"
				value={services.length}
				hint={`Across ${projects.length} ${projects.length === 1 ? "project" : "projects"}`}
			/>
			<Stat
				label="Deploying"
				status={deploying.length > 0 ? "running" : undefined}
				value={deploying.length}
				hint={
					deploying.map((service) => service.name).join(", ") ||
					"Nothing in progress"
				}
			/>
			{deployments && (
				<Stat
					label="Failed · 24h"
					status={failed.length > 0 ? "error" : undefined}
					value={failed.length}
					hint={failedNames.join(" · ") || "No failed deployments"}
				/>
			)}
			{servers && servers.length > 0 && (
				<Stat
					label="Servers"
					status={activeServers === servers.length ? "done" : "error"}
					value={
						<>
							{activeServers}
							<span className="text-lg text-v2-faint">/ {servers.length}</span>
						</>
					}
					hint={
						activeServers === servers.length
							? "All active"
							: `${servers.length - activeServers} inactive`
					}
				/>
			)}
		</div>
	);
};

interface StatProps {
	label: string;
	value: ReactNode;
	hint: string;
	status?: string;
}

const Stat = ({ label, value, hint, status }: StatProps) => (
	<div className="flex min-w-0 flex-col gap-2.5 border-r border-v2-line px-[22px] py-5 last:border-r-0">
		<span className="v2-label">{label}</span>
		<span className="flex items-center gap-2.5 text-[32px] font-medium tracking-[-0.03em]">
			{status && <StatusDot status={status} className="size-2.5" />}
			{value}
		</span>
		<span className="truncate text-[13px] text-v2-muted">{hint}</span>
	</div>
);
