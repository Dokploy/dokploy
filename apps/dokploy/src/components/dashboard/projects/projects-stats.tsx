import {
	Boxes,
	CircleAlert,
	type LucideIcon,
	Rocket,
	Server,
} from "lucide-react";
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
		<div className="grid grid-cols-[repeat(auto-fit,minmax(180px,1fr))] gap-px border border-border bg-border rounded-lg overflow-hidden">
			<Stat
				icon={Boxes}
				label="Services"
				value={services.length}
				hint={`Across ${rows.length} ${rows.length === 1 ? "project" : "projects"}`}
			/>
			<Stat
				icon={Rocket}
				label="Deploying"
				status={deploying.length ? "running" : undefined}
				value={deploying.length}
				hint={deploying.map((s) => s.name).join(", ") || "Nothing in progress"}
			/>
			<Stat
				icon={CircleAlert}
				label="Failed"
				status={failed.length ? "error" : undefined}
				value={failed.length}
				hint={
					failed.map((s) => `${s.name} · ${s.project}`).join(", ") ||
					"No failing services"
				}
			/>
			{servers && (
				<Stat
					icon={Server}
					label="Servers"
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
	icon: LucideIcon;
	label: string;
	value: ReactNode;
	hint: string;
	status?: string;
}

const Stat = ({ icon: Icon, label, value, hint, status }: StatProps) => (
	<div className="flex min-w-0 items-center gap-3.5 bg-card px-4 py-3">
		<span className="flex size-10 flex-none items-center justify-center rounded-md bg-muted text-muted-foreground ring-1 ring-input ring-inset">
			<Icon aria-hidden className="size-5" />
		</span>
		<div className="flex min-w-0 flex-col gap-1">
			<span className="app-label">{label}</span>
			<div className="flex min-w-0 items-baseline gap-2">
				<span className="flex items-center gap-1.5 text-lg leading-none font-medium tabular-nums">
					{status && <StatusDot status={status} />}
					{value}
				</span>
				<span className="truncate text-xs text-muted-foreground/70">
					{hint}
				</span>
			</div>
		</div>
	</div>
);
