import type { ReactNode } from "react";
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
		<div className="v2-fade-up grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-px border border-v2-line-2 bg-v2-line rounded-lg overflow-hidden">
			<Stat
				label="Services"
				value={services.length}
				hint={`Across ${rows.length} ${rows.length === 1 ? "project" : "projects"}`}
			/>
			<Stat
				label="Deploying"
				status="running"
				value={deploying.length}
				hint={deploying.map((s) => s.name).join(", ") || "Nothing in progress"}
			/>
			<Stat
				label="Failed"
				status="error"
				value={failed.length}
				hint={
					failed.map((s) => `${s.name} · ${s.project}`).join(", ") ||
					"No failing services"
				}
			/>
			{servers && (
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
	<div className="flex min-w-0 flex-col gap-2.5 bg-v2-surface px-[22px] py-5 max-sm:px-4">
		<span className="v2-label">{label}</span>
		<span className="flex items-center gap-2.5 text-[32px] leading-none font-medium tracking-[-0.03em]">
			{status && <StatusDot status={status} className="size-2.5" />}
			{value}
		</span>
		<span className="truncate text-[13px] text-v2-muted">{hint}</span>
	</div>
);
