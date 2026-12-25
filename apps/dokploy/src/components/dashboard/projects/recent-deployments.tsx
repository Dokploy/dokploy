import { Link } from "@tanstack/react-router";
import { formatDistanceToNow } from "date-fns";
import type { RouterOutputs } from "~/utils/api";
import { StatusDot } from "./status-dot";

const LIMIT = 5;

const DEPLOYMENT_LABEL: Record<string, string> = {
	running: "Building",
	done: "Done",
	error: "Failed",
	cancelled: "Cancelled",
};

const TH =
	"border-b border-border px-4 py-2.5 text-xs font-medium text-muted-foreground";
const TD = "border-b border-border px-4 py-3 group-last:border-b-0";

export const formatDuration = (start: string | null, end: string | null) => {
	if (!start) return "—";
	const seconds = Math.max(
		0,
		Math.round(
			((end ? new Date(end) : new Date()).getTime() -
				new Date(start).getTime()) /
				1000,
		),
	);
	const minutes = Math.floor(seconds / 60);
	return minutes > 0
		? `${minutes}m ${String(seconds % 60).padStart(2, "0")}s`
		: `${seconds}s`;
};

type Deployment = RouterOutputs["deployment"]["allCentralized"][number];

export const DeploymentsTable = ({
	deployments,
	empty = "No deployments yet.",
}: {
	deployments: Deployment[];
	empty?: string;
}) => (
	<div className="relative overflow-x-auto rounded-lg border border-border">
		<table className="w-full min-w-[760px] border-collapse text-sm">
			<thead>
				<tr className="text-left">
					<th className={TH}>Service</th>
					<th className={TH}>Deployment</th>
					<th className={TH}>Status</th>
					<th className={TH}>Duration</th>
					<th className={`${TH} text-right`}>When</th>
				</tr>
			</thead>
			<tbody>
				{deployments.length === 0 && (
					<tr>
						<td
							colSpan={5}
							className="px-4 py-8 text-center text-muted-foreground"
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
							className="group relative transition-colors hover:bg-card"
						>
							<td className={`${TD} whitespace-nowrap`}>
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
										className="font-medium after:absolute after:inset-0"
									>
										{service?.name}
									</Link>
								) : (
									<span className="font-medium">{service?.name}</span>
								)}
								{project && (
									<span className="text-muted-foreground/70">
										{" "}
										· {project.name}
									</span>
								)}
							</td>
							<td className={`${TD} max-w-[420px] truncate text-foreground/85`}>
								{deployment.title}
							</td>
							<td className={TD}>
								<span className="inline-flex items-center gap-1.5 text-[13px]">
									<StatusDot status={deployment.status} />
									{DEPLOYMENT_LABEL[deployment.status ?? "running"]}
								</span>
							</td>
							<td
								className={`${TD} text-[13px] text-muted-foreground tabular-nums`}
							>
								{formatDuration(deployment.startedAt, deployment.finishedAt)}
							</td>
							<td
								className={`${TD} text-right text-[13px] text-muted-foreground tabular-nums`}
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

export const RecentDeployments = ({
	deployments,
}: {
	deployments: Deployment[];
}) => {
	if (deployments.length === 0) return null;

	return (
		<section
			aria-labelledby="recent-deployments"
			className="flex flex-col gap-3"
		>
			<div className="flex items-center justify-between gap-3">
				<h2 id="recent-deployments" className="text-sm font-semibold">
					Recent deployments
				</h2>
				<Link
					to="/services"
					search={{ view: "deployments" }}
					className="text-[13px] text-muted-foreground transition-colors hover:text-foreground"
				>
					View all
				</Link>
			</div>
			<DeploymentsTable deployments={deployments.slice(0, LIMIT)} />
		</section>
	);
};
