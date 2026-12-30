import { Link } from "@tanstack/react-router";
import { formatDistanceToNow } from "date-fns";
import { ArrowRight, Rocket } from "lucide-react";
import { ListLoader } from "~/components/shared/list-states";
import { StackedCard } from "~/components/shared/stacked-card";
import { formatDeploymentDuration } from "~/lib/deployment-duration";
import { cn } from "~/lib/utils";
import { api, type RouterOutputs } from "~/utils/api";
import { StatusDot } from "./status-dot";
import { useHomeRefresh } from "./use-home-refresh";

const LIMIT = 5;

const DEPLOYMENT_LABEL: Record<string, string> = {
	running: "Building",
	done: "Done",
	error: "Failed",
	cancelled: "Cancelled",
};

const TH =
	"app-label border-b border-border px-[18px] py-3 font-normal max-sm:px-4";
const TD = "border-b border-accent px-[18px] py-[13px] max-sm:px-4";

type Deployment = RouterOutputs["deployment"]["allCentralized"][number];

export const DeploymentsTable = ({
	deployments,
	empty = "No deployments yet.",
	flush = false,
}: {
	deployments: Deployment[];
	empty?: string;
	flush?: boolean;
}) => (
	<div
		className={cn(
			"relative overflow-x-auto",
			flush ? "[&_tbody_tr:last-child_td]:border-b-0" : "app-sheet",
		)}
	>
		<table className="w-full table-fixed border-collapse text-sm">
			<thead>
				<tr className="text-left">
					<th className={TH}>Service</th>
					<th className={`${TH} max-lg:hidden`}>Deployment</th>
					<th className={`${TH} w-[130px] max-sm:w-28`}>Status</th>
					<th className={`${TH} w-[110px] max-xl:hidden`}>Duration</th>
					<th className={`${TH} w-[180px] text-right max-sm:hidden`}>When</th>
				</tr>
			</thead>
			<tbody>
				{deployments.length === 0 && (
					<tr>
						<td
							colSpan={5}
							className="px-[18px] py-8 text-center text-muted-foreground"
						>
							{empty}
						</td>
					</tr>
				)}
				{deployments.map((deployment) => {
					const service = deployment.application ?? deployment.compose;
					const serviceId =
						deployment.application?.applicationId ??
						deployment.compose?.composeId;
					const project = service?.environment.project;
					return (
						<tr
							key={deployment.deploymentId}
							className="relative transition-colors hover:bg-muted"
						>
							<td className={`${TD} truncate`}>
								{project ? (
									<Link
										to="/project/$projectId"
										params={{ projectId: project.projectId }}
										search={{
											environmentId: service?.environment.environmentId,
											service: serviceId,
											tab: "deployments",
											deployment: deployment.deploymentId,
										}}
										className="font-semibold after:absolute after:inset-0"
									>
										{service?.name}
									</Link>
								) : (
									<span className="font-semibold">{service?.name}</span>
								)}
								{project && (
									<span className="text-muted-foreground/70">
										{" "}
										· {project.name}
									</span>
								)}
							</td>
							<td className={`${TD} truncate text-foreground/85 max-lg:hidden`}>
								{deployment.title}
							</td>
							<td className={TD}>
								<span className="inline-flex items-center gap-1.5 text-[13px]">
									<StatusDot status={deployment.status} />
									{DEPLOYMENT_LABEL[deployment.status ?? "running"]}
								</span>
							</td>
							<td
								className={`${TD} font-sans text-xs text-muted-foreground max-xl:hidden`}
							>
								{formatDeploymentDuration(
									deployment.startedAt,
									deployment.finishedAt,
									deployment.status,
								)}
							</td>
							<td
								className={`${TD} text-right font-sans text-xs text-muted-foreground max-sm:hidden`}
							>
								{formatDistanceToNow(new Date(deployment.createdAt), {
									addSuffix: true,
								})}
							</td>
						</tr>
					);
				})}
			</tbody>
		</table>
	</div>
);

export const RecentDeployments = () => {
	const refetchInterval = useHomeRefresh();
	const { data: permissions } = api.user.getPermissions.useQuery();
	const { data: deployments, isPending } =
		api.deployment.allCentralized.useQuery(
			{ limit: LIMIT },
			{ enabled: !!permissions?.deployment.read, refetchInterval },
		);

	if (!permissions?.deployment.read) return null;

	return (
		<StackedCard
			title="Recent deployments"
			icon={Rocket}
			className="p-0"
			action={
				<Link
					to="/services"
					search={{ view: "deployments" }}
					className="flex flex-none items-center gap-1 transition-colors hover:text-foreground max-sm:w-20"
				>
					View all
					<ArrowRight className="size-3" />
				</Link>
			}
		>
			{isPending ? (
				<ListLoader rows={LIMIT} />
			) : (
				<DeploymentsTable flush deployments={deployments ?? []} />
			)}
		</StackedCard>
	);
};
