import { Link } from "@tanstack/react-router";
import {
	Boxes,
	type LucideIcon,
	Rocket,
	Server,
	TriangleAlert,
} from "lucide-react";
import type { ReactNode } from "react";
import { CONNECTION_CHECK } from "~/components/dashboard/infrastructure/connection-check";
import { StackedCard } from "~/components/shared/stacked-card";
import { Skeleton } from "~/components/ui/skeleton";
import { cn } from "~/lib/utils";
import { api } from "~/utils/api";
import type { ProjectRow } from "./project-services";
import { summarizeServers } from "./server-summary";
import { StatusDot } from "./status-dot";
import { useHomeRefresh } from "./use-home-refresh";

const CARD_LINK =
	"absolute inset-0 rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring";

const countProjects = (count: number) =>
	`${count} ${count === 1 ? "project" : "projects"}`;

const describeServices = (
	services: { name: string; project: string; projectId: string }[],
) => {
	const [first] = services;
	if (!first) return undefined;
	if (services.length === 1) return `${first.name} · ${first.project}`;
	return `In ${countProjects(new Set(services.map((s) => s.projectId)).size)}`;
};

interface Props {
	rows: ProjectRow[];
}

export const ProjectsStats = ({ rows }: Props) => {
	const refetchInterval = useHomeRefresh();
	const { data: permissions } = api.user.getPermissions.useQuery();
	const canReadServers = !!permissions?.server.read;
	const { data: servers, isError } = api.server.all.useQuery(undefined, {
		enabled: canReadServers,
		refetchInterval,
	});

	const services = rows.flatMap(({ project, services }) =>
		services.map((service) => ({
			...service,
			project: project.name,
			projectId: project.projectId,
		})),
	);
	const deploying = services.filter((s) => s.status === "running");
	const failed = services.filter((s) => s.status === "error");
	const checks = api.useQueries((t) =>
		(servers ?? []).map(({ serverId, serverStatus }) =>
			t.server.checkConnection(
				{ serverId },
				{
					...CONNECTION_CHECK,
					enabled: serverStatus === "active",
					refetchInterval: CONNECTION_CHECK.staleTime,
				},
			),
		),
	);
	const serverSummary = summarizeServers(
		(servers ?? []).map(({ serverStatus }, i) =>
			serverStatus === "inactive"
				? "inactive"
				: checks[i]?.isSuccess
					? "reachable"
					: checks[i]?.errorUpdatedAt
						? "unreachable"
						: "checking",
		),
	);

	const canReadServices = permissions?.service.read;

	return (
		<div className="@container">
			<div className="grid grid-cols-2 gap-4 @min-[848px]:grid-cols-[repeat(auto-fit,minmax(200px,1fr))]">
				<StatCard
					label="Services"
					icon={Boxes}
					value={services.length}
					hint={`Across ${countProjects(rows.length)}`}
					link={
						canReadServices && (
							<Link
								to="/services"
								aria-label="Show all services"
								className={CARD_LINK}
							/>
						)
					}
				/>
				<StatCard
					label="Deploying"
					icon={Rocket}
					status={deploying.length ? "running" : undefined}
					value={deploying.length}
					hint={describeServices(deploying) ?? "Nothing in progress"}
					link={
						permissions?.deployment.read && (
							<Link
								to="/services"
								search={{ view: "deployments", status: "running" }}
								aria-label="Show running deployments"
								className={CARD_LINK}
							/>
						)
					}
				/>
				<StatCard
					label="Failed"
					icon={TriangleAlert}
					status={failed.length ? "error" : undefined}
					value={failed.length}
					hint={describeServices(failed) ?? "No failing services"}
					link={
						canReadServices && (
							<Link
								to="/services"
								search={{ status: "error" }}
								aria-label="Show failed services"
								className={CARD_LINK}
							/>
						)
					}
				/>
				{canReadServers && (servers || !isError) && (
					<StatCard
						label="Remote servers"
						icon={Server}
						status={serverSummary.failing ? "error" : undefined}
						value={
							servers ? (
								<>
									{serverSummary.reachable}
									<span className="text-sm text-muted-foreground/70">
										/{servers.length}
									</span>
								</>
							) : (
								<Skeleton className="h-7 w-10" />
							)
						}
						hint={servers ? serverSummary.hint : "Loading servers"}
						link={
							<Link
								to="/infrastructure"
								aria-label="Show servers"
								className={CARD_LINK}
							/>
						}
					/>
				)}
			</div>
		</div>
	);
};

interface StatProps {
	label: string;
	icon: LucideIcon;
	value: ReactNode;
	hint: string;
	status?: string;
	/** Covers the whole card. */
	link?: ReactNode;
}

export const StatCard = ({
	label,
	value,
	hint,
	status,
	icon,
	link,
}: StatProps) => (
	<div className={cn("relative grid min-w-0", link && "app-stack-hover")}>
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
		{link}
	</div>
);
