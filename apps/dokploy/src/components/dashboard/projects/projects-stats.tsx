import {
	Boxes,
	type LucideIcon,
	Rocket,
	Server,
	TriangleAlert,
} from "lucide-react";
import type { ReactNode } from "react";
import { StackedCard } from "~/components/shared/stacked-card";
import { api } from "~/utils/api";
import type { ProjectRow } from "./project-services";
import { StatusDot } from "./status-dot";

interface Props {
	rows: ProjectRow[];
}

export const ProjectsStats = ({ rows }: Props) => {
	const { data: permissions } = api.user.getPermissions.useQuery();
	const { data: servers } = api.server.all.useQuery(undefined, {
		enabled: !!permissions?.server.read,
	});

	const services = rows.flatMap(({ project, services }) =>
		services.map((service) => ({ ...service, project: project.name })),
	);
	const deploying = services.filter((s) => s.status === "running");
	const failed = services.filter((s) => s.status === "error");
	const activeServers =
		servers?.filter((s) => s.serverStatus === "active").length ?? 0;

	return (
		<div className="app-stagger grid grid-cols-2 gap-4 lg:grid-cols-[repeat(auto-fit,minmax(200px,1fr))]">
			<StatCard
				label="Services"
				icon={Boxes}
				value={services.length}
				hint={`Across ${rows.length} ${rows.length === 1 ? "project" : "projects"}`}
			/>
			<StatCard
				label="Deploying"
				icon={Rocket}
				status={deploying.length ? "running" : undefined}
				value={deploying.length}
				hint={deploying.map((s) => s.name).join(", ") || "Nothing in progress"}
			/>
			<StatCard
				label="Failed"
				icon={TriangleAlert}
				status={failed.length ? "error" : undefined}
				value={failed.length}
				hint={
					failed.map((s) => `${s.name} · ${s.project}`).join(", ") ||
					"No failing services"
				}
			/>
			{servers && (
				<StatCard
					label="Remote servers"
					icon={Server}
					status={activeServers === servers.length ? undefined : "error"}
					value={
						<>
							{activeServers}
							<span className="text-sm text-muted-foreground/70">
								/{servers.length}
							</span>
						</>
					}
					hint={
						servers.length === 0
							? "No remote servers"
							: activeServers === servers.length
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
	icon: LucideIcon;
	value: ReactNode;
	hint: string;
	status?: string;
}

export const StatCard = ({ label, value, hint, status, icon }: StatProps) => (
	<StackedCard title={label} icon={icon}>
		<span className="flex items-center gap-2 text-xl leading-7 font-semibold tracking-wide tabular-nums">
			{value}
		</span>
		<span className="mt-2 flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
			{status && <StatusDot status={status} />}
			<span className="truncate" title={hint}>
				{hint}
			</span>
		</span>
	</StackedCard>
);
